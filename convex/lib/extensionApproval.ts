/**
 * Aprobaciones de escrituras de Extensions (G3).
 *
 * Una propuesta (`agentToolProposals`) es un permiso de un solo uso, atado a
 * chat/sesión/organización/agente, a la operación y a sus argumentos exactos.
 * Este módulo es puro: lo usa la mutación de encolado y las pruebas.
 */

export type ExtensionApprovalProposal = {
  status: string;
  organizationId: string;
  sessionId: string;
  agentKey: string;
  tool: string;
  args: unknown;
  expiresAt: number;
  approvalActivityId?: string | null;
};

export type ExtensionApprovalContext = {
  organizationId: string;
  sessionId: string;
  agentKey: string;
  extensionKey: string;
  toolId: string;
  args: unknown;
  now: number;
};

export type ExtensionApprovalDecision =
  | { ok: true }
  | {
      ok: false;
      code:
        | 'approval_not_executing'
        | 'approval_scope_mismatch'
        | 'approval_tool_mismatch'
        | 'approval_expired'
        | 'approval_used'
        | 'approval_args_mismatch';
      message: string;
    };

/** Nombre de la tool del agente que crea la propuesta de escritura. */
export const EXTENSION_WRITE_PROPOSAL_TOOL = 'propose_extension_action';

/**
 * JSON canónico: claves ordenadas y `undefined` fuera. Dos argumentos
 * semánticamente iguales deben comparar igual aunque el modelo cambie el orden.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalJson(entry)).join(',')}]`;
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
  }
  if (typeof value === 'number' && !Number.isFinite(value)) return 'null';
  return JSON.stringify(value) ?? 'null';
}

export function approvalArgsOf(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/**
 * Valida que la propuesta cubra exactamente esta operación. No consume la
 * propuesta: el caller debe marcarla (`approvalActivityId`) en la misma mutación.
 */
export function validateExtensionApproval(input: {
  proposal: ExtensionApprovalProposal | null;
  context: ExtensionApprovalContext;
}): ExtensionApprovalDecision {
  const { proposal, context } = input;
  if (!proposal) {
    return { ok: false, code: 'approval_not_executing', message: 'La aprobación no existe.' };
  }
  if (proposal.status !== 'executing') {
    return {
      ok: false,
      code: 'approval_not_executing',
      message: `La aprobación no está habilitada para ejecución (estado: ${proposal.status}).`,
    };
  }
  if (
    proposal.organizationId !== context.organizationId ||
    proposal.sessionId !== context.sessionId ||
    proposal.agentKey !== context.agentKey
  ) {
    return {
      ok: false,
      code: 'approval_scope_mismatch',
      message: 'La aprobación pertenece a otra organización, sesión o agente.',
    };
  }
  if (proposal.tool !== EXTENSION_WRITE_PROPOSAL_TOOL) {
    return {
      ok: false,
      code: 'approval_tool_mismatch',
      message: 'La aprobación no corresponde a una escritura de Extensions.',
    };
  }
  if (!Number.isFinite(proposal.expiresAt) || proposal.expiresAt <= context.now) {
    return { ok: false, code: 'approval_expired', message: 'La aprobación expiró.' };
  }
  if (proposal.approvalActivityId) {
    return {
      ok: false,
      code: 'approval_used',
      message: 'La aprobación ya fue consumida por otra ejecución.',
    };
  }

  const approved = approvalArgsOf(proposal.args);
  if (approved.extensionKey !== context.extensionKey || approved.toolId !== context.toolId) {
    return {
      ok: false,
      code: 'approval_args_mismatch',
      message: 'La aprobación es para otra capacidad o herramienta.',
    };
  }
  if (canonicalJson(approved.args ?? {}) !== canonicalJson(context.args ?? {})) {
    return {
      ok: false,
      code: 'approval_args_mismatch',
      message: 'Los argumentos difieren de los aprobados.',
    };
  }
  return { ok: true };
}
