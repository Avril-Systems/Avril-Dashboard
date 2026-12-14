/**
 * Puertos de provenance, auditoría y telemetría persistidos en Convex.
 *
 * Reutiliza la tabla existente `orchestrationEvents` (por sesión) en lugar de
 * crear un sistema paralelo. Cada flujo usa su propio tipo de evento:
 * `harness.audit`, `harness.provenance`, `harness.telemetry`.
 */
import { appendOrchestrationEvent, listOrchestrationEvents } from '../convexServer.ts';
import type { AuditPort, ProvenancePort, TelemetryPort, Span } from '../../../packages/harness-core/src/ports/index.ts';
import type { AnchorReceipt, AuditChain, AuditRecord } from '../../../packages/harness-contracts/src/index.ts';
import type { KnowledgeUnit } from '../../../packages/harness-contracts/src/index.ts';
import type { AnchorProvider } from '../../../packages/harness-contracts/src/index.ts';
import { sha256 } from '../../../packages/harness-runtime/src/hash.ts';

const GENESIS = '0'.repeat(64);

type EventRow = { type?: string; payload?: any; createdAt?: string };

export type ConvexPortDeps = {
  listEvents?: (args: { sessionId: string; limit?: number }) => Promise<EventRow[]>;
  appendEvent?: (args: { sessionId: string; type: string; payload?: unknown }) => Promise<unknown>;
};

function depsOf(deps?: ConvexPortDeps): {
  listEvents: (args: { sessionId: string; limit?: number }) => Promise<EventRow[]>;
  appendEvent: (args: { sessionId: string; type: string; payload?: unknown }) => Promise<unknown>;
} {
  return {
    listEvents: (deps?.listEvents ?? listOrchestrationEvents) as (args: {
      sessionId: string;
      limit?: number;
    }) => Promise<EventRow[]>,
    appendEvent: (deps?.appendEvent ?? appendOrchestrationEvent) as (args: {
      sessionId: string;
      type: string;
      payload?: unknown;
    }) => Promise<unknown>,
  };
}

/** Auditoría metadata-only, encadenada por turno y persistida como eventos. */
export function createConvexAuditPort(sessionId: string, deps?: ConvexPortDeps): AuditPort {
  const { listEvents, appendEvent } = depsOf(deps);
  let cache: AuditRecord[] | null = null;

  async function load(): Promise<AuditRecord[]> {
    if (cache) return cache;
    const rows = await listEvents({ sessionId, limit: 500 });
    cache = rows
      .filter((row) => row.type === 'harness.audit' && row.payload && typeof row.payload === 'object')
      .map((row) => row.payload as AuditRecord);
    return cache ?? [];
  }

  return {
    async append(record: Omit<AuditRecord, 'hash' | 'prevHash'>): Promise<AuditRecord> {
      const records = await load();
      const prev = [...records].reverse().find((item) => item.turnId === record.turnId);
      const prevHash = prev?.hash ?? GENESIS;
      const complete: AuditRecord = { ...record, prevHash, hash: sha256({ ...record, prevHash }) };
      await appendEvent({ sessionId, type: 'harness.audit', payload: complete });
      records.push(complete);
      return complete;
    },
    async chain(turnId: string): Promise<AuditChain | null> {
      const records = (await load()).filter((item) => item.turnId === turnId);
      if (records.length === 0) return null;
      return {
        version: '1.0.0',
        turnId,
        rootHash: records[records.length - 1].hash,
        recordCount: records.length,
        records,
      };
    },
    async anchor(turnId: string, provider: AnchorProvider = 'none'): Promise<AnchorReceipt> {
      const chain = await this.chain(turnId);
      return {
        provider,
        anchored: false,
        rootHash: chain?.rootHash ?? GENESIS,
        at: null,
        note: 'Anclaje externo deshabilitado; solo se conserva el rootHash.',
      };
    },
  };
}

