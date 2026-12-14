/**
 * Auditoría persistente (H2): cadena metadata-only en JSON.
 * Implementa AuditPort; el anclaje sigue deshabilitado (solo rootHash).
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { AnchorProvider, AnchorReceipt, AuditChain, AuditRecord } from '../../harness-contracts/src/index.ts';
import { AUDIT_VERSION } from '../../harness-contracts/src/index.ts';
import type { AuditPort } from '../../harness-core/src/ports/index.ts';
import { sha256 } from './hash.ts';

const GENESIS = '0'.repeat(64);

type State = { records: AuditRecord[] };

export class JsonAuditStore implements AuditPort {
  private readonly path: string | null;
  private state: State;

  private constructor(path: string | null, state: State) {
    this.path = path;
    this.state = state;
  }

  static async open(path: string | null): Promise<JsonAuditStore> {
    if (!path) return new JsonAuditStore(null, { records: [] });
    try {
      const raw = await readFile(path, 'utf8');
      const parsed = JSON.parse(raw) as Partial<State>;
      return new JsonAuditStore(path, { records: parsed.records ?? [] });
    } catch {
      return new JsonAuditStore(path, { records: [] });
    }
  }

  private async save(): Promise<void> {
    if (!this.path) return;
    await mkdir(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    await writeFile(tmp, JSON.stringify(this.state), 'utf8');
    await rename(tmp, this.path);
  }

  async append(record: Omit<AuditRecord, 'hash' | 'prevHash'>): Promise<AuditRecord> {
    const prevHash = this.state.records.at(-1)?.hash ?? GENESIS;
    const hash = sha256({ ...record, prevHash });
    const complete: AuditRecord = { ...record, prevHash, hash };
    this.state.records.push(complete);
    await this.save();
    return complete;
  }

  async chain(turnId: string): Promise<AuditChain | null> {
    const records = this.state.records.filter((record) => record.turnId === turnId);
    if (records.length === 0) return null;
    return { version: AUDIT_VERSION, turnId, rootHash: records.at(-1)?.hash ?? GENESIS, recordCount: records.length, records };
  }

  async anchor(turnId: string, provider: AnchorProvider = 'none'): Promise<AnchorReceipt> {
    const chain = await this.chain(turnId);
    return {
      provider,
      anchored: false,
      rootHash: chain?.rootHash ?? GENESIS,
      at: null,
      note: 'Anclaje deshabilitado; solo se usaría el rootHash.',
    };
  }
}
