/**
 * Ejecución del turno por el kernel nuevo con los adaptadores reales.
 *
 * Compartido por el puente `/api/harness/turn` y por el flag `HARNESS_KERNEL`
 * de `/api/chat/respond`. Valida sesión/organización/agente con la arquitectura
 * existente, expone solo las tools permitidas y conecta memoria, RootRouter,
 * grafos, metacognición, provenance, auditoría y telemetría al turno.
 */
import { resolveAutoInferenceConfig } from '../inference.ts';
import { getConvexHarnessStore } from './convexStoreAdapter.ts';
import { getAgentToolPort } from './agentToolPort.ts';
import {
  getOrchestrationSession,
  listOrchestrationAgents,
  getMetacognitionLessons,
  getOrCreateAgentChat,
} from '../convexServer.ts';
import { resolveTurnAgentPolicy } from './agentPolicy.ts';
import {
  createConvexAuditPort,
  createConvexProvenancePort,
  createConvexTelemetryPort,
} from './convexPorts.ts';
import { loadConvexGraphCandidates } from './convexGraph.ts';
import { runTurn, type TurnResult } from '../../../packages/harness-runtime/src/kernel.ts';
import { createOpenAICompatibleModel } from '../../../packages/harness-runtime/src/models/openaiCompatible.ts';
import { createRootRouterSelectionProvider } from '../../../packages/harness-runtime/src/adapters/rootRouter.ts';
import { createHarnessComposition } from '../../../packages/harness-runtime/src/composition.ts';
import { createSelectionContextEngine } from '../../../packages/harness-runtime/src/context/engines.ts';
import { resolveKernelBudgetTokens } from '../../../packages/harness-runtime/src/budgetMap.ts';
import { pricingFromEnv } from '../../../packages/harness-runtime/src/pricing.ts';

export type KernelTurnInput = {
  organizationId: string;
  sessionId: string;
  agentKey?: string;
  message: string;
  actorId: string;
  actorRole: string;
  tools?: string[];
  maxSteps?: number;
  missionId?: string;
  budgetTokens?: number;
  /** Se invoca con cada evento del kernel (streaming de actividad). */
  onEvent?: (event: unknown) => void;
};

export { resolveKernelBudgetTokens };

export type KernelTurnOutcome =
  | { ok: true; turnId: string; agentKey: string; result: TurnResult; events: unknown[] }
  | { ok: false; code: string; status: number; error: string; missing?: string[] };

type KernelInference =
  | { ok: true; provider: string; config: { baseUrl: string; apiKey: string; model: string } }
  | { ok: false; missing: string[] };

/**
 * Preferencia explícita del harness (AVRIL_MODEL_* / NVIDIA) antes del
 * "Auto" del Dashboard. En producción, sin esas variables, no cambia nada.
 */
function resolveKernelInference(): KernelInference {
  const baseUrl = (process.env.AVRIL_MODEL_BASE_URL ?? '').trim();
  const apiKey = (process.env.AVRIL_MODEL_API_KEY ?? process.env.NVIDIA_API_KEY ?? '').trim();
  const model = (process.env.AVRIL_MODEL ?? '').trim();
  if (baseUrl && apiKey && model) {
    let provider = 'configured';
    try {
      const host = new URL(baseUrl).hostname;
      provider = host.includes('nvidia') ? 'nvidia' : host.includes('venice') ? 'venice' : host;
    } catch {
      provider = 'configured';
    }
    return { ok: true, provider, config: { baseUrl, apiKey, model } };
  }
  return resolveAutoInferenceConfig();
}

