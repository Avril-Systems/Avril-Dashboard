/**
 * P0 — Traza de turno versionada y encadenada.
 *
 * Una traza es una secuencia inmutable de eventos. Cada evento incluye el hash
 * del payload y el hash del evento anterior, de modo que:
 *   - el digest final identifica la ejecución completa;
 *   - alterar un evento invalida toda la cadena posterior;
 *   - dos ejecuciones equivalentes producen el mismo digest.
 *
 * La traza es TELEMETRÍA OPERACIONAL: contiene payloads para depurar. No es el
 * registro de auditoría (ver `audit.mjs`), que es metadata-only, ni el registro
 * de provenance (ver `provenance.mjs`), que describe unidades de conocimiento.
 */
import { sha256 } from './canonical.mjs';

export const TRACE_VERSION = 'p0.1';
export const GENESIS = '0'.repeat(64);

export const EVENT_TYPES = new Set([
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
]);

const DEFAULT_STEP_MS = 1000;

/**
 * Construye la traza encadenada de un turno.
 *
 * @param {object} input
 * @param {string} input.turnId
 * @param {string} input.scenarioId
 * @param {string} [input.variantId]
 * @param {string} input.startedAt  ISO-8601 del inicio del turno.
 * @param {Array<{type: string, payload?: object, at?: string}>} input.events
 */
export function buildTrace({ turnId, scenarioId, variantId, startedAt, events }) {
  const base = Date.parse(startedAt);
  if (!Number.isFinite(base)) throw new TypeError(`startedAt inválido: ${startedAt}`);

  let prevHash = GENESIS;
  const hashed = events.map((raw, seq) => {
    if (!EVENT_TYPES.has(raw.type)) {
      throw new TypeError(`Evento desconocido en ${turnId}#${seq}: ${raw.type}`);
    }
    const at = raw.at ?? new Date(base + seq * DEFAULT_STEP_MS).toISOString();
    const payloadHash = sha256(raw.payload ?? {});
    const body = {
      version: TRACE_VERSION,
      seq,
      turnId,
      type: raw.type,
      at,
      payloadHash,
      prevHash,
    };
    const hash = sha256(body);
    prevHash = hash;
    return { ...body, payload: raw.payload ?? {}, hash };
  });

  return {
    version: TRACE_VERSION,
    scenarioId,
    variantId: variantId ?? null,
    turnId,
    startedAt,
    digest: prevHash,
    eventCount: hashed.length,
    events: hashed,
  };
}

/** Verifica integridad estructural y de cadena. Devuelve lista de errores. */
export function verifyTrace(trace) {
  const errors = [];
  if (!trace || trace.version !== TRACE_VERSION) errors.push('version inesperada');
  if (!Array.isArray(trace?.events) || trace.events.length === 0) {
    errors.push('traza vacía');
    return errors;
  }
  let prevHash = GENESIS;
  trace.events.forEach((event, index) => {
    if (event.seq !== index) errors.push(`seq no contiguo en ${index}`);
    if (event.prevHash !== prevHash) errors.push(`prevHash roto en ${index}`);
    if (!EVENT_TYPES.has(event.type)) errors.push(`tipo desconocido en ${index}`);
    const expected = sha256({
      version: event.version,
      seq: event.seq,
      turnId: event.turnId,
      type: event.type,
      at: event.at,
      payloadHash: event.payloadHash,
      prevHash: event.prevHash,
    });
    if (expected !== event.hash) errors.push(`hash inválido en ${index}`);
    if (sha256(event.payload ?? {}) !== event.payloadHash) {
      errors.push(`payload alterado en ${index}`);
    }
    prevHash = event.hash;
  });
  if (prevHash !== trace.digest) errors.push('digest no coincide con el último hash');
  return errors;
}

/** Extrae los eventos de un tipo concreto. */
export function eventsOfType(trace, type) {
  return trace.events.filter((event) => event.type === type);
}

/** Vista resumida para informes: sin payloads. */
export function traceSummary(trace) {
  return {
    turnId: trace.turnId,
    scenarioId: trace.scenarioId,
    variantId: trace.variantId,
    digest: trace.digest,
    eventCount: trace.eventCount,
    startedAt: trace.startedAt,
  };
}
