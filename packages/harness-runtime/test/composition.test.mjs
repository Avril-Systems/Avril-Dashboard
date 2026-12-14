import test from 'node:test';
import assert from 'node:assert/strict';

import { createHarnessComposition } from '../src/composition.ts';
import { runTurn } from '../src/kernel.ts';
import { JsonStore } from '../src/store/jsonStore.ts';
import { FakeModel, FakeToolExecutor, InMemoryProvenance } from '../../harness-core/src/index.ts';

test('H2: la composición conecta provenance, auditoría y telemetría al turno', async () => {
  const store = await JsonStore.open(null);
  const model = new FakeModel([
    { text: 'ok', toolCalls: [], finishReason: 'stop', usage: { promptTokens: 40, completionTokens: 2 } },
  ]);
  const composition = createHarnessComposition({
    store,
    model,
    tools: new FakeToolExecutor(),
    provenance: new InMemoryProvenance(),
  });
  const events = [];
  for await (const event of runTurn(
    {
      turnId: 'turn_comp',
      scope: { organizationId: 'org_comp', sessionId: 's', agentKey: 'a' },
      actor: { id: 'user:1', kind: 'human' },
      agentKey: 'a',
      input: { kind: 'message', text: 'hola' },
      budget: { turnInputBudgetTokens: 48_000 },
      idempotencyKey: 'comp-1',
      mode: 'conversation',
      model: { provider: 'fake', model: 'fake' },
    },
    composition,
  )) {
    events.push(event);
  }
  assert.ok(events.some((event) => event.type === 'turn.completed'));
  assert.ok(composition.provenance instanceof InMemoryProvenance);
  assert.ok((await composition.audit.chain('turn_comp')).recordCount > 0);
});
