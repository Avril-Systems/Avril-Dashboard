/**
 * Helpers compartidos por los escenarios P0.
 * Todo es determinista: mismos ids, mismos textos, mismos timestamps.
 */

export const DEMO_SCOPE = {
  organizationId: 'org_demo',
  processId: 'proc_onboarding_demo',
  sessionId: 'sess_demo',
};

export const DEMO_ACTOR = 'operator:demo';

export const DEMO_MODEL = {
  provider: 'venice',
  id: 'deepseek-v4-1-flash-1017',
};

/**
 * Precios ILUSTRATIVOS, no tarifas reales de proveedor. P0 no inventa costos:
 * declara el precio usado para que cualquiera pueda recalcular.
 */
export const ILLUSTRATIVE_PRICING = {
  source: 'illustrative',
  inputPerMillionUsd: 0.2,
  cachedInputPerMillionUsd: 0.02,
  outputPerMillionUsd: 0.8,
};

export function knowledge(input) {
  return { ...input, scope: { ...DEMO_SCOPE, ...(input.scope ?? {}) } };
}
