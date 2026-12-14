/**
 * Métricas de la línea base y del arnés de escenarios.
 *
 * `TurnStopReason` se define aquí (contrato) y `TurnBudget` la importa desde
 * `@avril/harness-core`; no se duplica en dos sitios.
 */
export type TurnStopReason =
  | 'final'
  | 'turn_budget'
  | 'inference_limit'
  | 'max_steps'
  | 'timeout'
  | 'error';

export type RetrievalMetrics = {
  probes: number;
  hits: number;
  /** hits / probes; null si no hay sondas. */
  availability: number | null;
  detail: Array<{ id: string; hit: boolean }>;
};

export type ContinuityMetrics = {
  interruptions: number;
  resumeTurns: number;
  reexecutedToolCalls: number;
  duplicateEffectRisk: boolean;
  decisionsBeforeInterruption: number;
  decisionsPreserved: number;
  knowledgePreserved: number | null;
};

export type ObjectiveMetrics = {
  total: number;
  satisfied: number;
  completionRate: number | null;
  blocked: number;
};

export type StalenessMetrics = {
  decisionActions: number;
  staleActions: number;
  staleRate: number | null;
  unknownUnitUses: number;
};

export type CostMetrics = {
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  calls: number;
  usd: number;
  usdPerObjective: number | null;
  tokensPerObjective: number | null;
};

export type ContextMetrics = {
  turnInputTokens: number;
  maxPromptTokens: number;
  estimatedMaxPromptTokens: number;
  budgetUtilization: number | null;
  exhaustionEvents: number;
  firstExhaustionStep: number | null;
  repetitionFactor: number | null;
  breakdown: Record<string, number>;
  shares: Record<string, number>;
  toolSetTokens: number;
};

export type DelegationMetrics = {
  started: number;
  completed: number;
  failed: number;
  maxDepth: number;
  depthViolations: number;
  delegatedInputTokens: number;
  delegatedOutputTokens: number;
  familyInputTokens: number | null;
};

export type ProvenanceMetrics = {
  units: number;
  errors: number;
  decisions: number;
  withDerivations: number;
};

export type TurnMetrics = {
  scenarioId: string;
  title: string;
  knownProblem: string;
  turns: number;
  retrieval: RetrievalMetrics;
  continuity: ContinuityMetrics;
  objectives: ObjectiveMetrics;
  staleness: StalenessMetrics;
  cost: CostMetrics;
  context: ContextMetrics;
  provenance: ProvenanceMetrics;
  toolCalls: { total: number; failed: number };
  delegation: DelegationMetrics;
};

export type MetricCheck = {
  metric: string;
  op: 'eq' | 'gte' | 'lte' | 'gt' | 'lt' | 'truthy' | 'falsy';
  value: unknown;
  observed?: unknown;
  pass?: boolean;
};
