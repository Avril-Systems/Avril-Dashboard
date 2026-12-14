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
