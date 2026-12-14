/**
 * Presupuesto de familia (misión + delegaciones).
 *
 * P1 define el contrato y el cálculo; **no hay enforcement**. El campo
 * `enforcement: 'none'` es explícito para que nadie confunda el diseño con una
 * activación. La decisión de bloquear se toma en P2, con datos de producción.
 *
 * Motivo: el escenario S4 de P0 mostró una familia de 60k tokens con un tope
 * de 48k en el padre y ningún agotamiento, porque el gasto del hijo no se
 * imputa al padre.
 */
export type DelegationSpend = {
  delegationId: string;
  childAgentKey: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'blocked';
  inputTokens: number;
  outputTokens: number;
  /** Costo real si el proveedor lo reportó; null si no. */
  costUsd?: number | null;
};

export type FamilyBudgetInput = {
  missionId: string;
  /** Tokens autorizados para la misión (padre). */
  authorizedTokens: number;
  parentConsumedTokens: number;
  /** Reservas vivas del padre. */
  reservedTokens?: number;
  delegations: DelegationSpend[];
  /** Tope global de la familia, si existe (p. ej. 96k). */
  globalAuthorizedTokens?: number | null;
};

export type FamilyBudgetSnapshot = {
  missionId: string;
  parentConsumedTokens: number;
  delegatedInputTokens: number;
  delegatedOutputTokens: number;
  familyConsumedTokens: number;
  reservedTokens: number;
  familyRemainingTokens: number;
  globalAuthorizedTokens: number | null;
  globalRemainingTokens: number | null;
  overParentBudget: boolean;
  overGlobalBudget: boolean;
  /** P1: solo cálculo. P2 decidirá si se bloquea. */
  enforcement: 'none';
};
