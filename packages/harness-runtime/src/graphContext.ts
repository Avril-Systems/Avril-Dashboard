/**
 * Fuente de recuperación desde los grafos (H2): dominio, conocimiento,
 * topología e interacción. Respeta organización/proceso, vigencia y presupuesto
 * (el presupuesto lo aplica el proveedor de selección).
 */
import type { Scope } from '../../harness-contracts/src/index.ts';
import type { KnowledgeUnit } from '../../harness-contracts/src/index.ts';
import type { ProcessGraph } from './graph.ts';
import type { ProcessStore } from './process.ts';

export type GraphContextCandidate = { id: string; text: string; kind: string; timestamp?: string };

export type GraphContextSource = {
  candidates(input: { scope: Scope; query: string; now?: string; limit?: number }): Promise<GraphContextCandidate[]>;
};

export function createGraphContextSource(options: {
  processes: ProcessStore;
  graph: ProcessGraph;
  units?: KnowledgeUnit[];
  agents?: Array<{ agentKey: string; canDelegateTo?: string[] }>;
}): GraphContextSource {
  return {
    async candidates({ scope, query, now, limit = 12 }) {
      if (!scope.processId) return [];
      const process = options.processes.get(scope.processId);
      if (!process || process.organizationId !== scope.organizationId) return [];
      const at = now ?? new Date().toISOString();
      const candidates: GraphContextCandidate[] = [];

      // Dominio: hechos vigentes resueltos por autoridad.
      for (const fact of options.processes.factsAsOf(process.id, at)) {
        const value = typeof fact.value === 'string' ? fact.value : JSON.stringify(fact.value);
        candidates.push({
          id: `graph:fact:${fact.id}`,
          text: `${fact.entity}.${fact.attribute} = ${value} (autoridad: ${fact.authority})`,
          kind: 'fact',
          timestamp: fact.recordedAt,
        });
      }

      // Conocimiento: unidades del proceso.
      for (const unit of options.units ?? []) {
        if (unit.scope.processId !== process.id || unit.scope.organizationId !== scope.organizationId) continue;
        candidates.push({
          id: `graph:ku:${unit.id}`,
          text: `${unit.kind}: ${unit.label}`,
          kind: 'knowledge',
          timestamp: unit.temporality.recordedAt,
        });
      }

      // Topología: relaciones de delegación del agente del scope.
      for (const agent of options.agents ?? []) {
        for (const target of agent.canDelegateTo ?? []) {
          candidates.push({
            id: `graph:topology:${agent.agentKey}:${target}`,
            text: `el agente ${agent.agentKey} puede delegar en ${target}`,
            kind: 'topology',
          });
        }
      }

      // Interacción: nodos de tool calls del proceso en el grafo.
      for (const node of options.graph.nodeList()) {
        if (node.type !== 'tool_call') continue;
        candidates.push({ id: `graph:interaction:${node.id}`, text: `tool ${node.label}`, kind: 'interaction' });
      }

      const terms = query.toLowerCase().split(/\W+/).filter((term) => term.length > 3);
      const ranked = candidates
        .map((candidate) => ({
          candidate,
          score: terms.filter((term) => candidate.text.toLowerCase().includes(term)).length,
        }))
        .sort((a, b) => b.score - a.score || a.candidate.id.localeCompare(b.candidate.id))
        .map((item) => item.candidate);
      return ranked.slice(0, limit);
    },
  };
}
