/**
 * Artefactos de resultados grandes (P6 slice): el contenido completo sale del
 * contexto y se referencia por id+hash; el modelo ve un preview acotado.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { sha256 } from './hash.ts';

type ArtifactState = { items: Record<string, { hash: string; content: string; createdAt: string; bytes: number }> };

export type ArtifactRef = { id: string; hash: string; bytes: number };

export class JsonArtifactStore {
  private readonly path: string | null;
  private state: ArtifactState;

  private constructor(path: string | null, state: ArtifactState) {
    this.path = path;
    this.state = state;
  }

  static async open(path: string | null): Promise<JsonArtifactStore> {
    if (!path) return new JsonArtifactStore(null, { items: {} });
    try {
      const raw = await readFile(path, 'utf8');
      const parsed = JSON.parse(raw) as Partial<ArtifactState>;
      return new JsonArtifactStore(path, { items: parsed.items ?? {} });
    } catch {
      return new JsonArtifactStore(path, { items: {} });
    }
  }

  private async save(): Promise<void> {
    if (!this.path) return;
    await mkdir(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    await writeFile(tmp, JSON.stringify(this.state), 'utf8');
    await rename(tmp, this.path);
  }

  async put(content: string, now = new Date().toISOString()): Promise<ArtifactRef> {
    const hash = sha256(content);
    const id = `art_${hash.slice(0, 16)}`;
    if (!this.state.items[id]) {
      this.state.items[id] = { hash, content, createdAt: now, bytes: Buffer.byteLength(content) };
      await this.save();
    }
    return { id, hash, bytes: this.state.items[id].bytes };
  }

  async get(id: string): Promise<string | null> {
    return this.state.items[id]?.content ?? null;
  }

  async getRef(id: string): Promise<ArtifactRef | null> {
    const item = this.state.items[id];
    return item ? { id, hash: item.hash, bytes: item.bytes } : null;
  }
}
