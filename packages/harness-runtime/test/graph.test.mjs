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
