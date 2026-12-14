import test from 'node:test';
import assert from 'node:assert/strict';

import { resolveKernelBudgetTokens } from '../src/budgetMap.ts';

test('H1: el runner del Dashboard usa el presupuesto autorizado del body', () => {
  assert.equal(resolveKernelBudgetTokens({}), 48_000);
  assert.equal(resolveKernelBudgetTokens({ delegationBudgetTokens: 12_000 }), 12_000);
  assert.equal(resolveKernelBudgetTokens({ budgetTokens: 30_000 }), 30_000);
  assert.equal(resolveKernelBudgetTokens({ budgetTokens: -1 }), 48_000);
});
