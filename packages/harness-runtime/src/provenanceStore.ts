/**
 * Provenance persistente (P6 slice): implementa ProvenancePort sobre JSON.
 * Guarda unidades y aristas de derivación; el contenido nunca se almacena,
 * solo su hash (el contenido vive en su sistema de origen).
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { KnowledgeUnit } from '../../harness-contracts/src/index.ts';
import type { ProvenancePort } from '../../harness-core/src/ports/index.ts';

type State = { units: KnowledgeUnit[] };

export class JsonProvenanceStore implements ProvenancePort {
  private readonly path: string | null;
  private state: State;

  private constructor(path: string | null, state: State) {
    this.path = path;
    this.state = state;
  }

  static async open(path: string | null): Promise<JsonProvenanceStore> {
    if (!path) return new JsonProvenanceStore(null, { units: [] });
    try {
      const raw = await readFile(path, 'utf8');
      const parsed = JSON.parse(raw) as Partial<State>;
      return new JsonProvenanceStore(path, { units: parsed.units ?? [] });
    } catch {
      return new JsonProvenanceStore(path, { units: [] });
    }
  }

  private async save(): Promise<void> {
    if (!this.path) return;
    await mkdir(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    await writeFile(tmp, JSON.stringify(this.state), 'utf8');
    await rename(tmp, this.path);
  }

  async record(unit: KnowledgeUnit): Promise<void> {
    const index = this.state.units.findIndex((item) => item.id === unit.id);
    if (index >= 0) this.state.units[index] = unit;
    else this.state.units.push(unit);
    await this.save();
  }

  async link(fromId: string, toId: string, relation: KnowledgeUnit['derivations'][number]['relation']): Promise<void> {
    const target = this.state.units.find((unit) => unit.id === toId);
    if (!target) throw new Error(`provenance: unidad inexistente ${toId}`);
    if (!target.derivations.some((item) => item.from === fromId && item.relation === relation)) {
      target.derivations.push({ from: fromId, relation });
      await this.save();
    }
  }

  async get(id: string): Promise<KnowledgeUnit | null> {
    return this.state.units.find((unit) => unit.id === id) ?? null;
  }

  async neighborhood(id: string, depth: number): Promise<KnowledgeUnit[]> {
    const byId = new Map(this.state.units.map((unit) => [unit.id, unit]));
    const seen = new Set<string>();
    const visit = (currentId: string, remaining: number): void => {
      if (remaining < 0 || seen.has(currentId)) return;
      const unit = byId.get(currentId);
      if (!unit) return;
      seen.add(currentId);
      for (const derivation of unit.derivations) visit(derivation.from, remaining - 1);
    };
    visit(id, depth);
    return [...seen].map((unitId) => byId.get(unitId)).filter(Boolean) as KnowledgeUnit[];
  }

  all(): KnowledgeUnit[] {
    return [...this.state.units];
  }
}
