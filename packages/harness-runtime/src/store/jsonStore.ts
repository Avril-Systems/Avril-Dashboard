/**
 * Store local (JSON) compatible con StorePort.
 *
 * Sirve para CLI, daemon local y pruebas offline. NO es el store de producción:
 * el adaptador Convex es el que persiste en la app. Reservas y liquidaciones
 * son locales y siempre disponibles; el ledger real de misiones vive en Convex.
 */
import { mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { Actor, Scope } from '../../../harness-contracts/src/index.ts';
import type { StorePort } from '../../../harness-core/src/ports/store.ts';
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
} from '../../../harness-core/src/ports/types.ts';

type State = {
  sessions: Record<string, SessionState>;
  messages: Record<string, MessageRow[]>;
  checkpoints: Record<string, unknown[]>;
  toolCalls: unknown[];
  usage: unknown[];
  proposals: Record<string, ProposalInput & { status: 'pending' | 'claimed' | 'consumed'; claimedBy?: string }>;
  events: DomainEvent[];
  turns: Record<string, unknown>;
  // Nota: las entradas nuevas son { status, result?, claimedBy?, leaseExpiresAt?, updatedAt? }.
  seq: number;
};

function emptyState(): State {
  return { sessions: {}, messages: {}, checkpoints: {}, toolCalls: [], usage: [], proposals: {}, events: [], turns: {}, seq: 0 };
}

export function scopeKey(scope: Scope): string {
  return `${scope.organizationId}|${scope.sessionId ?? '-'}|${scope.agentKey ?? '-'}`;
}

export class JsonStore implements StorePort {
  private readonly filePath: string | null;
  private state: State;
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(filePath: string | null, state: State) {
    this.filePath = filePath;
    this.state = state;
  }

  static async open(filePath: string | null): Promise<JsonStore> {
    if (!filePath) return new JsonStore(null, emptyState());
    try {
      const raw = await readFile(filePath, 'utf8');
      return new JsonStore(filePath, { ...emptyState(), ...(JSON.parse(raw) as State) });
    } catch {
      return new JsonStore(filePath, emptyState());
    }
  }

  private async reload(): Promise<void> {
    if (!this.filePath) return;
    try {
      const raw = await readFile(this.filePath, 'utf8');
      this.state = { ...emptyState(), ...(JSON.parse(raw) as State) };
    } catch {
      // sin archivo: se conserva el estado actual
    }
  }

