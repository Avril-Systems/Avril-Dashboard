/**
 * AuditPort — auditoría verificable de acciones, metadata-only.
 *
 * `append` recibe solo metadatos y hashes. `anchor` recibe únicamente el hash
 * raíz; en P1 devuelve `anchored: false` (sin red, sin llaves, sin costo).
 */
import type { AnchorProvider, AnchorReceipt, AuditChain, AuditRecord } from '../../../harness-contracts/src/audit.ts';

export interface AuditPort {
  append(record: Omit<AuditRecord, 'hash' | 'prevHash'>): Promise<AuditRecord>;
  chain(turnId: string): Promise<AuditChain | null>;
  anchor(turnId: string, provider?: AnchorProvider): Promise<AnchorReceipt>;
}
