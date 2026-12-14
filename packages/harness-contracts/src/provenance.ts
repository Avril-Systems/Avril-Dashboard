/**
 * Provenance del conocimiento.
 *
 * Regla fundacional: **un hash demuestra integridad, no veracidad**. Que el
 * contenido no haya cambiado no dice si es cierto. Por eso cada unidad separa
 * tres cosas que suelen confundirse:
 *
 *   1. `epistemic.type` — qué clase de enunciado es (evidencia, observación,
 *      afirmación, interpretación o conocimiento derivado).
 *   2. `epistemic.trust` — cuánto se confía en él (confirmado, investigado,
 *      hipótesis, no confiable).
 *   3. `epistemic.verification` — si alguien lo verificó, cómo y cuándo.
 *
 * El hash solo cubre el contenido. La verificación es un acto separado, con
 * actor y fecha, y puede estar ausente sin invalidar la unidad.
 *
 * Mapeo a W3C PROV-O: Entity → KnowledgeUnit, Activity → origin.ref/actionId,
 * Agent → authorship, wasDerivedFrom → derivations, wasRevisionOf → supersedes.
 */
import type { Actor, Scope } from './scope.ts';

export const PROVENANCE_VERSION = '1.0.0' as const;

export const EPISTEMIC_TYPES = [
  'evidence',
  'observation',
  'claim',
  'interpretation',
  'derived',
] as const;
export type EpistemicType = (typeof EPISTEMIC_TYPES)[number];

export const TRUST_LEVELS = ['confirmed', 'researched', 'hypothesis', 'untrusted'] as const;
export type TrustLevel = (typeof TRUST_LEVELS)[number];

export const VERIFICATION_STATUSES = ['unverified', 'verified', 'refuted', 'inconclusive'] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

export const UNIT_KINDS = [
  'message',
  'tool_result',
  'artifact',
  'document',
  'decision',
  'fact',
  'summary',
] as const;
export type KnowledgeUnitKind = (typeof UNIT_KINDS)[number];

export const ORIGIN_TYPES = ['human', 'agent', 'tool', 'external', 'system'] as const;
export type OriginType = (typeof ORIGIN_TYPES)[number];

export const DERIVATION_RELATIONS = [
  'derived_from',
  'cites',
  'summarizes',
  'supersedes',
  'generated_by',
] as const;
export type DerivationRelation = (typeof DERIVATION_RELATIONS)[number];

export type EvidenceRef = {
  kind: 'document' | 'message' | 'tool_call' | 'artifact' | 'knowledge_unit' | 'external';
  /** Referencia estable en el sistema de origen (nunca el contenido). */
  ref: string;
  /** Hash del contenido referenciado, si existe. Integridad, no veracidad. */
  contentHash?: string | null;
  /** Hash del fragmento citado, cuando la evidencia es un extracto. */
  excerptHash?: string | null;
  note?: string | null;
};

export type Derivation = {
  from: string;
  relation: DerivationRelation;
  /** Por qué se deriva; ayuda a auditar interpretaciones. */
  rationale?: string | null;
};

export type Temporality = {
  /** Cuándo el sistema registró la unidad (tiempo de transacción). */
  recordedAt: string;
  /** Desde cuándo es válida en el mundo (tiempo válido). */
  validFrom?: string | null;
  /** Hasta cuándo fue válida; obligatorio si otra unidad la supersede. */
  validTo?: string | null;
  /** Id de la unidad que esta reemplaza. */
  supersedes?: string | null;
};

export type Verification = {
  status: VerificationStatus;
  /** Método: human_attestation, source_check, cross_check, execution, none. */
  method: string;
  verifiedBy?: Actor | null;
  verifiedAt?: string | null;
  note?: string | null;
};

export type Authorship = {
  actorId: string;
  agentKey?: string | null;
  model?: string | null;
  promptVersion?: string | null;
};

export type KnowledgeUnit = {
  id: string;
  contractsVersion: typeof PROVENANCE_VERSION;
  kind: KnowledgeUnitKind;
  label: string;
  /** Hash del contenido. Prueba integridad; NO prueba veracidad. */
  contentHash: string;
  epistemic: {
    type: EpistemicType;
    trust: TrustLevel;
    verification: Verification;
  };
  origin: { type: OriginType; ref: string };
  authorship: Authorship;
  temporality: Temporality;
  evidence: EvidenceRef[];
  derivations: Derivation[];
  scope: Scope;
};

const HEX64 = /^[0-9a-f]{64}$/;

/**
 * Valida una unidad aislada. Devuelve errores legibles; nunca lanza.
 * La verificación NO se exige: una unidad puede ser válida y no estar verificada.
 */
