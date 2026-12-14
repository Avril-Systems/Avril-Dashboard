/**
 * Grafo de proceso (P7 slice): proyección consultable de procesos, entidades,
 * hechos y obligaciones. No es una base de datos nueva: se reconstruye desde
 * ProcessStore y se puede descartar.
 */
import type { KnowledgeUnit } from '../../harness-contracts/src/index.ts';
import type { ProcessRecord } from './process.ts';

export type GraphNodeType = 'process' | 'entity' | 'fact' | 'obligation' | 'knowledge' | 'agent' | 'turn' | 'tool_call';
export type GraphEdgeType =
  | 'has_entity'
  | 'has_fact'
  | 'supersedes'
  | 'obliges'
  | 'derived_from'
  | 'cites'
  | 'can_delegate_to'
  | 'called'
  | 'produced';

export type GraphNode = { id: string; type: GraphNodeType; label: string; processId?: string };
export type GraphEdge = { from: string; to: string; type: GraphEdgeType; at?: string };

export class ProcessGraph {
  private nodes = new Map<string, GraphNode>();
  private edges: GraphEdge[] = [];

  addNode(node: GraphNode): void {
    this.nodes.set(node.id, node);
  }

  addEdge(edge: GraphEdge): void {
    if (!this.nodes.has(edge.from) || !this.nodes.has(edge.to)) throw new Error('arista con nodo inexistente');
    this.edges.push(edge);
  }

  node(id: string): GraphNode | null {
    return this.nodes.get(id) ?? null;
  }

  edgeList(): GraphEdge[] {
    return [...this.edges];
  }

  nodeList(): GraphNode[] {
    return [...this.nodes.values()];
  }

  /** Proyecta un proceso completo desde ProcessStore. */
  project(process: ProcessRecord): void {
    const processNode = `process:${process.id}`;
    this.addNode({ id: processNode, type: 'process', label: process.objective, processId: process.id });
    for (const fact of process.facts) {
      const entityId = `entity:${process.id}:${fact.entity}`;
      this.addNode({ id: entityId, type: 'entity', label: fact.entity, processId: process.id });
      this.addEdge({ from: processNode, to: entityId, type: 'has_entity' });
      const factId = `fact:${fact.id}`;
      this.addNode({ id: factId, type: 'fact', label: `${fact.attribute}`, processId: process.id });
      this.addEdge({ from: entityId, to: factId, type: 'has_fact', at: fact.recordedAt });
      if (fact.supersedes) {
        const previousId = `fact:${fact.supersedes}`;
        if (this.nodes.has(previousId)) {
          this.addEdge({ from: factId, to: previousId, type: 'supersedes', at: fact.recordedAt });
        }
      }
    }
    for (const obligation of process.obligations) {
      const obligationId = `obligation:${obligation.id}`;
      this.addNode({ id: obligationId, type: 'obligation', label: obligation.title, processId: process.id });
      this.addEdge({ from: processNode, to: obligationId, type: 'obliges', at: obligation.dueAt });
    }
  }

  /** Proyecta unidades de provenance y sus derivaciones. */
  projectKnowledge(units: KnowledgeUnit[]): void {
    const ids = new Set(units.map((unit) => unit.id));
    for (const unit of units) {
      const nodeId = `knowledge:${unit.id}`;
      this.addNode({ id: nodeId, type: 'knowledge', label: unit.label, processId: unit.scope.processId ?? undefined });
    }
    for (const unit of units) {
      const nodeId = `knowledge:${unit.id}`;
      for (const derivation of unit.derivations) {
        if (!ids.has(derivation.from)) continue;
        const target = `knowledge:${derivation.from}`;
        if (derivation.relation === 'derived_from' || derivation.relation === 'summarizes') {
          this.addEdge({ from: nodeId, to: target, type: 'derived_from', at: unit.temporality.recordedAt });
        } else if (derivation.relation === 'cites') {
          this.addEdge({ from: nodeId, to: target, type: 'cites', at: unit.temporality.recordedAt });
        }
      }
    }
  }

  /** Proyecta topología de agentes y delegación permitida. */
  projectTopology(agents: Array<{ agentKey: string; canDelegateTo?: string[] }>): void {
    for (const agent of agents) {
      this.addNode({ id: `agent:${agent.agentKey}`, type: 'agent', label: agent.agentKey });
    }
    for (const agent of agents) {
      for (const target of agent.canDelegateTo ?? []) {
        if (!this.nodes.has(`agent:${target}`)) continue;
        this.addEdge({ from: `agent:${agent.agentKey}`, to: `agent:${target}`, type: 'can_delegate_to' });
      }
    }
  }

  /** Proyecta un turno y sus tool calls desde eventos de traza. */
  projectTrace(turnId: string, events: Array<{ type: string; payload?: Record<string, unknown> }>): void {
    const turnNode = `turn:${turnId}`;
    this.addNode({ id: turnNode, type: 'turn', label: turnId });
    for (const event of events) {
      if (event.type !== 'tool.completed' && event.type !== 'tool.requested') continue;
      const payload = event.payload ?? {};
      const callId = String(payload.callId ?? '');
      const tool = String(payload.tool ?? '');
      if (!callId) continue;
      const callNode = `tool_call:${callId}`;
      this.addNode({ id: callNode, type: 'tool_call', label: tool || callId });
      this.addEdge({ from: turnNode, to: callNode, type: 'called' });
      if (event.type === 'tool.completed') {
        this.addEdge({ from: callNode, to: turnNode, type: 'produced' });
      }
    }
  }

  /** Vecindad acotada por profundidad y tipos de arista. */
  neighbors(id: string, depth = 1, types?: GraphEdgeType[]): { nodes: GraphNode[]; edges: GraphEdge[] } {
    const seenNodes = new Set<string>([id]);
    const seenEdges: GraphEdge[] = [];
    let frontier = [id];
    for (let level = 0; level < depth; level += 1) {
      const next: string[] = [];
      for (const edge of this.edges) {
        if (types && !types.includes(edge.type)) continue;
        if (!frontier.includes(edge.from) && !frontier.includes(edge.to)) continue;
        if (!seenEdges.includes(edge)) seenEdges.push(edge);
        for (const nodeId of [edge.from, edge.to]) {
          if (!seenNodes.has(nodeId)) {
            seenNodes.add(nodeId);
            next.push(nodeId);
          }
        }
      }
      frontier = next;
      if (frontier.length === 0) break;
    }
    return {
      nodes: [...seenNodes].map((nodeId) => this.nodes.get(nodeId)).filter((node): node is GraphNode => Boolean(node)),
      edges: seenEdges,
    };
  }
}
