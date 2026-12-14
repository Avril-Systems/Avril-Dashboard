/**
 * Proceso longitudinal (P7 slice): hechos con vigencia (bitemporalidad básica),
 * obligaciones y cierre. Persistencia JSON local; no es el store de producción.
 *
 * Bitemporalidad: cada hecho guarda tiempo válido (`validFrom`/`validTo`) y
 * tiempo de transacción (`recordedAt`). Los hechos son inmutables: superseder
 * crea otro hecho, no muta el anterior. `factsAsOf(validAt, txAt)` elige, por
 * entidad+atributo, la versión conocida en `txAt` que era válida en `validAt`.
 * Así se conserva lo que el sistema creía en cada momento.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

export type FactConfidence = 'confirmed' | 'researched' | 'hypothesis' | 'unknown';
export type FactAuthority = 'contract' | 'policy' | 'user' | 'agent' | 'inference';

export type Fact = {
  id: string;
  processId: string;
  entity: string;
  attribute: string;
  value: unknown;
  validFrom: string;
  validTo: string | null;
  recordedAt: string;
  source: string;
  authority: FactAuthority;
  confidence: FactConfidence;
  supersedes: string | null;
};

export type Obligation = {
  id: string;
  title: string;
  dueAt: string;
  status: 'open' | 'done' | 'blocked';
  doneAt?: string | null;
};

export type ProcessRecord = {
  id: string;
  organizationId: string;
  objective: string;
  owner: string;
  status: 'active' | 'closed';
  createdAt: string;
  closedAt: string | null;
  obligations: Obligation[];
  facts: Fact[];
};

type ProcessState = { processes: Record<string, ProcessRecord> };

/** Prioridad de autoridad para resolver conflictos de hechos. */
const AUTHORITY_RANK: Record<FactAuthority, number> = {
  contract: 5,
  policy: 4,
  user: 3,
  agent: 2,
  inference: 1,
};

function emptyState(): ProcessState {
  return { processes: {} };
}

export class ProcessStore {
  private readonly path: string | null;
  private state: ProcessState;

  private constructor(path: string | null, state: ProcessState) {
    this.path = path;
    this.state = state;
  }

  static async open(path: string | null): Promise<ProcessStore> {
    if (!path) return new ProcessStore(null, emptyState());
    try {
      const raw = await readFile(path, 'utf8');
      const parsed = JSON.parse(raw) as Partial<ProcessState>;
      return new ProcessStore(path, { processes: parsed.processes ?? {} });
    } catch {
      return new ProcessStore(path, emptyState());
    }
  }

