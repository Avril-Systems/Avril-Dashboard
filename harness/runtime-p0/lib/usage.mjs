/**
 * P0 — Ledger de uso por turno.
 *
 * Reutiliza `inferenceCostUsd` y `readInferencePrices` de
 * `src/modules/memory/cost.ts` (misma fórmula que el runtime actual) en lugar
 * de reimplementar el cálculo. Los precios son una entrada explícita del
 * escenario: P0 no inventa tarifas de proveedor.
 */
import { inferenceCostUsd } from '../../../src/modules/memory/cost.ts';

export const USAGE_VERSION = 'p0.1';

export function normalizePricing(pricing) {
  if (!pricing) {
    return {
      inputPerMillionUsd: 0,
      cachedInputPerMillionUsd: 0,
      outputPerMillionUsd: 0,
      source: 'unset',
    };
  }
  return {
    inputPerMillionUsd: Number(pricing.inputPerMillionUsd ?? 0),
    cachedInputPerMillionUsd: Number(pricing.cachedInputPerMillionUsd ?? 0),
    outputPerMillionUsd: Number(pricing.outputPerMillionUsd ?? 0),
    source: pricing.source ?? 'scenario',
  };
}

export function usageRow({ callId, step, kind, model, usage, cachedTokens, pricing }) {
  const promptTokens = Math.max(0, Math.trunc(usage?.promptTokens ?? 0));
  const completionTokens = Math.max(0, Math.trunc(usage?.completionTokens ?? 0));
  const cached = Math.min(promptTokens, Math.max(0, Math.trunc(cachedTokens ?? usage?.cachedTokens ?? 0)));
  const costUsd = inferenceCostUsd(
    { promptTokens, completionTokens, cachedTokens: cached },
    normalizePricing(pricing),
  );
  return {
    callId,
    step: Math.trunc(step ?? 0),
    kind: kind ?? 'chat',
    model: model ?? 'unknown',
    promptTokens,
    completionTokens,
    cachedTokens: cached,
    totalTokens: promptTokens + completionTokens,
    costUsd: Number(costUsd.toFixed(6)),
  };
}

export function summarizeUsage(rows, pricing) {
  const totals = rows.reduce(
    (acc, row) => {
      acc.promptTokens += row.promptTokens;
      acc.completionTokens += row.completionTokens;
      acc.cachedTokens += row.cachedTokens;
      acc.costUsd += row.costUsd;
      acc.calls += 1;
      return acc;
    },
    { promptTokens: 0, completionTokens: 0, cachedTokens: 0, costUsd: 0, calls: 0 },
  );
  return {
    version: USAGE_VERSION,
    calls: rows.length,
    inputTokens: totals.promptTokens,
    outputTokens: totals.completionTokens,
    cachedTokens: totals.cachedTokens,
    totalTokens: totals.promptTokens + totals.completionTokens,
    costUsd: Number(totals.costUsd.toFixed(6)),
    pricing: normalizePricing(pricing),
  };
}
