import test from 'node:test';
import assert from 'node:assert/strict';

import { ProcessStore } from '../src/process.ts';
import { ProcessGraph } from '../src/graph.ts';

test('P7: grafo proyecta proceso, entidades, hechos y supersesión', async () => {
  const store = await ProcessStore.open(null);
  await store.create({ id: 'p1', organizationId: 'org', objective: 'renovar contrato', owner: 'user:1', createdAt: '2026-01-01T00:00:00.000Z' });
  await store.addObligation('p1', { id: 'o1', title: 'firmar', dueAt: '2026-02-01T00:00:00.000Z' });
  await store.recordFact('p1', { entity: 'plan', attribute: 'price', value: 29, validFrom: '2026-01-01T00:00:00.000Z', recordedAt: '2026-01-01T00:00:00.000Z', source: 'm1', authority: 'user', confidence: 'confirmed' });
  await store.recordFact('p1', { entity: 'plan', attribute: 'price', value: 35, validFrom: '2026-02-01T00:00:00.000Z', recordedAt: '2026-02-01T00:00:00.000Z', source: 'm2', authority: 'contract', confidence: 'confirmed' });

  const graph = new ProcessGraph();
  graph.project(store.get('p1'));

  const nodes = graph.nodeList();
  assert.ok(nodes.some((node) => node.type === 'process'));
  assert.ok(nodes.some((node) => node.type === 'entity' && node.label === 'plan'));
  assert.equal(nodes.filter((node) => node.type === 'fact').length, 2);
  assert.ok(nodes.some((node) => node.type === 'obligation'));
  assert.ok(graph.edgeList().some((edge) => edge.type === 'supersedes'));

  const neighborhood = graph.neighbors('process:p1', 2);
  assert.ok(neighborhood.nodes.some((node) => node.type === 'entity'));
  assert.ok(neighborhood.edges.some((edge) => edge.type === 'has_entity'));
});


test('P7: grafo de conocimiento y topología de agentes', () => {
  const graph = new ProcessGraph();
  const unit = (id, derivations = []) => ({
    id,
    contractsVersion: '1.0.0',
    kind: 'fact',
    label: id,
    contentHash: 'a'.repeat(64),
    epistemic: { type: 'evidence', trust: 'confirmed', verification: { status: 'unverified', method: 'none', verifiedBy: null, verifiedAt: null } },
    origin: { type: 'tool', ref: `t:${id}` },
    authorship: { actorId: 'a' },
    temporality: { recordedAt: '2026-01-01T00:00:00.000Z' },
    evidence: [{ kind: 'tool_call', ref: `c:${id}` }],
    derivations,
    scope: { organizationId: 'org' },
  });
  graph.projectKnowledge([unit('ku_1'), unit('ku_2', [{ from: 'ku_1', relation: 'derived_from' }])]);
  graph.projectTopology([{ agentKey: 'orchestrator', canDelegateTo: ['prospecting'] }, { agentKey: 'prospecting' }]);
  assert.equal(graph.node('knowledge:ku_2')?.type, 'knowledge');
  assert.ok(graph.edgeList().some((edge) => edge.type === 'derived_from'));
  assert.ok(graph.edgeList().some((edge) => edge.type === 'can_delegate_to'));
});


test('P7: grafo de interacción desde eventos de traza', () => {
  const graph = new ProcessGraph();
  graph.projectTrace('turn_1', [
    { type: 'turn.started', payload: {} },
    { type: 'tool.requested', payload: { callId: 'c1', tool: 'echo' } },
    { type: 'tool.completed', payload: { callId: 'c1', tool: 'echo' } },
  ]);
  assert.equal(graph.node('turn:turn_1')?.type, 'turn');
  assert.equal(graph.node('tool_call:c1')?.label, 'echo');
  assert.ok(graph.edgeList().some((edge) => edge.type === 'called'));
  assert.ok(graph.edgeList().some((edge) => edge.type === 'produced'));
});
