/**
 * Precios de inferencia desde entorno (H1): contabilidad real de costo.
 * Si no se configuran, el costo es 0 y `source` lo declara (no se finge).
 */
import type { Pricing } from '../../harness-contracts/src/index.ts';

export function pricingFromEnv(env: Record<string, string | undefined> = process.env): Pricing {
  const num = (key: string): number => {
    const value = Number(env[key]);
    return Number.isFinite(value) && value >= 0 ? value : 0;
  };
  const input = num('INFERENCE_COST_INPUT_PER_M');
  const cached = num('INFERENCE_COST_CACHED_PER_M');
  const output = num('INFERENCE_COST_OUTPUT_PER_M');
  return {
    inputPerMillionUsd: input,
    cachedInputPerMillionUsd: cached,
    outputPerMillionUsd: output,
    source: input > 0 || output > 0 ? 'env' : 'unset',
  };
}