export function validateKnowledgeUnit(unit: KnowledgeUnit): string[] {
  const errors: string[] = [];
  if (!unit?.id) errors.push('unidad sin id');
  if (unit?.contractsVersion !== PROVENANCE_VERSION) errors.push(`${unit?.id}: contractsVersion inválida`);
  if (!(UNIT_KINDS as readonly string[]).includes(unit?.kind)) errors.push(`${unit?.id}: kind inválido`);
  if (!HEX64.test(unit?.contentHash ?? '')) errors.push(`${unit?.id}: contentHash inválido`);
  if (!(ORIGIN_TYPES as readonly string[]).includes(unit?.origin?.type)) {
    errors.push(`${unit?.id}: origin.type inválido`);
  }
  if (!unit?.origin?.ref) errors.push(`${unit?.id}: origin.ref requerido`);
  if (!unit?.authorship?.actorId) errors.push(`${unit?.id}: authorship.actorId requerido`);
  if (!unit?.temporality?.recordedAt) errors.push(`${unit?.id}: temporality.recordedAt requerido`);
  if (!unit?.scope?.organizationId) errors.push(`${unit?.id}: scope.organizationId requerido`);

  const epistemic = unit?.epistemic;
  if (!epistemic) {
    errors.push(`${unit?.id}: epistemic requerido`);
  } else {
    if (!(EPISTEMIC_TYPES as readonly string[]).includes(epistemic.type)) {
      errors.push(`${unit?.id}: epistemic.type inválido (${epistemic.type})`);
    }
    if (!(TRUST_LEVELS as readonly string[]).includes(epistemic.trust)) {
      errors.push(`${unit?.id}: epistemic.trust inválido (${epistemic.trust})`);
    }
    const verification = epistemic.verification;
    if (!verification || !(VERIFICATION_STATUSES as readonly string[]).includes(verification.status)) {
      errors.push(`${unit?.id}: epistemic.verification.status inválido`);
    } else if (verification.status === 'verified') {
      if (!verification.verifiedBy?.id) errors.push(`${unit?.id}: verificación sin verifiedBy`);
      if (!verification.verifiedAt) errors.push(`${unit?.id}: verificación sin verifiedAt`);
    }
  }

  if (!Array.isArray(unit?.evidence) || unit.evidence.length === 0) {
    errors.push(`${unit?.id}: se requiere al menos una evidencia`);
  }
  for (const evidence of unit?.evidence ?? []) {
    if (!evidence?.ref) errors.push(`${unit?.id}: evidencia sin ref`);
    if (evidence?.contentHash && !HEX64.test(evidence.contentHash)) {
      errors.push(`${unit?.id}: evidencia con contentHash inválido`);
    }
  }

  const { validFrom, validTo } = unit?.temporality ?? {};
  if (validFrom && validTo && Date.parse(validFrom) >= Date.parse(validTo)) {
    errors.push(`${unit?.id}: validFrom >= validTo`);
  }

  for (const derivation of unit?.derivations ?? []) {
    if (!(DERIVATION_RELATIONS as readonly string[]).includes(derivation.relation)) {
      errors.push(`${unit?.id}: relación inválida (${derivation.relation})`);
    }
    if (derivation.from === unit?.id) errors.push(`${unit?.id}: se deriva de sí misma`);
  }
  return errors;
}

/**
 * Valida el conjunto: unicidad, referencias de derivación y coherencia de
 * supersesión. Es la validación que usa el arnés de escenarios.
 */
export function validateKnowledgeGraph(units: KnowledgeUnit[]): string[] {
  const errors: string[] = [];
  const byId = new Map<string, KnowledgeUnit>();
  const supersededBy = new Map<string, string[]>();

  for (const unit of units) {
    errors.push(...validateKnowledgeUnit(unit));
    if (!unit?.id) continue;
    if (byId.has(unit.id)) errors.push(`id duplicado: ${unit.id}`);
    byId.set(unit.id, unit);
    const supersedes = unit.temporality?.supersedes;
    if (supersedes) {
      supersededBy.set(supersedes, [...(supersededBy.get(supersedes) ?? []), unit.id]);
    }
  }

  for (const unit of units) {
    for (const derivation of unit.derivations ?? []) {
      if (!byId.has(derivation.from)) {
        errors.push(`${unit.id}: deriva de unidad inexistente (${derivation.from})`);
      }
    }
    const supersedes = unit.temporality?.supersedes;
    if (supersedes) {
      const previous = byId.get(supersedes);
      if (!previous) errors.push(`${unit.id}: supersede a unidad inexistente (${supersedes})`);
      else if (previous.scope?.organizationId !== unit.scope?.organizationId) {
        errors.push(`${unit.id}: supersede una unidad de otra organización`);
      }
    }
    const replacements = supersededBy.get(unit.id) ?? [];
    if (replacements.length > 1) errors.push(`${unit.id}: superseded por más de una unidad`);
    if (replacements.length === 1 && !unit.temporality?.validTo) {
      errors.push(`${unit.id}: fue superseded pero no tiene validTo`);
    }
  }
  return errors;
}

/** Vigencia en el mundo en el instante `at`. */
export function isValidAt(unit: KnowledgeUnit, at: string): boolean {
  const t = Date.parse(at);
  const from = unit.temporality?.validFrom ? Date.parse(unit.temporality.validFrom) : -Infinity;
  const to = unit.temporality?.validTo ? Date.parse(unit.temporality.validTo) : Infinity;
  return from <= t && t < to;
}

/**
 * Una unidad está verificada cuando una persona o un procedimiento lo dice.
 * `contentHash` válido no implica esto: es exactamente la distinción que este
 * contrato protege.
 */
export function isVerified(unit: KnowledgeUnit): boolean {
  return unit.epistemic?.verification?.status === 'verified';
}

export function isEpistemicType(value: unknown): value is EpistemicType {
  return typeof value === 'string' && (EPISTEMIC_TYPES as readonly string[]).includes(value);
}
