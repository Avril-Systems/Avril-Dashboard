/**
 * Presupuesto de familia — cálculo puro, sin enforcement (P1).
 *
 * Suma el consumo del padre y de sus delegaciones para que la diferencia sea
 * visible. NO bloquea nada: `enforcement: 'none'` es parte del contrato.
 *
 * Decisión de conteo: una delegación `queued` todavía no consumió; `running`,
 * `completed`, `failed` y `blocked` sí (un fallo puede haber gastado tokens).
 * `cancelled` no se cuenta.
 */
import type { FamilyBudgetInput, FamilyBudgetSnapshot } from '../../../harness-contracts/src/budget.ts';

const CONSUMING_STATUSES = new Set(['running', 'completed', 'failed', 'blocked']);

export function computeFamilyBudget(input: FamilyBudgetInput): FamilyBudgetSnapshot {
  const delegated = input.delegations.filter((delegation) => CONSUMING_STATUSES.has(delegation.status));
  const delegatedInputTokens = delegated.reduce((total, item) => total + Math.max(0, item.inputTokens), 0);
  const delegatedOutputTokens = delegated.reduce((total, item) => total + Math.max(0, item.outputTokens), 0);
  const reservedTokens = Math.max(0, input.reservedTokens ?? 0);
  const familyConsumedTokens =
    Math.max(0, input.parentConsumedTokens) + delegatedInputTokens + delegatedOutputTokens + reservedTokens;
  const globalAuthorizedTokens =
    typeof input.globalAuthorizedTokens === 'number' ? Math.max(0, input.globalAuthorizedTokens) : null;

  return {
    missionId: input.missionId,
    parentConsumedTokens: Math.max(0, input.parentConsumedTokens),
    delegatedInputTokens,
    delegatedOutputTokens,
    familyConsumedTokens,
    reservedTokens,
    familyRemainingTokens: Math.max(0, Math.max(0, input.authorizedTokens) - familyConsumedTokens),
    globalAuthorizedTokens,
    globalRemainingTokens:
      globalAuthorizedTokens === null ? null : Math.max(0, globalAuthorizedTokens - familyConsumedTokens),
    overParentBudget: familyConsumedTokens > Math.max(0, input.authorizedTokens),
    overGlobalBudget: globalAuthorizedTokens === null ? false : familyConsumedTokens > globalAuthorizedTokens,
    enforcement: 'none',
  };
}
