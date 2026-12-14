/**
 * DTOs de los puertos.
 *
 * Son la forma en que el kernel habla con un adaptador (Convex, ficheros, MCP).
 * No pretenden ser el modelo de dominio completo: solo lo que el turno necesita.
 * Los tipos transversales (Scope, Actor, traza, provenance, auditoría) viven en
 * `@avril/harness-contracts`.
 */
import type { Actor, Scope } from '../../../harness-contracts/src/index.ts';

export type SessionState = {
  sessionId: string;
  organizationId: string;
  agentKey: string;
  status: 'active' | 'paused' | 'closed' | 'deleting';
  summary: string | null;
  summaryTokens: number;
  cursor: string | null;
};

export type MessageRow = {
  id: string;
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  createdAt: string;
  tokenCount?: number | null;
  toolCallId?: string | null;
};

export type MessageWindow = {
  limit: number;
  before?: string | null;
  minTokens?: number | null;
};

export type CheckpointWrite = {
  turnId: string;
  sequence: number;
  status: 'running' | 'paused' | 'synthesizing' | 'completed' | 'failed';
  completedToolCallIds: string[];
  /** Firmas (tool+argsHash) ya ejecutadas; evita repetir efectos al reanudar. */
  completedToolCalls?: Array<{ callId: string; tool: string; argsHash: string }>;
  pending: Array<Record<string, unknown>>;
  nextSteps: string[];
  lastError?: { code: string; tool?: string; hint?: string } | null;
  /** Nunca incluye resultados completos: solo referencias y resumen. */
  modelStateRef?: string | null;
};

export type ToolCallRecord = {
  turnId: string;
  callId: string;
  tool: string;
  argsHash: string;
  ok: boolean;
  resultHash?: string | null;
  artifactRef?: string | null;
  errorCode?: string | null;
};

export type BudgetReservation = {
  scope: Scope;
  missionId?: string | null;
  estimatedTokens: number;
  estimatedUsd?: number | null;
  idempotencyKey: string;
};

export type ReservationResult =
  | { ok: true; reservationId: string; available: number }
  | { ok: false; reason: 'mission_inactive' | 'budget_exhausted' | 'conflict'; available: number };

export type BudgetSettlement = {
  reservationId: string;
  actualTokens: number;
  actualUsd?: number | null;
  state: 'settled' | 'released' | 'uncertain';
};

export type ProposalInput = {
  scope: Scope;
  actor: Actor;
  tool: string;
  args: Record<string, unknown>;
  argsHash: string;
  summary: string;
  expiresAt?: string | null;
};

export type ProposalClaim =
  | { ok: true; proposalId: string; token: string; proposal: ProposalInput }
  | { ok: false; reason: 'not_found' | 'not_pending' | 'mismatch' };

export type DomainEvent = {
  type: string;
  at: string;
  scope: Scope;
  actor: Actor;
  payloadHash: string;
  idempotencyKey: string;
};
