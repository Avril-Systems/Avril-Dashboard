/**
 * Auditoría verificable de acciones — metadata-only.
 *
 * Tercer flujo, deliberadamente separado de la telemetría (que tiene payloads)
 * y del provenance (que describe conocimiento). Aquí solo hay: quién actuó,
 * sobre qué, con qué hashes de entrada/salida y una cadena que hace detectable
 * la manipulación. Nunca contenido.
 *
 * El anclaje externo es opcional y recibe únicamente el hash raíz. Celo queda
 * como proveedor declarado, no implementado en P1.
 */
export const AUDIT_VERSION = '1.0.0' as const;

export const ANCHOR_PROVIDERS = ['none', 'celo'] as const;
export type AnchorProvider = (typeof ANCHOR_PROVIDERS)[number];

export type AuditRecord = {
  version: typeof AUDIT_VERSION;
  seq: number;
  at: string;
  turnId: string;
  action: string;
  actor: string;
  target: string | null;
  argsHash: string | null;
  resultHash: string | null;
  payloadHash: string;
  prevHash: string;
  hash: string;
};

export type AuditChain = {
  version: typeof AUDIT_VERSION;
  turnId: string;
  rootHash: string;
  recordCount: number;
  records: AuditRecord[];
};

export type AnchorReceipt = {
  provider: AnchorProvider;
  /** false en P1: no hay red, ni llaves, ni costo. */
  anchored: boolean;
  rootHash: string;
  at: string | null;
  note: string;
};

/** Claves que nunca pueden aparecer en un registro de auditoría. */
export const AUDIT_FORBIDDEN_KEYS = ['content', 'text', 'preview', 'body', 'message', 'args'] as const;
