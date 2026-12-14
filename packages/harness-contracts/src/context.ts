/**
 * Contexto: componentes, presupuesto y reconciliación.
 *
 * `sumComponents` y `componentShares` viven aquí (puros, sin dependencias) para
 * que telemetría, informe y pruebas usen la misma aritmética.
 */
export const CONTEXT_COMPONENTS = [
  'systemStatic',
  'toolSet',
  'workspaceState',
  'checkpoint',
  'memorySummary',
  'history',
  'observations',
  'userMessage',
  'overhead',
] as const;

export type ContextComponent = (typeof CONTEXT_COMPONENTS)[number];

export type ContextComponents = Record<ContextComponent, number>;

export type ContextBreakdown = {
  components: ContextComponents;
  sum: number;
};

export type ContextReconciliation = {
  estimatedSum: number;
  actualPromptTokens: number;
  delta: number;
  /** actual / estimado; > 1 significa subestimación. */
  ratio: number | null;
  explained: number | null;
  unexplained: number;
};

export type AuthorizedBudget = {
  /** Tope de entrada de TODO el turno (suma de inferencias). */
  turnInputBudgetTokens: number;
  /** Tope de entrada + salida cuando hay presupuesto externo; 0 = no aplica. */
  turnTotalBudgetTokens?: number;
  /** Tope por inferencia (si falta, se toma el default del runtime). */
  maxInferenceTokens?: number;
  /** Reserva apartada para la síntesis (si falta, se toma el default). */
  synthesisReserveTokens?: number;
};

export type BudgetDecision = {
  callId: string;
  step: number;
  kind: 'chat' | 'tool_followup' | 'interpretation' | 'compaction' | 'synthesis';
  estimatedPromptTokens: number;
  ratio: number;
  ok: boolean;
  reason: 'turn_budget' | 'inference_limit' | null;
  spentBefore: number;
};

export function emptyComponents(): ContextComponents {
  return {
    systemStatic: 0,
    toolSet: 0,
    workspaceState: 0,
    checkpoint: 0,
    memorySummary: 0,
    history: 0,
    observations: 0,
    userMessage: 0,
    overhead: 0,
  };
}

export function sumComponents(components: ContextComponents): number {
  return CONTEXT_COMPONENTS.reduce((total, key) => total + (components[key] ?? 0), 0);
}

export function componentShares(components: ContextComponents): Record<ContextComponent, number> {
  const total = sumComponents(components);
  if (total === 0) return emptyComponents();
  const shares = emptyComponents();
  for (const key of CONTEXT_COMPONENTS) {
    shares[key] = Number(((components[key] ?? 0) / total).toFixed(4));
  }
  return shares;
}
