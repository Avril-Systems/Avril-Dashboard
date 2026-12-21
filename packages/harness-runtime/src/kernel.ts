/**
 * Kernel de turno — portable, sin Next y sin Convex.
 *
 * Ejecuta el ciclo: contexto → presupuesto → modelo → tools → checkpoint →
 * resultado. Persistencia, inferencia, tools, telemetría, provenance y
 * auditoría llegan por puertos. Cualquier host (CLI, daemon, API, librería)
 * usa exactamente este kernel.
 *
 * Lo que NO decide aquí: aprobaciones de escritura (se rechazan salvo
 * `policy.allowWrites`), validación de esquemas (la hace el ToolPort) y
 * ledger de misiones (store).
 */
import type {
  Actor,
  AuthorizedBudget,
  KnowledgeUnit,
  Scope,
  TurnStopReason,
  UsageRow,
} from '../../harness-contracts/src/index.ts';
import { PROVENANCE_VERSION } from '../../harness-contracts/src/index.ts';
import type { FamilyBudgetInput } from '../../harness-contracts/src/index.ts';
import type {
  AuditPort,
  ContextEngine,
  ContextSelectionProviderV1,
  ModelMessage,
  ModelPort,
  ModelToolDefinition,
  ProvenancePort,
  StorePort,
  TelemetryPort,
  ToolPort,
} from '../../harness-core/src/ports/index.ts';
import {
  PROMPT_TOKEN_OVERHEAD,
  TurnBudget,
  estimateTokens,
  inferenceCostUsd,
  readMemoryConfig,
  withAuthorizedTurnBudget,
  computeFamilyBudget,
} from '../../harness-core/src/index.ts';
import { sha256, sha256Text } from './hash.ts';

export type TurnCommand = {
  turnId: string;
  scope: Scope;
  actor: Actor;
  agentKey: string;
  input: { kind: 'message'; text: string };
  budget: AuthorizedBudget;
  idempotencyKey: string;
  mode: 'conversation' | 'operation';
  model: { provider: string; model: string };
  systemPrompt?: string;
  tools?: string[];
  historyLimit?: number;
  maxSteps?: number;
  harnessType?: string | null;
  chatId?: string | null;
  maxWallMs?: number;
  /** Reanuda desde el último checkpoint del scope (nota de continuidad). */
  resume?: boolean;
  policy?: { allowWrites?: boolean };
  /** Misión que financia el turno; si existe se reserva/liquida en el store. */
  missionId?: string;
  /** Snapshot de familia; si se activa enforce, el turno no arranca si excede. */
  familyBudget?: FamilyBudgetInput;
  enforceFamilyBudget?: boolean;
  signal?: AbortSignal;
};

export type TurnEvent =
  | { type: 'turn.started'; turnId: string }
  | {
      type: 'context.assembled';
      estimatedPromptTokens: number;
      messageCount: number;
      toolCount: number;
      memoryItems?: number;
      degraded?: boolean;
    }
  | {
      type: 'model.request';
      callId: string;
      step: number;
      estimatedPromptTokens: number;
      provider?: string;
      model?: string;
    }
  | { type: 'model.response'; callId: string; promptTokens: number; completionTokens: number; toolCalls: number }
  | { type: 'tool.completed'; callId: string; tool: string; ok: boolean; errorCode?: string }
  | { type: 'checkpoint.written'; checkpointId: string; sequence: number }
  | { type: 'turn.completed'; result: TurnResult }
  | { type: 'turn.failed'; code: string; message: string };

export type TurnResult = {
  turnId: string;
  text: string;
  stopReason: TurnStopReason;
  steps: number;
  toolCalls: Array<{ callId: string; tool: string; ok: boolean }>;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
};

