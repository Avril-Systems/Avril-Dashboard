/**
 * TelemetryPort — telemetría operacional.
 *
 * Contiene payloads y métricas; nunca es el registro de auditoría ni el de
 * provenance. Un adaptador puede escribir JSONL (P0), OTel o Convex.
 */
import type { TraceEvent } from '../../../harness-contracts/src/events.ts';

export interface Span {
  setAttribute(key: string, value: unknown): void;
  end(): void;
}

export interface TelemetryPort {
  span(name: string, attributes?: Record<string, unknown>): Span;
  record(metric: string, value: number, attributes?: Record<string, unknown>): void;
  /** Persiste un evento de traza ya encadenado. Opcional: P0 escribe ficheros. */
  traceEvent?(event: TraceEvent): Promise<void>;
}
