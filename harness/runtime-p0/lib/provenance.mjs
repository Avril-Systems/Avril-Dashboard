/**
 * P0 — Provenance del conocimiento.
 *
 * Una unidad de conocimiento (KU) declara SIEMPRE cinco cosas:
 *   1. origen      — de dónde salió (humano, agente, herramienta, externo, sistema)
 *   2. autoría     — quién/ qué la produjo (actor, agente, modelo, versión de prompt)
 *   3. temporalidad— cuándo se registró y cuándo es válida en el mundo
 *   4. evidencia   — qué la respalda (documento, mensaje, tool call, artefacto)
 *   5. derivación  — de qué otras unidades deriva, cita, resume o supersede
 *
 * Esto es distinto de la traza (telemetría operacional) y del registro de
 * auditoría (acciones, metadata-only). Los tres flujos se guardan por separado
 * y se pueden cruzar por id/hash, pero ninguno sustituye a otro.
 *
 * El esquema es un subconjunto deliberado de W3C PROV-O para que un export a
 * RDF sea una proyección y no una migración:
 *   Entity → KU · Activity → run/tool call · Agent → autor · wasDerivedFrom → derivations
 */
import { sha256Text } from './canonical.mjs';

export const PROVENANCE_VERSION = 'p0.1';

export const UNIT_KINDS = new Set([
  'message',
  'tool_result',
  'artifact',
  'decision',
  'fact',
  'summary',
  'document',
]);

export const ORIGIN_TYPES = new Set(['human', 'agent', 'tool', 'external', 'system']);
export const TRUST_LEVELS = new Set(['confirmed', 'researched', 'hypothesis', 'untrusted']);
export const RELATIONS = new Set([
  'derived_from',
  'cites',
  'summarizes',
  'supersedes',
  'generated_by',
]);

export const PROV_O_MAP = {
  entity: 'KnowledgeUnit',
  activity: 'run / tool call (agentToolCalls, harnessActivities)',
  agent: 'authorship.actorId + model + promptVersion',
  wasGeneratedBy: 'origin.ref + actionId',
  wasDerivedFrom: 'derivations[] relation=derived_from',
  wasAttributedTo: 'authorship',
  wasRevisionOf: 'temporality.supersedes',
  qualifiedInfluence: 'evidence[] + temporality.validFrom/validTo',
};

/**
 * Normaliza y valida una unidad. El contenido NUNCA se guarda en el flujo de
 * provenance: solo su hash (el contenido vive en su sistema de origen).
 */
export function makeUnit(input, { recordedAt } = {}) {
  const unit = {
    id: input.id,
    kind: input.kind,
    label: input.label ?? input.id,
    contentHash: input.content ? sha256Text(input.content) : input.contentHash,
    origin: {
      type: input.origin?.type,
      ref: input.origin?.ref,
    },
    authorship: {
      actorId: input.authorship?.actorId,
      agentKey: input.authorship?.agentKey ?? null,
      model: input.authorship?.model ?? null,
      promptVersion: input.authorship?.promptVersion ?? null,
    },
    temporality: {
      recordedAt: input.temporality?.recordedAt ?? recordedAt ?? null,
      validFrom: input.temporality?.validFrom ?? null,
      validTo: input.temporality?.validTo ?? null,
      supersedes: input.temporality?.supersedes ?? null,
    },
    evidence: (input.evidence ?? []).map((item) => ({
      kind: item.kind,
      ref: item.ref,
      hash: item.hash ?? null,
    })),
    derivations: (input.derivations ?? []).map((item) => ({
      from: item.from,
      relation: item.relation,
    })),
    trust: input.trust,
    scope: {
      organizationId: input.scope?.organizationId,
      processId: input.scope?.processId ?? null,
      sessionId: input.scope?.sessionId ?? null,
      agentKey: input.scope?.agentKey ?? null,
    },
  };
  return unit;
}

/** Valida un conjunto: campos, hashes, referencias y coherencia temporal. */
export function validateUnits(units) {
  const errors = [];
  const byId = new Map();

  for (const unit of units) {
    if (!unit?.id) {
      errors.push('unidad sin id');
      continue;
    }
    if (byId.has(unit.id)) errors.push(`id duplicado: ${unit.id}`);
    byId.set(unit.id, unit);

    if (!UNIT_KINDS.has(unit.kind)) errors.push(`${unit.id}: kind inválido (${unit.kind})`);
    if (!/^[0-9a-f]{64}$/.test(unit.contentHash ?? '')) {
      errors.push(`${unit.id}: contentHash inválido`);
    }
    if (!ORIGIN_TYPES.has(unit.origin?.type)) errors.push(`${unit.id}: origin.type inválido`);
    if (!unit.origin?.ref) errors.push(`${unit.id}: origin.ref requerido`);
    if (!unit.authorship?.actorId) errors.push(`${unit.id}: authorship.actorId requerido`);
    if (!unit.temporality?.recordedAt) errors.push(`${unit.id}: temporality.recordedAt requerido`);
    if (!unit.scope?.organizationId) errors.push(`${unit.id}: scope.organizationId requerido`);
    if (!TRUST_LEVELS.has(unit.trust)) errors.push(`${unit.id}: trust inválido`);
    if (unit.evidence.length === 0) errors.push(`${unit.id}: se requiere al menos una evidencia`);

    const { validFrom, validTo } = unit.temporality ?? {};
    if (validFrom && validTo && Date.parse(validFrom) >= Date.parse(validTo)) {
      errors.push(`${unit.id}: validFrom >= validTo`);
    }
  }

  for (const unit of units) {
    for (const derivation of unit.derivations ?? []) {
      if (!RELATIONS.has(derivation.relation)) {
        errors.push(`${unit.id}: relación inválida (${derivation.relation})`);
      }
      if (!byId.has(derivation.from)) {
        errors.push(`${unit.id}: deriva de unidad inexistente (${derivation.from})`);
      }
      if (derivation.from === unit.id) errors.push(`${unit.id}: se deriva de sí misma`);
    }
    const supersedes = unit.temporality?.supersedes;
    if (supersedes) {
      const previous = byId.get(supersedes);
      if (!previous) errors.push(`${unit.id}: supersede a unidad inexistente (${supersedes})`);
      else if (previous.scope?.organizationId !== unit.scope?.organizationId) {
        errors.push(`${unit.id}: supersede una unidad de otra organización`);
      }
    }
  }

  // Unidades superseded deben cerrar su intervalo.
  for (const unit of units) {
    const supersededBy = units.filter((candidate) => candidate.temporality?.supersedes === unit.id);
    if (supersededBy.length > 1) errors.push(`${unit.id}: superseded por más de una unidad`);
    if (supersededBy.length === 1 && !unit.temporality?.validTo) {
      errors.push(`${unit.id}: fue superseded pero no tiene validTo`);
    }
  }

  return errors;
}

/** ¿La unidad es válida en el instante `at`? */
export function isValidAt(unit, at) {
  const t = Date.parse(at);
  const from = unit.temporality?.validFrom ? Date.parse(unit.temporality.validFrom) : -Infinity;
  const to = unit.temporality?.validTo ? Date.parse(unit.temporality.validTo) : Infinity;
  return from <= t && t < to;
}

/** Cadena de derivación de una unidad (ids, en orden). */
export function derivationChain(unit, byId, seen = new Set()) {
  if (!unit || seen.has(unit.id)) return [];
  seen.add(unit.id);
  const chain = [unit.id];
  for (const derivation of unit.derivations ?? []) {
    chain.push(...derivationChain(byId.get(derivation.from), byId, seen));
  }
  return chain;
}
