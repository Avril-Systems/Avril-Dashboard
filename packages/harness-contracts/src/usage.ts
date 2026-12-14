/**
 * Uso y costo por inferencia.
 *
 * Los precios son una ENTRADA, nunca una constante escondida: un contrato que
 * asume tarifas miente en cuanto cambia el proveedor. `source` documenta de
 * dónde salió el precio usado.
 */
export type Pricing = {
  inputPerMillionUsd: number;
  cachedInputPerMillionUsd: number;
  outputPerMillionUsd: number;
  source: 'env' | 'scenario' | 'illustrative' | 'unset';
};

export type InferenceCallKind = 'chat' | 'tool_followup' | 'interpretation' | 'compaction' | 'synthesis';

export type UsageRow = {
  callId: string;
  /** Turno al que pertenece; el adaptador de Convex lo necesita para la traza. */
  turnId?: string | null;
  step: number;
  kind: InferenceCallKind;
  model: string;
  provider?: string | null;
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  totalTokens: number;
  costUsd: number;
  /** Latencia observada de la llamada (ms), para la contabilidad real. */
  latencyMs?: number;
};

export type UsageSummary = {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  totalTokens: number;
  costUsd: number;
  pricing: Pricing;
};
