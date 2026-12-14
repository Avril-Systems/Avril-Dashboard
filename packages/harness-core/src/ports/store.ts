/**
 * StorePort — persistencia mínima que el turno necesita.
 *
 * No es un ORM ni el modelo completo de Convex: son los ~12 métodos que el
 * kernel usa. Un adaptador (Convex hoy; Postgres/SQLite después) los implementa.
 */
import type { Actor, Scope, UsageRow } from '../../../harness-contracts/src/index.ts';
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
} from './types.ts';

export interface StorePort {
  getSession(scope: Scope): Promise<SessionState | null>;
  listMessages(scope: Scope, window: MessageWindow): Promise<MessageRow[]>;
  appendMessage(input: {
    scope: Scope;
    role: MessageRow['role'];
    content: string;
    createdAt: string;
    toolCallId?: string | null;
  }): Promise<{ id: string }>;
  getSummary(scope: Scope): Promise<{ text: string; tokens: number; cursor: string | null } | null>;
  writeCheckpoint(input: { scope: Scope; checkpoint: CheckpointWrite }): Promise<{ checkpointId: string }>;
  recordToolCall(input: { scope: Scope; record: ToolCallRecord }): Promise<void>;
  recordUsage(input: { scope: Scope; usage: UsageRow }): Promise<void>;

  reserveBudget(input: BudgetReservation): Promise<ReservationResult>;
  settleBudget(input: { scope: Scope; settlement: BudgetSettlement }): Promise<void>;

  createProposal(input: ProposalInput): Promise<{ proposalId: string }>;
  claimProposal(input: { scope: Scope; proposalId: string; actor: Actor }): Promise<ProposalClaim>;

  appendEvent(input: DomainEvent): Promise<void>;

  /**
   * Idempotencia atómica: reclama la clave ANTES de inferir o ejecutar tools.
   * - claimed: este proceso puede ejecutar.
   * - completed: ya existe resultado; no se re-ejecuta.
   * - in_progress: otro proceso tiene el lease.
   */
  claimTurn?(
    scope: Scope,
    idempotencyKey: string,
    claim: { owner: string; leaseMs: number },
  ): Promise<
    | { status: 'claimed' }
    | { status: 'completed'; result: unknown }
    | { status: 'in_progress' }
  >;
  saveTurnResult?(scope: Scope, idempotencyKey: string, result: unknown): Promise<void>;
  releaseTurnClaim?(scope: Scope, idempotencyKey: string): Promise<void>;
  /** Compatibilidad: solo lectura del resultado. */
  getTurnResult?(scope: Scope, idempotencyKey: string): Promise<{ result: unknown } | null>;

  /** Último checkpoint del scope, para reanudar tras una interrupción. */
  getLatestCheckpoint?(scope: Scope): Promise<{
    turnId: string;
    sequence: number;
    status: string;
    completedToolCallIds: string[];
    completedToolCalls?: Array<{ callId: string; tool: string; argsHash: string }>;
    nextSteps: string[];
    lastError?: { code: string; tool?: string; hint?: string } | null;
  } | null>;
}
