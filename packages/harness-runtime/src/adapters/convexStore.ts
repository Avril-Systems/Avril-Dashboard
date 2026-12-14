/**
 * Adaptador Convex para StorePort — reutiliza las funciones reales de la app.
 *
 * No crea tablas ni funciones nuevas: los métodos delegan en los wrappers que
 * ya existen en `src/lib/convexServer.ts`, `checkpointServer.ts` y
 * `missionServer.ts`. El host inyecta esos wrappers en `ConvexStoreDeps`
 * (ver `src/lib/harness/convexStoreAdapter.ts`).
 *
 * Límites conocidos (documentados):
 *  - el chat de Convex es 1:1 por (sessionId, agentKey); el scope debe traerlos;
 *  - los mensajes `tool` no tienen wrapper propio: se guardan como mensaje de
 *    agente con `meta.role = 'tool'` y se leen como assistant (el kernel mantiene
 *    las observaciones en memoria durante el turno);
 *  - la reserva de misión usa `idempotencyKey` como turnId del wrapper.
 */
import type { Scope, UsageRow } from '../../../harness-contracts/src/index.ts';
import type { StorePort } from '../../../harness-core/src/ports/index.ts';
import type {
  BudgetReservation,
  BudgetSettlement,
  CheckpointWrite,
  DomainEvent,
  MessageRow,
  MessageWindow,
  ProposalClaim,
  ProposalInput,
  ReservationResult,
  SessionState,
  ToolCallRecord,
} from '../../../harness-core/src/ports/index.ts';
import { sha256 } from '../hash.ts';

/** Firma laxa: los wrappers reales tienen tipos más ricos y son asignables. */
type Dep = (input: any) => Promise<any>;

export type ConvexStoreDeps = {
  getOrCreateAgentChat: Dep;
  getChatMemory: Dep;
  listRecentMessages: Dep;
  listMessagesBefore?: Dep;
  sendMessage: Dep;
  sendAgentMessage: Dep;
  recordAgentToolCall: Dep;
  recordInferenceUsage: Dep;
  createAgentCheckpoint: Dep;
  getLatestAgentCheckpoint?: Dep;
  getTurnResult?: Dep;
  saveTurnResult?: Dep;
  claimTurn?: Dep;
  releaseTurnClaim?: Dep;
  createAgentToolProposal: Dep;
  claimAgentToolProposal: Dep;
  appendOrchestrationEvent?: Dep;
  reserveAgentMissionTurn?: Dep;
  releaseAgentMissionTurn?: Dep;
  recordAgentMissionUsage?: Dep;
};

type ChatRow = { _id?: string; id?: string; authorType?: string; authorId?: string; content?: string; createdAt?: string };

function scopeCacheKey(scope: Scope): string {
  return `${scope.organizationId}|${scope.sessionId ?? '-'}|${scope.agentKey ?? '-'}`;
}

