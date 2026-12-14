/**
 * P0 — Provenance (adaptador del contrato v1).
 *
 * Desde P1 la forma canónica vive en `@avril/harness-contracts`:
 *   - `KnowledgeUnit` exige `epistemic` (evidencia, observación, afirmación,
 *     interpretación o conocimiento derivado), `trust` y `verification`.
 *   - El hash prueba integridad; la verificación es un acto separado.
 *   - La validación del conjunto la hace `validateKnowledgeGraph`.
 *
 * Este módulo solo construye unidades para el arnés de escenarios.
 */
import {
  EPISTEMIC_TYPES,
  PROVENANCE_VERSION,
  UNIT_KINDS,
  ORIGIN_TYPES,
  TRUST_LEVELS,
  DERIVATION_RELATIONS,
  isValidAt as contractIsValidAt,
  validateKnowledgeGraph,
} from '../../../packages/harness-contracts/src/index.ts';
import { sha256Text } from './canonical.mjs';

export { PROVENANCE_VERSION, UNIT_KINDS, ORIGIN_TYPES, TRUST_LEVELS };
export const RELATIONS = DERIVATION_RELATIONS;
export { EPISTEMIC_TYPES };

export const PROV_O_MAP = {
  entity: 'KnowledgeUnit',
  activity: 'run / tool call (agentToolCalls, harnessActivities)',
  agent: 'authorship.actorId + model + promptVersion',
  wasGeneratedBy: 'origin.ref + actionId',
  wasDerivedFrom: 'derivations[] relation=derived_from',
  wasAttributedTo: 'authorship',
  wasRevisionOf: 'temporality.supersedes',
  qualifiedInfluence: 'evidence[] + temporality.validFrom/validTo',
  verification: 'epistemic.verification (separada del hash)',
};

/** Verificación por defecto: nadie ha verificado; el hash no implica veracidad. */
function defaultVerification(recordedAt) {
  return { status: 'unverified', method: 'none', verifiedBy: null, verifiedAt: null, note: null };
}

function defaultEpistemic(input, recordedAt) {
  const kind = input.kind;
  const actorId = input.authorship?.actorId ?? 'system:unknown';
  const trust = input.trust;
  switch (kind) {
    case 'tool_result':
      return {
        type: 'observation',
        trust: trust ?? 'confirmed',
        verification: {
          status: 'verified',
          method: 'execution',
          verifiedBy: { id: 'system:tool-runtime', kind: 'system' },
          verifiedAt: recordedAt,
          note: 'Observación del sistema: el resultado existe, no que sea correcto.',
        },
      };
    case 'document':
    case 'artifact':
      return { type: 'evidence', trust: trust ?? 'confirmed', verification: defaultVerification(recordedAt) };
    case 'decision':
      return {
        type: 'claim',
        trust: trust ?? 'confirmed',
        verification: {
          status: 'verified',
          method: 'human_attestation',
          verifiedBy: { id: actorId, kind: 'human' },
          verifiedAt: recordedAt,
          note: 'Afirmación de un humano; verificada como decisión, no como hecho del mundo.',
        },
      };
    case 'summary':
      return { type: 'interpretation', trust: trust ?? 'researched', verification: defaultVerification(recordedAt) };
    case 'message':
      return { type: 'claim', trust: trust ?? 'untrusted', verification: defaultVerification(recordedAt) };
    case 'fact':
    default:
      return { type: 'evidence', trust: trust ?? 'researched', verification: defaultVerification(recordedAt) };
  }
}

/**
 * Normaliza una unidad. El contenido NUNCA se guarda: solo su hash.
 */
export function makeUnit(input, { recordedAt } = {}) {
  const at = input.temporality?.recordedAt ?? recordedAt ?? null;
  return {
    id: input.id,
    contractsVersion: PROVENANCE_VERSION,
    kind: input.kind,
    label: input.label ?? input.id,
    contentHash: input.content ? sha256Text(input.content) : input.contentHash,
    epistemic: input.epistemic ?? defaultEpistemic(input, at),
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
      recordedAt: at,
      validFrom: input.temporality?.validFrom ?? null,
      validTo: input.temporality?.validTo ?? null,
      supersedes: input.temporality?.supersedes ?? null,
    },
    evidence: (input.evidence ?? []).map((item) => ({
      kind: item.kind,
      ref: item.ref,
      contentHash: item.hash ?? null,
      excerptHash: item.excerptHash ?? null,
      note: item.note ?? null,
    })),
    derivations: (input.derivations ?? []).map((item) => ({
      from: item.from,
      relation: item.relation,
      rationale: item.rationale ?? null,
    })),
    scope: {
      organizationId: input.scope?.organizationId,
      processId: input.scope?.processId ?? null,
      sessionId: input.scope?.sessionId ?? null,
      agentKey: input.scope?.agentKey ?? null,
    },
  };
}

/** Validación del conjunto delega en el contrato v1. */
export function validateUnits(units) {
  return validateKnowledgeGraph(units);
}

export function isValidAt(unit, at) {
  return contractIsValidAt(unit, at);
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