export async function runKernelTurn(input: KernelTurnInput): Promise<KernelTurnOutcome> {
  // 1) Aislamiento y continuidad: la sesión debe pertenecer a la organización.
  let session: any;
  try {
    session = await getOrchestrationSession({ sessionId: input.sessionId });
  } catch (error) {
    return {
      ok: false,
      code: 'SESSION_LOOKUP_FAILED',
      status: 502,
      error: error instanceof Error ? error.message : String(error),
    };
  }
  if (!session) {
    return { ok: false, code: 'SESSION_NOT_FOUND', status: 404, error: 'La sesión no existe.' };
  }
  if (String(session.organizationId) !== input.organizationId) {
    return {
      ok: false,
      code: 'SESSION_ORG_MISMATCH',
      status: 403,
      error: 'La sesión no pertenece a la organización activa.',
    };
  }
  if (session.deletingAt) {
    return { ok: false, code: 'SESSION_DELETING', status: 409, error: 'La sesión está en proceso de eliminación.' };
  }

  // 2) Agente autorizado y tools permitidas (arnés/Blueprint/rol existentes).
  let agents: Array<{ agentKey: string; name?: string | null; role?: string | null; meta?: unknown }> = [];
  try {
    agents = (await listOrchestrationAgents({ sessionId: input.sessionId })) ?? [];
  } catch (error) {
    return {
      ok: false,
      code: 'AGENT_LOOKUP_FAILED',
      status: 502,
      error: error instanceof Error ? error.message : String(error),
    };
  }
  const policy = resolveTurnAgentPolicy({
    sessionOrchestratorKey: session.orchestratorAgentKey ?? null,
    agents,
    requestedAgentKey: input.agentKey ?? null,
    requestedTools: input.tools,
  });
  if (!policy.ok) {
    const status =
      policy.code === 'AGENT_REQUIRED'
        ? 400
        : policy.code === 'AGENT_NOT_FOUND' ||
            policy.code === 'AGENT_NOT_AUTHORIZED' ||
            policy.code === 'TOOL_NOT_ALLOWED'
          ? 403
          : 400;
    return { ok: false, code: policy.code, status, error: policy.message, missing: policy.missing };
  }
  const agentKey = policy.agentKey;

  // 3) Inferencia configurada (NIM/Auto) y adaptadores reales.
  const resolved = resolveKernelInference();
  if (!resolved.ok) {
    return {
      ok: false,
      code: 'INFERENCE_CONFIG_MISSING',
      status: 503,
      error: 'Inferencia no configurada para el kernel.',
      missing: resolved.missing,
    };
  }
  const model = createOpenAICompatibleModel({
    baseUrl: resolved.config.baseUrl,
    apiKey: resolved.config.apiKey,
    pricing: pricingFromEnv(process.env),
  });
  const store = getConvexHarnessStore();
  const tools = getAgentToolPort();

  // 4) Metacognición longitudinal de la sesión/agente.
  let lessons: Array<{ lesson: string }> = [];
  try {
    lessons = await getMetacognitionLessons({ sessionId: input.sessionId, agentKey });
  } catch {
    lessons = [];
  }

  // 5) Puertos persistentes y grafo real para recuperación de contexto.
  const audit = createConvexAuditPort(input.sessionId);
  const provenance = createConvexProvenancePort(input.sessionId);
  const telemetry = createConvexTelemetryPort(input.sessionId);
  let chatId: string | null = null;
  try {
    const chat = await getOrCreateAgentChat({ sessionId: input.sessionId, agentKey });
    chatId = typeof chat?.chatId === 'string' ? chat.chatId : null;
  } catch {
    chatId = null;
  }
  const turnId = `harness_${Date.now().toString(36)}`;
  const events: unknown[] = [];
  try {
    for await (const event of runTurn(
      {
        turnId,
        scope: { organizationId: input.organizationId, sessionId: input.sessionId, agentKey },
        actor: { id: input.actorId, kind: 'human', role: input.actorRole },
        agentKey,
        input: { kind: 'message', text: input.message },
        budget: { turnInputBudgetTokens: resolveKernelBudgetTokens(input) },
        ...(input.missionId ? { missionId: input.missionId } : {}),
        idempotencyKey: turnId,
        mode: 'operation',
        model: { provider: resolved.provider, model: resolved.config.model },
        tools: policy.selectedTools,
        maxSteps: input.maxSteps,
        harnessType: policy.identity.persona.harnessType,
        chatId,
      },
      createHarnessComposition({
        store,
        model,
        tools,
        contextEngine: createSelectionContextEngine(),
        contextSelection: createRootRouterSelectionProvider(),
        provenance,
        audit,
        telemetry,
        metacognition: {
          select: () => lessons.map((lesson) => ({ text: lesson.lesson })),
        },
        graphCandidates: async () => {
          try {
            return await loadConvexGraphCandidates({
              organizationId: input.organizationId,
              sessionId: input.sessionId,
              agentKey,
            });
          } catch {
            return [];
          }
        },
      }),
    )) {
      events.push(event);
      input.onEvent?.(event);
    }
  } catch (error) {
    return {
      ok: false,
      code: 'AGENT_RUNTIME_FAILED',
      status: 500,
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    await telemetry.flush();
  }

  const completed = events.find(
    (event): event is { type: 'turn.completed'; result: TurnResult } =>
      (event as { type?: string }).type === 'turn.completed',
  );
  if (!completed) {
    const failed = events.find(
      (event): event is { type: 'turn.failed'; code: string; message: string } =>
        (event as { type?: string }).type === 'turn.failed',
    );
    return {
      ok: false,
      code: failed?.code ?? 'AGENT_RUNTIME_FAILED',
      status: failed?.code === 'CANCELLED' ? 409 : 500,
      error: failed?.message ?? 'El kernel no emitió turn.completed.',
    };
  }
  return { ok: true, turnId, agentKey, result: completed.result, events };
}