  private async save(): Promise<void> {
    if (!this.path) return;
    await mkdir(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    await writeFile(tmp, JSON.stringify(this.state), 'utf8');
    await rename(tmp, this.path);
  }

  async create(input: {
    id?: string;
    organizationId: string;
    objective: string;
    owner: string;
    createdAt?: string;
  }): Promise<ProcessRecord> {
    const id = input.id ?? `proc_${randomUUID().slice(0, 8)}`;
    const record: ProcessRecord = {
      id,
      organizationId: input.organizationId,
      objective: input.objective,
      owner: input.owner,
      status: 'active',
      createdAt: input.createdAt ?? new Date().toISOString(),
      closedAt: null,
      obligations: [],
      facts: [],
    };
    this.state.processes[id] = record;
    await this.save();
    return record;
  }

  get(id: string): ProcessRecord | null {
    return this.state.processes[id] ?? null;
  }

  async addObligation(processId: string, input: { title: string; dueAt: string; id?: string }): Promise<Obligation> {
    const process = this.state.processes[processId];
    if (!process) throw new Error(`Proceso inexistente: ${processId}`);
    const obligation: Obligation = {
      id: input.id ?? `obl_${randomUUID().slice(0, 8)}`,
      title: input.title,
      dueAt: input.dueAt,
      status: 'open',
    };
    process.obligations.push(obligation);
    await this.save();
    return obligation;
  }

  async completeObligation(processId: string, obligationId: string, doneAt: string): Promise<void> {
    const process = this.state.processes[processId];
    const obligation = process?.obligations.find((item) => item.id === obligationId);
    if (!obligation) throw new Error(`Obligación inexistente: ${obligationId}`);
    obligation.status = 'done';
    obligation.doneAt = doneAt;
    await this.save();
  }

  /**
   * Registra un hecho. Cierra el hecho vigente de la misma entidad+atributo
   * (validTo = validFrom del nuevo) y enlaza `supersedes`.
   */
  async recordFact(
    processId: string,
    input: {
      entity: string;
      attribute: string;
      value: unknown;
      validFrom: string;
      recordedAt?: string;
      source: string;
      authority: FactAuthority;
      confidence: FactConfidence;
    },
  ): Promise<Fact> {
    const process = this.state.processes[processId];
    if (!process) throw new Error(`Proceso inexistente: ${processId}`);
    const recordedAt = input.recordedAt ?? new Date().toISOString();
    const previous = [...process.facts]
      .reverse()
      .find((fact) => fact.entity === input.entity && fact.attribute === input.attribute);
    const fact: Fact = {
      id: `fact_${randomUUID().slice(0, 8)}`,
      processId,
      entity: input.entity,
      attribute: input.attribute,
      value: input.value,
      validFrom: input.validFrom,
      validTo: null,
      recordedAt,
      source: input.source,
      authority: input.authority,
      confidence: input.confidence,
      supersedes: previous?.id ?? null,
    };
    process.facts.push(fact);
    await this.save();
    return fact;
  }

  /**
   * Hechos válidos en `validAt`. Si se pasan `recordedAt`/`txAt`, aplica el eje
   * de transacción: solo lo que el sistema ya conocía en ese instante.
   */
  factsAsOf(processId: string, validAt: string, txAt?: string): Fact[] {
    const process = this.state.processes[processId];
    if (!process) return [];
    const valid = Date.parse(validAt);
    const tx = txAt ? Date.parse(txAt) : Infinity;
    const latestByKey = new Map<string, { fact: Fact; recordedAt: number; index: number }>();
    process.facts.forEach((fact, index) => {
      const from = Date.parse(fact.validFrom);
      const to = fact.validTo ? Date.parse(fact.validTo) : Infinity;
      const recordedAt = Date.parse(fact.recordedAt);
      if (recordedAt > tx || from > valid || valid >= to) return;
      const key = `${fact.entity}\u0000${fact.attribute}`;
      const current = latestByKey.get(key);
      // Resolución: autoridad primero, luego registro más reciente.
      const authority = AUTHORITY_RANK[fact.authority] ?? 0;
      const currentAuthority = current ? AUTHORITY_RANK[current.fact.authority] ?? 0 : -1;
      if (
        !current ||
        authority > currentAuthority ||
        (authority === currentAuthority &&
          (recordedAt > current.recordedAt || (recordedAt === current.recordedAt && index > current.index)))
      ) {
        latestByKey.set(key, { fact, recordedAt, index });
      }
    });
    return [...latestByKey.values()].map((entry) => entry.fact);
  }

  /** Obligaciones vencidas y hechos cuyo intervalo cerró (para el tick). */
  tick(processId: string, nowMs: number): { overdue: Obligation[]; closedFacts: Fact[] } {
    const process = this.state.processes[processId];
    if (!process) return { overdue: [], closedFacts: [] };
    return {
      overdue: process.obligations.filter(
        (obligation) => obligation.status === 'open' && Date.parse(obligation.dueAt) <= nowMs,
      ),
      closedFacts: process.facts.filter((fact) => fact.validTo !== null && Date.parse(fact.validTo) <= nowMs),
    };
  }

  async close(processId: string, nowIso: string): Promise<ProcessRecord> {
    const process = this.state.processes[processId];
    if (!process) throw new Error(`Proceso inexistente: ${processId}`);
    process.status = 'closed';
    process.closedAt = nowIso;
    await this.save();
    return process;
  }
}
