/**
 * Presupuesto de contexto de la memoria conversacional (I02).
 *
 * Todo es configurable por entorno para poder ajustar el punto de compactación
 * sin tocar código. Los valores son cotas de seguridad, no ventanas rígidas:
 * la selección real la hace `selectRecentMessages` con tokens estimados.
 */

export type MemoryConfig = {
  /** Presupuesto total aproximado del prompt de un turno (sistema + resumen + historial). */
  maxContextTokens: number;
  /** Tokens mínimos de historial reciente que se conservan verbatim. */
  recentMinTokens: number;
  /** Backlog mínimo de mensajes sin resumir para justificar una compactación. */
  minCompactTokens: number;
  /** Tokens máximos del resumen acumulativo. */
  summaryMaxTokens: number;
  /** Ratio del presupuesto a partir del cual se compacta (0–1). */
  compactAtRatio: number;
  /** Tope de tokens por mensaje individual (solo para mensajes gigantes). */
  messageMaxTokens: number;
  /** Cota de seguridad de mensajes que se leen por turno. */
  recentMessageLimit: number;
  /** Tope de tokens del tramo que se envía al compactador. */
  compactionInputMaxTokens: number;
  /** Tope de tokens del Company Blueprint inyectado en el prompt. */
  blueprintMaxTokens: number;
};

function intFromEnv(env: NodeJS.ProcessEnv, key: string, fallback: number, min: number, max: number): number {
  const raw = Number(env[key]);
  if (!Number.isFinite(raw)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(raw)));
}

function floatFromEnv(env: NodeJS.ProcessEnv, key: string, fallback: number): number {
  const raw = Number(env[key]);
  if (!Number.isFinite(raw)) return fallback;
  return Math.min(0.95, Math.max(0.5, raw));
}

export function readMemoryConfig(env: NodeJS.ProcessEnv = process.env): MemoryConfig {
  return {
    maxContextTokens: intFromEnv(env, 'MEMORY_MAX_CONTEXT_TOKENS', 12_000, 2_000, 200_000),
    recentMinTokens: intFromEnv(env, 'MEMORY_RECENT_MIN_TOKENS', 2_000, 400, 100_000),
    minCompactTokens: intFromEnv(env, 'MEMORY_MIN_COMPACT_TOKENS', 800, 100, 50_000),
    summaryMaxTokens: intFromEnv(env, 'MEMORY_SUMMARY_MAX_TOKENS', 900, 200, 8_000),
    compactAtRatio: floatFromEnv(env, 'MEMORY_COMPACT_AT_RATIO', 0.8),
    messageMaxTokens: intFromEnv(env, 'MEMORY_MESSAGE_MAX_TOKENS', 4_000, 300, 50_000),
    recentMessageLimit: intFromEnv(env, 'MEMORY_RECENT_MESSAGE_LIMIT', 120, 20, 200),
    compactionInputMaxTokens: intFromEnv(env, 'MEMORY_COMPACTION_INPUT_TOKENS', 8_000, 1_000, 100_000),
    blueprintMaxTokens: intFromEnv(env, 'MEMORY_BLUEPRINT_MAX_TOKENS', 700, 100, 4_000),
  };
}
