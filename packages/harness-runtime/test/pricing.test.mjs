import test from 'node:test';
import assert from 'node:assert/strict';

import { pricingFromEnv } from '../src/pricing.ts';

test('H1: precios de inferencia desde entorno', () => {
  const unset = pricingFromEnv({});
  assert.equal(unset.source, 'unset');
  assert.equal(unset.inputPerMillionUsd, 0);

  const configured = pricingFromEnv({
    INFERENCE_COST_INPUT_PER_M: '0.2',
    INFERENCE_COST_CACHED_PER_M: '0.02',
    INFERENCE_COST_OUTPUT_PER_M: '0.8',
  });
  assert.equal(configured.source, 'env');
  assert.equal(configured.inputPerMillionUsd, 0.2);
  assert.equal(configured.outputPerMillionUsd, 0.8);
});