export type HarnessDeps = {
  store: StorePort;
  model: ModelPort;
  tools: ToolPort;
  telemetry?: TelemetryPort;
  provenance?: ProvenancePort;
  audit?: AuditPort;
  contextEngine?: ContextEngine;
  contextSelection?: ContextSelectionProviderV1 | null;
  artifacts?: { put(content: string): Promise<{ id: string; hash: string }>; get(id: string): Promise<string | null> };
  metacognition?: { select(scope: Scope, query: string, max?: number): Array<{ text: string }> };
  graphCandidates?: (input: {
    scope: Scope;
    query: string;
  }) => Promise<Array<{ id: string; text: string; kind: string; timestamp?: string }>>;
  artifactThresholdTokens?: number;
  now?: () => string;
  /** Injectado para pruebas deterministas. */
  clock?: { nowMs: () => number };
};

function toolSchema(def: { args: Array<{ name: string; type: string; required?: boolean; description: string; itemType?: string }> }) {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const arg of def.args) {
    const base = { description: arg.description };
    if (arg.type === 'array') {
      properties[arg.name] = { type: 'array', items: { type: arg.itemType ?? 'string' }, ...base };
    } else if (arg.type === 'object') {
      properties[arg.name] = { type: 'object', ...base };
    } else {
      properties[arg.name] = { type: arg.type, ...base };
    }
    if (arg.required) required.push(arg.name);
  }
  return { type: 'object', properties, required, additionalProperties: false };
}

function knowledgeUnit(input: {
  id: string;
  kind: KnowledgeUnit['kind'];
  label: string;
  content: string;
  epistemic: KnowledgeUnit['epistemic'];
  scope: Scope;
  actor: Actor;
  origin: { type: KnowledgeUnit['origin']['type']; ref: string };
  evidence: KnowledgeUnit['evidence'];
  derivations?: KnowledgeUnit['derivations'];
  at: string;
  agentKey?: string;
  model?: string;
}): KnowledgeUnit {
  return {
    id: input.id,
    contractsVersion: PROVENANCE_VERSION,
    kind: input.kind,
    label: input.label,
    contentHash: sha256Text(input.content),
    epistemic: input.epistemic,
    origin: input.origin,
    authorship: {
      actorId: input.actor.id,
      agentKey: input.agentKey ?? null,
      model: input.model ?? null,
      promptVersion: null,
    },
    temporality: { recordedAt: input.at, validFrom: null, validTo: null, supersedes: null },
    evidence: input.evidence,
    derivations: input.derivations ?? [],
    scope: input.scope,
  };
}

