import test from 'node:test';
import assert from 'node:assert/strict';

import { ProcessStore } from '../src/process.ts';
import { ProcessGraph } from '../src/graph.ts';
import { createGraphContextSource } from '../src/graphContext.ts';

test('H2: fuente de grafos respeta proceso, organización y vigencia', async () => {
  const store = await ProcessStore.open(null);
  await store.create({ id: 'p1', organizationId: 'org_g', objective: 'renovar', owner: 'u', createdAt: '2026-01-01T00:00:00.000Z' });
  await store.create({ id: 'p2', organizationId: 'org_other', objective: 'ajeno', owner: 'u', createdAt: '2026-01-01T00:00:00.000Z' });
  await store.recordFact('p1', { entity: 'plan', attribute: 'price', value: 35, validFrom: '2026-01-01T00:00:00.000Z', source: 'contract', authority: 'contract', confidence: 'confirmed' });
  await store.recordFact('p1', { entity: 'plan', attribute: 'future', value: 'no vigente', validFrom: '2027-01-01T00:00:00.000Z', source: 'draft', authority: 'agent', confidence: 'hypothesis' });

  const graph = new ProcessGraph();
  graph.project(store.get('p1'));
  graph.projectTrace('turn_1', [{ type: 'tool.completed', payload: { callId: 'c1', tool: 'echo' } }]);

  const source = createGraphContextSource({
    processes: store,
    graph,
    units: [
      {
        id: 'ku_1', contractsVersion: '1.0.0', kind: 'fact', label: 'precio contractual', contentHash: 'a'.repeat(64),
        epistemic: { type: 'evidence', trust: 'confirmed', verification: { status: 'unverified', method: 'none', verifiedBy: null, verifiedAt: null } },
        origin: { type: 'tool', ref: 't' }, authorship: { actorId: 'a' },
        temporality: { recordedAt: '2026-01-01T00:00:00.000Z' }, evidence: [{ kind: 'tool_call', ref: 'c' }], derivations: [],
        scope: { organizationId: 'org_g', processId: 'p1' },
      },
    ],
    agents: [{ agentKey: 'orchestrator', canDelegateTo: ['prospecting'] }],
  });

  const candidates = await source.candidates({ scope: { organizationId: 'org_g', processId: 'p1' }, query: 'precio plan' });
  assert.ok(candidates.some((candidate) => candidate.id.startsWith('graph:fact:')));
  assert.ok(!candidates.some((candidate) => candidate.text.includes('no vigente')), 'la vigencia filtra el hecho futuro');
  assert.ok(candidates.some((candidate) => candidate.kind === 'knowledge'));
  assert.ok(candidates.some((candidate) => candidate.kind === 'topology'));
  assert.ok(candidates.some((candidate) => candidate.kind === 'interaction'));

  const forbidden = await source.candidates({ scope: { organizationId: 'org_other', processId: 'p1' }, query: 'precio' });
  assert.equal(forbidden.length, 0);
  const noProcess = await source.candidates({ scope: { organizationId: 'org_g' }, query: 'precio' });
  assert.equal(noProcess.length, 0);
});