  private async withLock<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.then(() => undefined, () => undefined);
    return run;
  }

  private async withFileLock<T>(fn: () => Promise<T>): Promise<T> {
    if (!this.filePath) return this.withLock(fn);
    const lockPath = `${this.filePath}.lock`;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      try {
        const handle = await open(lockPath, 'wx');
        try {
          return await fn();
        } finally {
          await handle.close();
          await rm(lockPath, { force: true });
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    }
    throw new Error('JsonStore: no se pudo adquirir el lock de idempotencia');
  }

  private async save(): Promise<void> {
    if (!this.filePath) return;
    await mkdir(dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    await writeFile(tmp, JSON.stringify(this.state), 'utf8');
    await rename(tmp, this.filePath);
  }

  async getSession(scope: Scope): Promise<SessionState | null> {
    const key = scopeKey(scope);
    const existing = this.state.sessions[key];
    if (existing) return existing;
    const session: SessionState = {
      sessionId: scope.sessionId ?? 'local-session',
      organizationId: scope.organizationId,
      agentKey: scope.agentKey ?? 'local-agent',
      status: 'active',
      summary: null,
      summaryTokens: 0,
      cursor: null,
    };
    this.state.sessions[key] = session;
    await this.save();
    return session;
  }

  async listMessages(scope: Scope, window: MessageWindow): Promise<MessageRow[]> {
    const rows = this.state.messages[scopeKey(scope)] ?? [];
    const filtered = window.before
      ? rows.filter((row) => Date.parse(row.createdAt) < Date.parse(window.before as string))
      : rows;
    return filtered.slice(-Math.max(1, window.limit));
  }

  async appendMessage(input: {
    scope: Scope;
    role: MessageRow['role'];
    content: string;
    createdAt: string;
    toolCallId?: string | null;
  }): Promise<{ id: string }> {
    const key = scopeKey(input.scope);
    const rows = this.state.messages[key] ?? [];
    const id = `msg_${this.state.seq++}`;
    rows.push({
      id,
      role: input.role,
      content: input.content,
      createdAt: input.createdAt,
      toolCallId: input.toolCallId ?? null,
    });
    this.state.messages[key] = rows;
    await this.save();
    return { id };
  }

  async getSummary(scope: Scope): Promise<{ text: string; tokens: number; cursor: string | null } | null> {
    const session = this.state.sessions[scopeKey(scope)];
    if (!session?.summary) return null;
    return { text: session.summary, tokens: session.summaryTokens, cursor: session.cursor };
  }

  async writeCheckpoint(input: { scope: Scope; checkpoint: CheckpointWrite }): Promise<{ checkpointId: string }> {
    const key = scopeKey(input.scope);
    const list = this.state.checkpoints[key] ?? [];
    const checkpointId = `ckpt_${this.state.seq++}`;
    list.push({ checkpointId, ...input.checkpoint });
    this.state.checkpoints[key] = list;
    await this.save();
    return { checkpointId };
  }

  async recordToolCall(input: { scope: Scope; record: ToolCallRecord }): Promise<void> {
    this.state.toolCalls.push({ scope: input.scope, ...input.record });
    await this.save();
  }

  async recordUsage(input: { scope: Scope; usage: unknown }): Promise<void> {
    this.state.usage.push({ scope: input.scope, usage: input.usage });
    await this.save();
  }

  async reserveBudget(input: BudgetReservation): Promise<ReservationResult> {
    return { ok: true, reservationId: `local_${this.state.seq++}`, available: Number.MAX_SAFE_INTEGER };
  }

  async settleBudget(_input: { scope: Scope; settlement: BudgetSettlement }): Promise<void> {}

  async createProposal(input: ProposalInput): Promise<{ proposalId: string }> {
    const proposalId = `prop_${this.state.seq++}`;
    this.state.proposals[proposalId] = { ...input, status: 'pending' };
    await this.save();
    return { proposalId };
  }

  async claimProposal(input: { scope: Scope; proposalId: string; actor: Actor }): Promise<ProposalClaim> {
    const proposal = this.state.proposals[input.proposalId];
    if (!proposal) return { ok: false, reason: 'not_found' };
    if (proposal.status !== 'pending') return { ok: false, reason: 'not_pending' };
    proposal.status = 'claimed';
    proposal.claimedBy = input.actor.id;
    await this.save();
    return { ok: true, proposalId: input.proposalId, token: `tok_${this.state.seq++}`, proposal };
  }

  async appendEvent(input: DomainEvent): Promise<void> {
    this.state.events.push(input);
    await this.save();
  }

  async claimTurn(
    scope: Scope,
    idempotencyKey: string,
    claim: { owner: string; leaseMs: number },
  ): Promise<{ status: 'claimed' } | { status: 'completed'; result: unknown } | { status: 'in_progress' }> {
    return this.withFileLock(async () => {
      await this.reload();
      const key = `${scopeKey(scope)}|${idempotencyKey}`;
      const entry = this.state.turns[key];
      if (entry && typeof entry === 'object' && 'status' in (entry as Record<string, unknown>)) {
        const record = entry as { status: string; result?: unknown; leaseExpiresAt?: number };
        if (record.status === 'completed') return { status: 'completed' as const, result: record.result };
        if (record.status === 'running' && (record.leaseExpiresAt ?? 0) > Date.now()) {
          return { status: 'in_progress' as const };
        }
      } else if (entry !== undefined) {
        // Compatibilidad con entradas antiguas (resultado directo).
        return { status: 'completed' as const, result: entry };
      }
      this.state.turns[key] = {
        status: 'running',
        claimedBy: claim.owner,
        leaseExpiresAt: Date.now() + claim.leaseMs,
        updatedAt: new Date().toISOString(),
      };
      await this.save();
      return { status: 'claimed' as const };
    });
  }

  async releaseTurnClaim(scope: Scope, idempotencyKey: string): Promise<void> {
    await this.withFileLock(async () => {
      await this.reload();
      const key = `${scopeKey(scope)}|${idempotencyKey}`;
      this.state.turns[key] = {
        status: 'failed',
        leaseExpiresAt: 0,
        updatedAt: new Date().toISOString(),
      };
      await this.save();
    });
  }

  async getTurnResult(scope: Scope, idempotencyKey: string): Promise<{ result: unknown } | null> {
    const key = `${scopeKey(scope)}|${idempotencyKey}`;
    const entry = this.state.turns[key];
    if (entry === undefined) return null;
    if (entry && typeof entry === 'object' && 'status' in (entry as Record<string, unknown>)) {
      const record = entry as { status: string; result?: unknown };
      return record.status === 'completed' ? { result: record.result } : null;
    }
    return { result: entry };
  }

  async saveTurnResult(scope: Scope, idempotencyKey: string, result: unknown): Promise<void> {
    await this.withFileLock(async () => {
      await this.reload();
      const key = `${scopeKey(scope)}|${idempotencyKey}`;
      this.state.turns[key] = {
        status: 'completed',
        result,
        leaseExpiresAt: 0,
        updatedAt: new Date().toISOString(),
      };
      await this.save();
    });
  }

  async getLatestCheckpoint(scope: Scope): Promise<{
    turnId: string;
    sequence: number;
    status: string;
    completedToolCallIds: string[];
    completedToolCalls?: Array<{ callId: string; tool: string; argsHash: string }>;
    nextSteps: string[];
    lastError?: { code: string; tool?: string; hint?: string } | null;
  } | null> {
    const list = (this.state.checkpoints[scopeKey(scope)] ?? []) as Array<Record<string, any>>;
    const last = list.at(-1);
    if (!last) return null;
    return {
      turnId: String(last.turnId ?? ''),
      sequence: Number(last.sequence ?? 0),
      status: String(last.status ?? ''),
      completedToolCallIds: Array.isArray(last.completedToolCallIds) ? last.completedToolCallIds : [],
      completedToolCalls: Array.isArray(last.completedToolCalls) ? last.completedToolCalls : [],
      nextSteps: Array.isArray(last.nextSteps) ? last.nextSteps : [],
      lastError: last.lastError ?? null,
    };
  }

  /** Solo para inspección de pruebas. */
  snapshot(): { messages: number; checkpoints: number; toolCalls: number; proposals: number } {
    return {
      messages: Object.values(this.state.messages).reduce((total, rows) => total + rows.length, 0),
      checkpoints: Object.values(this.state.checkpoints).reduce((total, rows) => total + rows.length, 0),
      toolCalls: this.state.toolCalls.length,
      proposals: Object.keys(this.state.proposals).length,
    };
  }
}
