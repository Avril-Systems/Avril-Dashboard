import test from 'node:test';
import assert from 'node:assert/strict';

import { JsonStore } from '../src/store/jsonStore.ts';
import { confirmProposal } from '../src/approvals.ts';
import { FakeToolExecutor } from '../../harness-core/src/index.ts';

const SCOPE = { organizationId: 'org_a', sessionId: 'sess_a', agentKey: 'agent_a' };
const ACTOR = { id: 'operator:1', kind: 'human', role: 'operator' };

test('confirmProposal: claim atómico, ejecuta una sola vez y propaga el proposalId', async () => {
  const store = await JsonStore.open(null);
  const tools = new FakeToolExecutor();
  const created = await store.createProposal({
    scope: SCOPE,
    actor: ACTOR,
    tool: 'write_note',
    args: { text: 'hola' },
    argsHash: 'args-hash',
    summary: 'nota',
  });

  const first = await confirmProposal({
    proposalId: created.proposalId,
    scope: SCOPE,
    actor: ACTOR,
    deps: { store, tools },
  });
  assert.equal(first.ok, true);
  assert.deepEqual(tools.executed[0].proposalId, created.proposalId);
  assert.equal(tools.executed.length, 1);

  const second = await confirmProposal({
    proposalId: created.proposalId,
    scope: SCOPE,
    actor: ACTOR,
    deps: { store, tools },
  });
  assert.equal(second.ok, false);
  assert.equal(second.reason, 'not_pending');
  assert.equal(tools.executed.length, 1, 'una propuesta no puede ejecutarse dos veces');
});

test('confirmProposal: propuesta inexistente falla sin ejecutar', async () => {
  const store = await JsonStore.open(null);
  const tools = new FakeToolExecutor();
  const result = await confirmProposal({
    proposalId: 'prop_missing',
    scope: SCOPE,
    actor: ACTOR,
    deps: { store, tools },
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'not_found');
  assert.equal(tools.executed.length, 0);
});
