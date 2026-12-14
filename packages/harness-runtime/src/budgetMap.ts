/**
 * Mapeo de presupuesto del request al turno (H1). Puro y testeable.
 */
export function resolveKernelBudgetTokens(input: {
  budgetTokens?: number;
  delegationBudgetTokens?: number;
}): number {
  const value = Number(input.delegationBudgetTokens ?? input.budgetTokens);
  return Number.isFinite(value) && value > 0 ? Math.trunc(value) : 48_000;
}