/** Provenance como grafo de unidades persistido en eventos de la sesión. */
export function createConvexProvenancePort(sessionId: string, deps?: ConvexPortDeps): ProvenancePort {
  const { listEvents, appendEvent } = depsOf(deps);
  let units: Map<string, KnowledgeUnit> | null = null;
  let pendingLinks: Array<{ fromId: string; toId: string; relation: KnowledgeUnit['derivations'][number]['relation'] }> = [];

  async function load(): Promise<Map<string, KnowledgeUnit>> {
    if (units) return units;
    const rows = await listEvents({ sessionId, limit: 500 });
    const map = new Map<string, KnowledgeUnit>();
    const links: typeof pendingLinks = [];
    for (const row of rows) {
      if (row.type === 'harness.provenance' && row.payload && typeof row.payload === 'object') {
        const unit = row.payload as KnowledgeUnit;
        if (unit?.id) map.set(unit.id, unit);
      } else if (row.type === 'harness.provenance.link' && row.payload) {
        const link = row.payload as { fromId?: string; toId?: string; relation?: KnowledgeUnit['derivations'][number]['relation'] };
        if (link.fromId && link.toId && link.relation) {
          links.push({ fromId: link.fromId, toId: link.toId, relation: link.relation });
        }
      }
    }
    for (const link of links) {
      const from = map.get(link.fromId);
      if (from) {
        const exists = from.derivations.some((d) => d.from === link.toId && d.relation === link.relation);
        if (!exists) from.derivations.push({ from: link.toId, relation: link.relation });
      }
    }
    units = map;
    pendingLinks = links;
    return map;
  }

  return {
    async record(unit: KnowledgeUnit): Promise<void> {
      await load();
      units?.set(unit.id, unit);
      await appendEvent({ sessionId, type: 'harness.provenance', payload: unit });
    },
    async link(fromId, toId, relation): Promise<void> {
      const map = await load();
      const from = map.get(fromId);
      if (!from) return;
      const exists = from.derivations.some((d) => d.from === toId && d.relation === relation);
      if (!exists) from.derivations.push({ from: toId, relation });
      pendingLinks.push({ fromId, toId, relation });
      await appendEvent({ sessionId, type: 'harness.provenance.link', payload: { fromId, toId, relation } });
    },
    async get(id: string): Promise<KnowledgeUnit | null> {
      return (await load()).get(id) ?? null;
    },
    async neighborhood(id: string, depth: number): Promise<KnowledgeUnit[]> {
      const map = await load();
      const result = new Map<string, KnowledgeUnit>();
      let frontier = [id];
      for (let level = 0; level <= Math.max(0, depth) && frontier.length > 0; level += 1) {
        const next: string[] = [];
        for (const current of frontier) {
          const unit = map.get(current);
          if (!unit || result.has(current)) continue;
          result.set(current, unit);
          for (const derivation of unit.derivations) {
            if (!result.has(derivation.from)) next.push(derivation.from);
          }
        }
        frontier = next;
      }
      return [...result.values()];
    },
  };
}

export type FlushableTelemetry = TelemetryPort & { flush(): Promise<void> };

/** Telemetría operacional: spans/métricas en eventos; flush al cerrar el turno. */
export function createConvexTelemetryPort(sessionId: string, deps?: ConvexPortDeps): FlushableTelemetry {
  const { appendEvent } = depsOf(deps);
  const pending: Array<Promise<unknown>> = [];

  function write(payload: Record<string, unknown>): void {
    pending.push(
      appendEvent({ sessionId, type: 'harness.telemetry', payload }).catch(() => undefined),
    );
  }

  return {
    span(name: string, attributes: Record<string, unknown> = {}): Span {
      const startedAt = Date.now();
      const attrs = { ...attributes };
      write({ kind: 'span.start', name, at: new Date(startedAt).toISOString(), attributes: attrs });
      return {
        setAttribute: (key, value) => {
          attrs[key] = value;
        },
        end: () => {
          write({
            kind: 'span.end',
            name,
            at: new Date().toISOString(),
            durationMs: Date.now() - startedAt,
            attributes: attrs,
          });
        },
      };
    },
    record(metric: string, value: number, attributes: Record<string, unknown> = {}): void {
      write({ kind: 'metric', metric, value, at: new Date().toISOString(), attributes });
    },
    async flush(): Promise<void> {
      await Promise.allSettled(pending);
      pending.length = 0;
    },
  };
}