export function createConvexStore(deps: ConvexStoreDeps): StorePort {
  const chatIds = new Map<string, string>();
  const reservations = new Map<string, { missionId: string; turnId: string; agentKey: string }>();

  async function chatId(scope: Scope): Promise<string> {
    if (!scope.sessionId || !scope.agentKey) {
      throw new Error('ConvexStore: scope requiere sessionId y agentKey');
    }
    const key = scopeCacheKey(scope);
    const cached = chatIds.get(key);
    if (cached) return cached;
    const chat = await deps.getOrCreateAgentChat({ sessionId: scope.sessionId, agentKey: scope.agentKey });
    if (!chat?.chatId) throw new Error('ConvexStore: no se pudo resolver el chat del agente');
    chatIds.set(key, chat.chatId);
    return chat.chatId;
  }

  function scopeArgs(scope: Scope): Record<string, unknown> {
    return {
      ...(scope.organizationId ? { organizationId: scope.organizationId } : {}),
      ...(scope.sessionId ? { sessionId: scope.sessionId } : {}),
      ...(scope.agentKey ? { agentKey: scope.agentKey } : {}),
    };
  }

  return {
    async getSession(scope: Scope): Promise<SessionState> {
      const id = await chatId(scope);
      const memory = await deps.getChatMemory({ chatId: id, ...scopeArgs(scope) });
      return {
        sessionId: scope.sessionId ?? 'unknown',
        organizationId: scope.organizationId,
        agentKey: scope.agentKey ?? 'unknown',
        status: 'active',
        summary: memory?.summary ?? null,
        summaryTokens: Number(memory?.summaryTokens ?? 0),
        cursor: memory?.summaryCursor ?? null,
      };
    },

    async listMessages(scope: Scope, window: MessageWindow): Promise<MessageRow[]> {
      const id = await chatId(scope);
      const rows: ChatRow[] =
        window.before && deps.listMessagesBefore
          ? await deps.listMessagesBefore({
              chatId: id,
              beforeCreatedAt: window.before,
              limit: window.limit,
              ...scopeArgs(scope),
            })
          : await deps.listRecentMessages({
              chatId: id,
              limit: window.limit,
              ...scopeArgs(scope),
            });
      return (rows ?? []).map((row) => ({
        id: row._id ?? row.id ?? '',
        role: row.authorType === 'human' ? 'user' : 'assistant',
        content: row.content ?? '',
        createdAt: row.createdAt ?? '',
        toolCallId: null,
      }));
    },

    async appendMessage(input): Promise<{ id: string }> {
      const id = await chatId(input.scope);
      if (input.role === 'user') {
        await deps.sendMessage({ chatId: id, content: input.content, authorId: 'user' });
      } else if (input.role === 'assistant') {
        await deps.sendAgentMessage({ chatId: id, content: input.content, authorId: 'AvrilAgent' });
      } else {
        await deps.sendAgentMessage({
          chatId: id,
          content: input.content,
          authorId: 'AvrilAgent',
          meta: { role: input.role, toolCallId: input.toolCallId ?? null },
        });
      }
      return { id: '' };
    },

    async getSummary(scope: Scope) {
      const id = await chatId(scope);
      const memory = await deps.getChatMemory({ chatId: id, ...scopeArgs(scope) });
      if (!memory?.summary) return null;
      return {
        text: memory.summary as string,
        tokens: Number(memory.summaryTokens ?? 0),
        cursor: memory.summaryCursor ?? null,
      };
    },

    async writeCheckpoint(input: { scope: Scope; checkpoint: CheckpointWrite }) {
      const id = await chatId(input.scope);
      const { checkpoint } = input;
      const checkpointId = await deps.createAgentCheckpoint({
        organizationId: input.scope.organizationId,
        sessionId: input.scope.sessionId,
        chatId: id,
        agentKey: input.scope.agentKey,
        turnId: checkpoint.turnId,
        sequence: checkpoint.sequence,
        status: checkpoint.status,
        runtime: {
          completedToolCalls: checkpoint.completedToolCallIds.map((callId) => ({
            signature: callId,
            tool: 'unknown',
            toolCallId: callId,
            ok: true,
          })),
          pendingApprovals: checkpoint.pending,
          observationRefs: [],
        },
        modelState: {
          goal: checkpoint.turnId,
          nextSteps: checkpoint.nextSteps,
          ...(checkpoint.lastError
            ? { lastError: { code: checkpoint.lastError.code, tool: checkpoint.lastError.tool ?? 'unknown', hint: checkpoint.lastError.hint } }
            : {}),
        },
        contextHash: sha256(checkpoint),
        budget: {},
      });
      return { checkpointId };
    },

    async claimTurn(
      scope: Scope,
      idempotencyKey: string,
      claim: { owner: string; leaseMs: number },
    ): Promise<{ status: 'claimed' } | { status: 'completed'; result: unknown } | { status: 'in_progress' }> {
      if (!deps.claimTurn) return { status: 'claimed' };
      if (!scope.sessionId || !scope.agentKey) return { status: 'in_progress' };
      const result = await deps.claimTurn({
        organizationId: scope.organizationId,
        sessionId: scope.sessionId,
        agentKey: scope.agentKey,
        idempotencyKey,
        owner: claim.owner,
        leaseMs: claim.leaseMs,
      });
      if (result?.status === 'completed') return { status: 'completed', result: result.result };
      if (result?.status === 'in_progress') return { status: 'in_progress' };
      return { status: 'claimed' };
    },

    async releaseTurnClaim(scope: Scope, idempotencyKey: string): Promise<void> {
      if (!deps.releaseTurnClaim || !scope.sessionId || !scope.agentKey) return;
      await deps.releaseTurnClaim({
        organizationId: scope.organizationId,
        sessionId: scope.sessionId,
        agentKey: scope.agentKey,
        idempotencyKey,
      });
    },

    async getTurnResult(scope: Scope, idempotencyKey: string): Promise<{ result: unknown } | null> {
      if (!deps.getTurnResult || !scope.sessionId || !scope.agentKey) return null;
      const row = await deps.getTurnResult({
        organizationId: scope.organizationId,
        sessionId: scope.sessionId,
        agentKey: scope.agentKey,
        idempotencyKey,
      });
      if (!row) return null;
      return { result: row.result };
    },

    async saveTurnResult(scope: Scope, idempotencyKey: string, result: unknown): Promise<void> {
      if (!deps.saveTurnResult || !scope.sessionId || !scope.agentKey) return;
      await deps.saveTurnResult({
        organizationId: scope.organizationId,
        sessionId: scope.sessionId,
        agentKey: scope.agentKey,
        idempotencyKey,
        result,
      });
    },

    async getLatestCheckpoint(scope: Scope) {
      if (!deps.getLatestAgentCheckpoint) return null;
      const id = await chatId(scope);
      const checkpoint = await deps.getLatestAgentCheckpoint({ chatId: id });
      if (!checkpoint) return null;
      const runtime = checkpoint.runtime ?? {};
      const modelState = checkpoint.modelState ?? {};
      return {
        turnId: String(checkpoint.turnId ?? ''),
        sequence: Number(checkpoint.sequence ?? 0),
        status: String(checkpoint.status ?? ''),
        completedToolCallIds: Array.isArray(runtime.completedToolCalls)
          ? runtime.completedToolCalls.map((item: any) => String(item.toolCallId ?? item.signature ?? ''))
          : [],
        nextSteps: Array.isArray(modelState.nextSteps) ? modelState.nextSteps : [],
        lastError: modelState.lastError ?? null,
      };
    },

    async recordToolCall(input: { scope: Scope; record: ToolCallRecord }): Promise<void> {
      const id = await chatId(input.scope);
      await deps.recordAgentToolCall({
        chatId: id,
        sessionId: input.scope.sessionId,
        agentKey: input.scope.agentKey,
        tool: input.record.tool,
        args: { argsHash: input.record.argsHash },
        ok: input.record.ok,
        ...(input.record.errorCode ? { error: input.record.errorCode } : {}),
        ...(input.record.resultHash ? { resultSha256: input.record.resultHash } : {}),
      });
    },

    async recordUsage(input: { scope: Scope; usage: UsageRow }): Promise<void> {
      const id = await chatId(input.scope);
      const usage = input.usage;
      await deps.recordInferenceUsage({
        organizationId: input.scope.organizationId,
        sessionId: input.scope.sessionId,
        chatId: id,
        agentKey: input.scope.agentKey,
        turnId: usage.turnId ?? 'unknown',
        step: usage.step,
        kind: usage.kind,
        provider: usage.provider ?? 'unknown',
        model: usage.model,
        promptTokens: usage.promptTokens,
        completionTokens: usage.completionTokens,
        totalTokens: usage.totalTokens,
        ...(usage.cachedTokens ? { cachedTokens: usage.cachedTokens } : {}),
        estimatedPromptTokens: usage.promptTokens,
        costUsd: usage.costUsd,
        latencyMs: usage.latencyMs ?? 0,
        ok: true,
      });
    },

    async reserveBudget(input: BudgetReservation): Promise<ReservationResult> {
      if (!input.missionId || !deps.reserveAgentMissionTurn) {
        return { ok: true, reservationId: `local_${input.idempotencyKey}`, available: Number.MAX_SAFE_INTEGER };
      }
      const reservationId = `mission_${input.idempotencyKey}`;
      reservations.set(reservationId, {
        missionId: input.missionId,
        turnId: input.idempotencyKey,
        agentKey: input.scope.agentKey ?? 'unknown',
      });
      const decision = await deps.reserveAgentMissionTurn({
        missionId: input.missionId,
        turnId: input.idempotencyKey,
        agentKey: input.scope.agentKey ?? 'unknown',
        estimatedTokens: input.estimatedTokens,
      });
      if (decision?.ok === false || decision?.reason) {
        return { ok: false, reason: 'budget_exhausted', available: Number(decision?.available ?? 0) };
      }
      return { ok: true, reservationId, available: Number(decision?.available ?? 0) };
    },

    async settleBudget(input: { scope: Scope; settlement: BudgetSettlement }): Promise<void> {
      const reservation = reservations.get(input.settlement.reservationId);
      if (!reservation) return;
      if (deps.recordAgentMissionUsage) {
        await deps.recordAgentMissionUsage({
          missionId: reservation.missionId,
          turnId: reservation.turnId,
          agentKey: reservation.agentKey,
          kind: 'turn',
          inputTokens: input.settlement.actualTokens,
          outputTokens: 0,
          ...(input.settlement.actualUsd ? { costUsd: input.settlement.actualUsd } : {}),
        });
      }
      if (deps.releaseAgentMissionTurn) {
        await deps.releaseAgentMissionTurn({ missionId: reservation.missionId, turnId: reservation.turnId });
      }
      reservations.delete(input.settlement.reservationId);
    },

    async createProposal(input: ProposalInput): Promise<{ proposalId: string }> {
      const id = await chatId(input.scope);
      const result = await deps.createAgentToolProposal({
        chatId: id,
        agentKey: input.scope.agentKey,
        tool: input.tool,
        args: input.args,
        summary: input.summary,
      });
      return { proposalId: result?.proposalId ?? '' };
    },

    async claimProposal(input): Promise<ProposalClaim> {
      if (!input.scope.sessionId || !input.scope.agentKey) {
        return { ok: false, reason: 'not_found' };
      }
      const result = await deps.claimAgentToolProposal({
        proposalId: input.proposalId,
        sessionId: input.scope.sessionId,
        agentKey: input.scope.agentKey,
      });
      if (!result?.ok) {
        return { ok: false, reason: result?.reason ?? 'not_pending' };
      }
      const proposal = result.proposal ?? {};
      return {
        ok: true,
        proposalId: input.proposalId,
        token: result.token ?? '',
        proposal: {
          scope: input.scope,
          actor: input.actor,
          tool: proposal.tool ?? 'unknown',
          args: proposal.args ?? {},
          argsHash: proposal.argsHash ?? sha256(proposal.args ?? {}),
          summary: proposal.summary ?? '',
        },
      };
    },

    async appendEvent(input: DomainEvent): Promise<void> {
      if (!deps.appendOrchestrationEvent || !input.scope.sessionId) return;
      await deps.appendOrchestrationEvent({
        sessionId: input.scope.sessionId,
        type: input.type,
        payload: { ...input, payloadHash: input.payloadHash },
      });
    },
  };
}
