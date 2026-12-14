import test from 'node:test';
import assert from 'node:assert/strict';

import { createRootRouterSelectionProvider } from '../src/adapters/rootRouter.ts';
import { validateContextSelectionResponse } from '../../harness-contracts/src/index.ts';

const REQUEST = {
  providerVersion: '1.0.0',
  scope: { organizationId: 'org_rr' },
  query: 'precio vigente',
  candidates: [
    { id: 'c1', text: 'precio 29', kind: 'message', timestamp: '2026-09-01T00:00:00.000Z' },
    { id: 'c2', text: 'precio 35 addendum', kind: 'message', timestamp: '2026-10-01T00:00:00.000Z' },
  ],
  tokenBudget: 1_200,
  maxItems: 1,
};

test('RootRouter: usa el SDK externo y mapea la selección', async () => {
  const calls = [];
  const sdk = {
    async selectContext(params) {
      calls.push(params);
      return { selected: [{ id: 'c2', combined: 0.91 }] };
    },
  };
  const provider = createRootRouterSelectionProvider({ sdk });
  const response = await provider.select(REQUEST);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].items[0].timestamp, Date.parse('2026-09-01T00:00:00.000Z'));
  assert.deepEqual(response.selected, [{ id: 'c2', score: 0.91 }]);
  assert.equal(response.degraded, false);
  assert.deepEqual(validateContextSelectionResponse(REQUEST, response), []);
});

test('RootRouter: sin SDK instalado degrada sin romper', async () => {
  const provider = createRootRouterSelectionProvider({ load: async () => null });
  const response = await provider.select(REQUEST);
  assert.deepEqual(response.selected, []);
  assert.equal(response.degraded, true);
  assert.equal(response.provider.version, 'unavailable');
});


test('RootRouter: el SDK real instalado selecciona contexto', async () => {
  const provider = createRootRouterSelectionProvider();
  const response = await provider.select({ ...REQUEST, maxItems: 2 });
  assert.notEqual(response.provider.version, 'unavailable');
  assert.ok(response.selected.length > 0);
  const allowed = new Set(REQUEST.candidates.map((candidate) => candidate.id));
  assert.ok(response.selected.every((item) => allowed.has(item.id)));
});


test('RootRouter real: la selección entra al prompt del kernel como memoria', async () => {
  const { runTurn } = await import('../src/kernel.ts');
  const { JsonStore } = await import('../src/store/jsonStore.ts');
  const { createSelectionContextEngine } = await import('../src/context/engines.ts');
  const store = await JsonStore.open(null);
  const scope = { organizationId: 'org_rr', sessionId: 's', agentKey: 'a' };
  await store.appendMessage({ scope, role: 'user', content: 'precio vigente 35 USD del plan', createdAt: '2026-01-01T00:00:00.000Z' });
  await store.appendMessage({ scope, role: 'assistant', content: 'anotado', createdAt: '2026-01-01T00:00:01.000Z' });
  const requests = [];
  const model = {
    async call(request) {
      requests.push(request);
      return { text: 'ok', toolCalls: [], finishReason: 'stop', usage: { promptTokens: 60, completionTokens: 2 } };
    },
    capabilities() {
      return {
        nativeTools: false, parallelTools: false, strictToolSchemas: false, jsonSchemaResponse: false,
        toolResultRole: 'none', maxContextTokens: 8_000, supportsStreaming: false, supportsPromptCache: false,
      };
    },
  };
  for await (const _event of runTurn(
    {
      turnId: 'turn_rr', scope, actor: { id: 'user:1', kind: 'human' }, agentKey: 'a',
      input: { kind: 'message', text: '¿precio vigente?' }, budget: { turnInputBudgetTokens: 48_000 },
      idempotencyKey: 'rr-1', mode: 'conversation', model: { provider: 'fake', model: 'fake' },
    },
    {
      store, model,
      tools: { async describe() { return null; }, async execute() { throw new Error('no'); } },
      contextEngine: createSelectionContextEngine({ maxItems: 2 }),
      contextSelection: createRootRouterSelectionProvider(),
    },
  )) { /* drenar */ }
  const system = requests[0].messages[0].content;
  assert.match(system, /<memoria_recuperada/);
  assert.match(system, /precio vigente 35 USD/);
});
