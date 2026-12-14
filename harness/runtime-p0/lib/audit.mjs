/**
 * P0 — Auditoría verificable de acciones (metadata-only).
 *
 * Tercer flujo, distinto de la traza y del provenance:
 *   - traza:      qué pasó, con payloads, para depurar.
 *   - provenance: qué conocimiento se produjo y de qué deriva.
 *   - auditoría:  qué ACCIÓN se ejecutó, quién, sobre qué, con qué resultado,
 *                 encadenada por hash y anclable externamente.
 *
 * Por diseño no guarda contenido: solo ids, hashes y metadatos. Eso la hace
 * exportable a un cliente o a un anclaje criptográfico sin filtrar datos.
 *
 * El anclaje está detrás de un puerto (`anchorRoot`) con `provider: 'none'` por
 * defecto. Celo es una opción futura: se anclaría únicamente el hash raíz de la
 * cadena, nunca el contenido ni métricas de uso.
 */
import { sha256 } from './canonical.mjs';

export const AUDIT_VERSION = 'p0.1';
const GENESIS = '0'.repeat(64);

const CONTENT_KEYS = new Set(['content', 'text', 'preview', 'body', 'message', 'args']);

function assertMetadataOnly(record) {
  for (const key of Object.keys(record)) {
    if (CONTENT_KEYS.has(key)) {
      throw new TypeError(`auditoría: campo de contenido prohibido (${key})`);
    }
  }
}

/**
 * Construye la cadena de auditoría de un turno a partir de la traza.
 * Solo incluye eventos con efecto observable (acciones), más el cierre del turno.
 */
export function buildAudit({ trace, actor }) {
  const records = [];
  let prevHash = GENESIS;

  for (const event of trace.events) {
    const payload = event.payload ?? {};
    const record = {
      version: AUDIT_VERSION,
      seq: records.length,
      at: event.at,
      turnId: trace.turnId,
      action: event.type,
      actor: actor ?? 'unknown',
      target:
        payload.tool ??
        payload.callId ??
        payload.delegationId ??
        payload.checkpointId ??
        null,
      argsHash: payload.argsHash ?? null,
      resultHash: payload.resultHash ?? null,
      payloadHash: event.payloadHash,
      prevHash,
    };
    assertMetadataOnly(record);
    const hash = sha256(record);
    records.push({ ...record, hash });
    prevHash = hash;
  }

  return {
    version: AUDIT_VERSION,
    turnId: trace.turnId,
    rootHash: prevHash,
    recordCount: records.length,
    records,
  };
}

export function verifyAuditChain(audit) {
  const errors = [];
  let prevHash = GENESIS;
  audit.records.forEach((record, index) => {
    if (record.seq !== index) errors.push(`seq no contiguo en ${index}`);
    if (record.prevHash !== prevHash) errors.push(`prevHash roto en ${index}`);
    const expected = sha256({
      version: record.version,
      seq: record.seq,
      at: record.at,
      turnId: record.turnId,
      action: record.action,
      actor: record.actor,
      target: record.target,
      argsHash: record.argsHash,
      resultHash: record.resultHash,
      payloadHash: record.payloadHash,
      prevHash: record.prevHash,
    });
    if (expected !== record.hash) errors.push(`hash inválido en ${index}`);
    prevHash = record.hash;
  });
  if (prevHash !== audit.rootHash) errors.push('rootHash no coincide con el último registro');
  return errors;
}

/**
 * Puerto de anclaje. `none` = no se ancla nada (estado P0).
 * `celo` queda declarado pero NO implementado ni habilitado: no hay red, ni
 * llaves, ni costo. Si algún día se habilita, solo recibe `rootHash`.
 */
export function anchorRoot(audit, { provider = 'none', at = null } = {}) {
  if (provider === 'none') {
    return {
      provider,
      anchored: false,
      rootHash: audit.rootHash,
      at,
      note: 'Anclaje deshabilitado en P0. Solo se anclaría el rootHash, nunca contenido.',
    };
  }
  if (provider === 'celo') {
    return {
      provider,
      anchored: false,
      rootHash: audit.rootHash,
      at,
      note: 'Celo declarado como opción (ADR-001); no implementado en P0 y sin operaciones facturables.',
    };
  }
  throw new TypeError(`Proveedor de anclaje desconocido: ${provider}`);
}

export function auditSummary(audit) {
  return {
    version: audit.version,
    turnId: audit.turnId,
    rootHash: audit.rootHash,
    recordCount: audit.recordCount,
    actions: audit.records.reduce((acc, record) => {
      acc[record.action] = (acc[record.action] ?? 0) + 1;
      return acc;
    }, {}),
  };
}