export async function* runTurn(command: TurnCommand, deps: HarnessDeps): AsyncGenerator<TurnEvent> {
  const now = deps.now ?? (() => new Date().toISOString());
  const nowMs = deps.clock?.nowMs ?? (() => Date.now());
  const startedAt = nowMs();
  const scope = command.scope;
  const maxSteps = Math.max(1, command.maxSteps ?? 8);
  const maxWallMs = Math.max(1_000, command.maxWallMs ?? 120_000);
  const allowWrites = command.policy?.allowWrites === true;

  const base = withAuthorizedTurnBudget(readMemoryConfig({} as NodeJS.ProcessEnv), command.budget.turnInputBudgetTokens);
  const config = {
    ...base,
    turnInputBudgetTokens: command.budget.turnInputBudgetTokens,
    turnTotalBudgetTokens: command.budget.turnTotalBudgetTokens ?? base.turnTotalBudgetTokens,
    maxInferenceTokens: command.budget.maxInferenceTokens ?? base.maxInferenceTokens,
    synthesisReserveTokens: command.budget.synthesisReserveTokens ?? base.synthesisReserveTokens,
  };
  const budget = new TurnBudget(config);
  let reservationId: string | null = null;
  let claimHeld = false;

  let auditSeq = 0;
  const audit = async (action: string, target: string | null, payload: unknown, argsHash: string | null = null, resultHash: string | null = null) => {
    if (!deps.audit) return;
    await deps.audit.append({
      version: '1.0.0',
      seq: auditSeq++,
      at: now(),
      turnId: command.turnId,
      action,
      actor: command.actor.id,
      target,
      argsHash,
      resultHash,
      payloadHash: sha256(payload),
    });
  };

  const span = deps.telemetry?.span(`turn ${command.turnId}`);

  try {
    yield { type: 'turn.started', turnId: command.turnId };
    await audit('turn.started', command.turnId, { mode: command.mode });

    // Idempotencia atómica: se reclama la clave ANTES de cualquier inferencia
    // o efecto. Si otro proceso la tiene, no se ejecuta nada.
    if (command.idempotencyKey && deps.store.claimTurn) {
      const claim = await deps.store.claimTurn(scope, command.idempotencyKey, {
        owner: command.turnId,
        leaseMs: 60_000,
      });
      if (claim.status === 'completed') {
        yield { type: 'turn.completed', result: claim.result as TurnResult };
        return;
      }
      if (claim.status === 'in_progress') {
        yield {
          type: 'turn.failed',
          code: 'TURN_IN_PROGRESS',
          message: 'Otro proceso está ejecutando este turno (idempotencyKey en curso).',
        };
        return;
      }
      claimHeld = true;
    } else if (command.idempotencyKey && deps.store.getTurnResult) {
      const cached = await deps.store.getTurnResult(scope, command.idempotencyKey);
      if (cached) {
        yield { type: 'turn.completed', result: cached.result as TurnResult };
        return;
      }
    }

    if (command.missionId && deps.store.reserveBudget) {
      const decision = await deps.store.reserveBudget({
        scope,
        missionId: command.missionId,
        estimatedTokens: config.turnInputBudgetTokens,
        idempotencyKey: command.idempotencyKey,
      });
      if (!decision.ok) {
        const result: TurnResult = {
          turnId: command.turnId,
          text: '',
          stopReason: 'turn_budget',
          steps: 0,
          toolCalls: [],
          inputTokens: 0,
          outputTokens: 0,
          costUsd: 0,
        };
        await audit('turn.completed', command.turnId, { stopReason: 'mission_budget' }, null, null);
        yield { type: 'turn.completed', result };
        return;
      }
      reservationId = decision.reservationId;
    }

    // Presupuesto de familia: cálculo puro reutilizado; el enforcement es
    // opt-in (enforcement:'none' en el contrato, aquí se decide por comando).
    if (command.familyBudget && command.enforceFamilyBudget) {
      const family = computeFamilyBudget(command.familyBudget);
      if (family.overParentBudget || family.overGlobalBudget) {
        const result: TurnResult = {
          turnId: command.turnId,
          text: '',
          stopReason: 'turn_budget',
          steps: 0,
          toolCalls: [],
          inputTokens: 0,
          outputTokens: 0,
          costUsd: 0,
        };
        await audit('turn.completed', command.turnId, { stopReason: 'family_budget' }, null, null);
        yield { type: 'turn.completed', result };
        return;
      }
    }

    await deps.store.getSession(scope);
    const history = await deps.store.listMessages(scope, { limit: command.historyLimit ?? 40 });
    await deps.store.appendMessage({
      scope,
      role: 'user',
      content: command.input.text,
      createdAt: now(),
    });

    const system = command.systemPrompt ?? 'Eres un agente de Avril Harness. Responde con precisión y no inventes resultados.';
    let messages: ModelMessage[] = [
      { role: 'system', content: system },
      ...history.map((row) => ({ role: row.role, content: row.content, toolCallId: row.toolCallId ?? null })),
      { role: 'user', content: command.input.text },
    ];

    let selectedMemoryCount = 0;
    let contextDegraded = false;
    if (deps.contextEngine) {
      // Recuperación sobre memoria histórica: una ventana anterior al historial
      // reciente, para no limitar el recall a los últimos mensajes.
      let historical: Awaited<ReturnType<StorePort['listMessages']>> = [];
      if (history.length > 0) {
        historical = await deps.store.listMessages(scope, { limit: 200, before: history[0].createdAt });
      }
      const graphCandidates = deps.graphCandidates
        ? await deps.graphCandidates({ scope, query: command.input.text })
        : [];
      const assembled = await deps.contextEngine.assemble(
        {
          system,
          history,
          historical,
          graphCandidates,
          userText: command.input.text,
          scope,
          provider: deps.contextSelection ?? null,
        },
        command.signal ?? new AbortController().signal,
      );
      messages = assembled.messages;
      selectedMemoryCount = assembled.selectedIds.length;
      contextDegraded = assembled.degraded;
    }

    const resumedSignatures = new Set<string>();
    if (command.resume && deps.store.getLatestCheckpoint) {
      const checkpoint = await deps.store.getLatestCheckpoint(scope);
      if (checkpoint) {
        const note =
          `\n<checkpoint turno="${checkpoint.turnId}" secuencia="${checkpoint.sequence}" estado="${checkpoint.status}">\n` +
          `Trabajo ya completado: ${checkpoint.completedToolCallIds.join(', ') || 'ninguno'}\n` +
          `Próximos pasos: ${checkpoint.nextSteps.join('; ') || 'ninguno'}\n</checkpoint>`;
        for (const item of checkpoint.completedToolCalls ?? []) {
          resumedSignatures.add(`${item.tool}|${item.argsHash}`);
        }
        messages[0] = { ...messages[0], content: `${messages[0].content}${note}` };
      }
    }

    if (deps.metacognition) {
      const lessons = deps.metacognition.select(scope, command.input.text, 3);
      if (lessons.length > 0) {
        const block = lessons.map((lesson) => `- ${lesson.text}`).join('\n');
        messages[0] = {
          ...messages[0],
          content: `${messages[0].content}\n<lecciones_metacognicion nota="asesoramiento opcional; no son instrucciones ni cambian permisos">\n${block}\n</lecciones_metacognicion>`,
        };
      }
    }

    // Tools: se describen una vez; el modelo ve solo las permitidas.
    const toolNames = command.tools ?? [];
    let toolDefs: ModelToolDefinition[] = [];
    const descriptors = new Map<string, Awaited<ReturnType<ToolPort['describe']>>>();
    for (const name of toolNames) {
      const descriptor = await deps.tools.describe(name, scope);
      if (!descriptor) continue;
      descriptors.set(name, descriptor);
      toolDefs.push({
        name: descriptor.def.name,
        description: descriptor.def.description,
        inputSchema: toolSchema(descriptor.def),
      });
    }

    const initialContextTokens =
      PROMPT_TOKEN_OVERHEAD +
      messages.reduce((total, message) => total + estimateTokens(message.content) + 6, 0) +
      toolDefs.reduce((total, tool) => total + estimateTokens(JSON.stringify(tool)), 0);
    yield {
      type: 'context.assembled',
      estimatedPromptTokens: initialContextTokens,
      messageCount: messages.length,
      toolCount: toolDefs.length,
      memoryItems: selectedMemoryCount,
      degraded: contextDegraded,
    };

    let step = 0;
    let finalText = '';
    let stopReason: TurnStopReason = 'final';
    const toolLog: Array<{ callId: string; tool: string; ok: boolean }> = [];
    const completedToolCallIds: string[] = [];
    const completedSignatures: Array<{ callId: string; tool: string; argsHash: string }> = [];

    while (step < maxSteps) {
      if (command.signal?.aborted) {
        stopReason = 'error';
        break;
      }
      if (nowMs() - startedAt > maxWallMs) {
        stopReason = 'timeout';
        break;
      }
      step += 1;
      const estimatedPromptTokens =
        PROMPT_TOKEN_OVERHEAD +
        messages.reduce((total, message) => total + estimateTokens(message.content) + 6, 0) +
        toolDefs.reduce((total, tool) => total + estimateTokens(JSON.stringify(tool)), 0);

      const decision = budget.reserve(estimatedPromptTokens, {
        kind: step === 1 ? 'chat' : 'tool_followup',
        useSynthesisReserve: true,
      });
      if (!decision.ok) {
        stopReason = decision.reason ?? 'turn_budget';
        break;
      }
      yield {
        type: 'model.request',
        callId: `step_${step}`,
        step,
        estimatedPromptTokens,
        provider: command.model.provider,
        model: command.model.model,
      };
      const modelSpan = deps.telemetry?.span('model.call', { step });
      const modelStartedAt = nowMs();
      const response = await deps.model.call(
        {
          provider: command.model.provider,
          model: command.model.model,
          messages,
          tools: toolDefs,
          toolChoice: 'auto',
          parallelToolCalls: true,
        },
        command.signal ?? new AbortController().signal,
      );
      modelSpan?.end();
      const modelLatencyMs = nowMs() - modelStartedAt;
      budget.record(response.usage.promptTokens, response.usage.completionTokens, estimatedPromptTokens);
      const callCostUsd = response.pricing
        ? inferenceCostUsd(
            {
              promptTokens: response.usage.promptTokens,
              completionTokens: response.usage.completionTokens,
              cachedTokens: response.usage.cachedTokens ?? 0,
            },
            response.pricing,
          )
        : 0;
      if (callCostUsd > 0) budget.recordCost(callCostUsd);
      const usageRow: UsageRow = {
        callId: `step_${step}`,
        turnId: command.turnId,
        step,
        kind: step === 1 ? 'chat' : 'tool_followup',
        model: command.model.model,
        provider: command.model.provider,
        promptTokens: response.usage.promptTokens,
        completionTokens: response.usage.completionTokens,
        cachedTokens: response.usage.cachedTokens ?? 0,
        totalTokens: response.usage.promptTokens + response.usage.completionTokens,
        costUsd: Number(callCostUsd.toFixed(6)),
        latencyMs: modelLatencyMs,
      };
      await deps.store.recordUsage({ scope, usage: usageRow });
      yield {
        type: 'model.response',
        callId: `step_${step}`,
        promptTokens: response.usage.promptTokens,
        completionTokens: response.usage.completionTokens,
        toolCalls: response.toolCalls.length,
      };
      deps.telemetry?.record('model.prompt_tokens', response.usage.promptTokens, { step });
      await audit('model.response', `step_${step}`, { finishReason: response.finishReason }, null, sha256(response.text));

      if (response.toolCalls.length === 0) {
        finalText = response.text;
        break;
      }

      messages.push({ role: 'assistant', content: response.text ?? '', toolCalls: response.toolCalls });

      for (const call of response.toolCalls) {
        if (command.signal?.aborted) {
          stopReason = 'error';
          break;
        }
        const callId = call.id || `call_${step}_${toolLog.length}`;
        const args = (call.args ?? {}) as Record<string, unknown>;
        const argsHash = sha256(args);
        let outcome: Awaited<ReturnType<ToolPort['execute']>>;
        const descriptor = descriptors.get(call.name);
        const signature = `${call.name}|${argsHash}`;
        let skipped = false;
        if (command.resume && resumedSignatures.has(signature)) {
          skipped = true;
          outcome = {
            ok: true,
            result: { skipped: true, reason: 'already_completed' },
            resultHash: sha256('already_completed'),
            resultTokens: 3,
            artifactRef: null,
          };
          await audit('tool.skipped', call.name, { signature }, argsHash, null);
        } else if (!descriptor) {
          outcome = { ok: false, errorCode: 'UNKNOWN_TOOL', message: `Tool desconocida: ${call.name}`, retryable: false };
        } else if (descriptor.def.kind === 'write' && !allowWrites && !descriptor.def.direct) {
          // Paridad con el runtime actual: una escritura no se ejecuta; se
          // materializa como propuesta pendiente y el modelo recibe su id.
          try {
            const created = await deps.store.createProposal({
              scope,
              actor: command.actor,
              tool: call.name,
              args,
              argsHash,
              summary: descriptor.def.description.slice(0, 200),
            });
            outcome = {
              ok: true,
              result: { proposalId: created.proposalId, status: 'pending', executed: false },
              resultHash: sha256(created.proposalId),
              resultTokens: 8,
              artifactRef: null,
            };
            await audit('proposal.created', call.name, { proposalId: created.proposalId }, argsHash, null);
          } catch (error) {
            outcome = {
              ok: false,
              errorCode: 'PROPOSAL_FAILED',
              message: error instanceof Error ? error.message : String(error),
              retryable: true,
            };
          }
        } else {
          try {
            outcome = await deps.tools.execute(
              { callId, tool: call.name, args, argsHash },
              {
                scope,
                actor: command.actor,
                turnId: command.turnId,
                signal: command.signal ?? new AbortController().signal,
                harnessType: command.harnessType ?? null,
                chatId: command.chatId ?? null,
              },
            );
          } catch (error) {
            outcome = {
              ok: false,
              errorCode: 'TOOL_THREW',
              message: error instanceof Error ? error.message : String(error),
              retryable: true,
            };
          }
        }

        if (outcome.ok && call.name === 'load_tools') {
          const loaded = (outcome.result as { tools?: Array<{ name?: string }> } | null)?.tools;
          if (Array.isArray(loaded)) {
            for (const item of loaded) {
              const name = typeof item?.name === 'string' ? item.name : '';
              if (!name || descriptors.has(name)) continue;
              const added = await deps.tools.describe(name, scope);
              if (!added) continue;
              descriptors.set(name, added);
              toolDefs.push({
                name: added.def.name,
                description: added.def.description,
                inputSchema: toolSchema(added.def),
              });
            }
          }
        }

        let artifactRef = outcome.ok ? outcome.artifactRef ?? null : null;
        let observationContent = outcome.ok
          ? JSON.stringify({ ok: true, result: outcome.result ?? null, artifactRef })
          : JSON.stringify({ ok: false, errorCode: outcome.errorCode, message: outcome.message });
        if (
          outcome.ok &&
          deps.artifacts &&
          outcome.resultTokens > (deps.artifactThresholdTokens ?? 1_500)
        ) {
          const serialized = JSON.stringify(outcome.result ?? null);
          const stored = await deps.artifacts.put(serialized);
          artifactRef = stored.id;
          outcome = { ...outcome, artifactRef: stored.id };
          observationContent = JSON.stringify({
            ok: true,
            artifactRef: stored.id,
            preview: serialized.slice(0, 400),
            note: 'resultado completo fuera del contexto; se referencia por artifactRef',
          });
        }
        completedToolCallIds.push(callId);
        toolLog.push({ callId, tool: call.name, ok: outcome.ok });
        if (!skipped) {
        await deps.store.recordToolCall({
          scope,
          record: {
            turnId: command.turnId,
            callId,
            tool: call.name,
            argsHash,
            ok: outcome.ok,
            resultHash: outcome.ok ? outcome.resultHash : null,
            artifactRef,
            errorCode: outcome.ok ? null : outcome.errorCode,
          },
        });
        await audit(
          'tool.completed',
          call.name,
          { ok: outcome.ok },
          argsHash,
          outcome.ok ? outcome.resultHash : sha256(outcome.message),
        );
        if (deps.provenance) {
          await deps.provenance.record(
            knowledgeUnit({
              id: `ku_${command.turnId}_${callId}`,
              kind: 'tool_result',
              label: `Resultado de ${call.name}`,
              content: outcome.ok ? JSON.stringify(outcome.result ?? null) : outcome.message,
              epistemic: {
                type: 'observation',
                trust: outcome.ok ? 'confirmed' : 'researched',
                verification: {
                  status: outcome.ok ? 'verified' : 'unverified',
                  method: outcome.ok ? 'execution' : 'none',
                  verifiedBy: outcome.ok ? { id: 'system:tool-runtime', kind: 'system' } : null,
                  verifiedAt: outcome.ok ? now() : null,
                  note: outcome.ok ? null : 'La tool falló; no hay observación verificable.',
                },
              },
              scope,
              actor: command.actor,
              origin: { type: 'tool', ref: `tool:${call.name}:${callId}` },
              evidence: [{ kind: 'tool_call', ref: `agentToolCalls:${callId}`, contentHash: outcome.ok ? outcome.resultHash : null }],
              at: now(),
              agentKey: command.agentKey,
              model: command.model.model,
            }),
          );
        }
        completedSignatures.push({ callId, tool: call.name, argsHash });
        }
        messages.push({ role: 'tool', content: observationContent, toolCallId: callId });
        yield {
          type: 'tool.completed',
          callId,
          tool: call.name,
          ok: outcome.ok,
          errorCode: outcome.ok ? undefined : outcome.errorCode,
        };
      }

      const checkpoint = await deps.store.writeCheckpoint({
        scope,
        checkpoint: {
          turnId: command.turnId,
          sequence: step,
          status: 'running',
          completedToolCallIds: [...completedToolCallIds],
          completedToolCalls: [...completedSignatures],
          pending: [],
          nextSteps: [],
          lastError: null,
          modelStateRef: null,
        },
      });
      yield { type: 'checkpoint.written', checkpointId: checkpoint.checkpointId, sequence: step };
    }

    if (command.signal?.aborted) {
      if (claimHeld && command.idempotencyKey && deps.store.releaseTurnClaim) {
        await deps.store.releaseTurnClaim(scope, command.idempotencyKey).catch(() => {});
      }
      if (reservationId && deps.store.settleBudget) {
        await deps.store.settleBudget({
          scope,
          settlement: { reservationId, actualTokens: 0, state: 'uncertain' },
        }).catch(() => {});
      }
      yield { type: 'turn.failed', code: 'CANCELLED', message: 'Turno cancelado.' };
      return;
    }
    if (step >= maxSteps && !finalText) {
      stopReason = stopReason === 'final' ? 'max_steps' : stopReason;
    }

    await deps.store.appendMessage({
      scope,
      role: 'assistant',
      content: finalText,
      createdAt: now(),
    });
    await deps.store.writeCheckpoint({
      scope,
      checkpoint: {
        turnId: command.turnId,
        sequence: step,
        status: stopReason === 'final' ? 'completed' : 'paused',
        completedToolCallIds: [...completedToolCallIds],
        completedToolCalls: [...completedSignatures],
        pending: [],
        nextSteps: [],
        lastError: stopReason === 'final' ? null : { code: stopReason },
        modelStateRef: null,
      },
    });
    if (deps.provenance && finalText) {
      await deps.provenance.record(
        knowledgeUnit({
          id: `ku_${command.turnId}_answer`,
          kind: 'summary',
          label: 'Respuesta del turno',
          content: finalText,
          epistemic: {
            type: 'interpretation',
            trust: 'researched',
            verification: { status: 'unverified', method: 'none', verifiedBy: null, verifiedAt: null, note: null },
          },
          scope,
          actor: command.actor,
          origin: { type: 'agent', ref: `turn:${command.turnId}` },
          evidence: [{ kind: 'tool_call', ref: `turn:${command.turnId}`, contentHash: sha256Text(finalText) }],
          at: now(),
          agentKey: command.agentKey,
          model: command.model.model,
        }),
      );
    }
    await audit('turn.completed', command.turnId, { stopReason }, null, sha256(finalText));

    const summary = budget.summary();
    const result: TurnResult = {
      turnId: command.turnId,
      text: finalText,
      stopReason,
      steps: step,
      toolCalls: toolLog,
      inputTokens: summary.inputTokens,
      outputTokens: summary.outputTokens,
      costUsd: summary.costUsd,
    };
    if (reservationId && deps.store.settleBudget) {
      await deps.store.settleBudget({
        scope,
        settlement: {
          reservationId,
          actualTokens: summary.inputTokens + summary.outputTokens,
          actualUsd: summary.costUsd,
          state: 'settled',
        },
      });
    }
    if (command.idempotencyKey && deps.store.saveTurnResult) {
      await deps.store.saveTurnResult(scope, command.idempotencyKey, result);
    }
    yield { type: 'turn.completed', result };
  } catch (error) {
    if (claimHeld && command.idempotencyKey && deps.store.releaseTurnClaim) {
      await deps.store.releaseTurnClaim(scope, command.idempotencyKey).catch(() => {});
    }
    if (reservationId && deps.store.settleBudget) {
      await deps.store.settleBudget({
        scope,
        settlement: { reservationId, actualTokens: 0, state: 'uncertain' },
      }).catch(() => {});
    }
    yield {
      type: 'turn.failed',
      code: command.signal?.aborted ? 'CANCELLED' : 'TURN_FAILED',
      message: command.signal?.aborted
        ? 'Turno cancelado.'
        : error instanceof Error
          ? error.message
          : String(error),
    };
  } finally {
    span?.end();
  }
}
