/**
 * Eventos de traza (telemetría operacional).
 *
 * La traza es el flujo que SÍ contiene payloads: sirve para depurar y comparar.
 * No es el registro de provenance ni el de auditoría; ver `provenance.ts` y
 * `audit.ts`. Un evento no prueba una acción ni una verdad: prueba que ocurrió.
 */
export const TRACE_VERSION = '1.0.0' as const;

export const EVENT_TYPES = [
  'turn.started',
  'context.assembled',
  'model.request',
  'model.response',
  'tool.requested',
  'tool.completed',
  'checkpoint.written',
  'budget.warning',
  'budget.exhausted',
  'knowledge.recorded',
  'action.executed',
  'delegation.started',
  'delegation.completed',
  'interruption',
  'turn.completed',
  'turn.failed',
] as const;

export type TraceEventType = (typeof EVENT_TYPES)[number];

export type TraceEventPayload = Record<string, unknown>;

export type TraceEvent = {
  version: typeof TRACE_VERSION;
  seq: number;
  turnId: string;
  type: TraceEventType;
  /** ISO-8601 determinista; no es la hora de pared del consumidor. */
  at: string;
  payload: TraceEventPayload;
  payloadHash: string;
  prevHash: string;
  hash: string;
};

export type Trace = {
  version: typeof TRACE_VERSION;
  scenarioId: string;
  variantId: string | null;
  turnId: string;
  startedAt: string;
  digest: string;
  eventCount: number;
  events: TraceEvent[];
};

export const GENESIS_HASH = '0'.repeat(64);

export function isTraceEventType(value: unknown): value is TraceEventType {
  return typeof value === 'string' && (EVENT_TYPES as readonly string[]).includes(value);
}
