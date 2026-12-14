/**
 * P0 — Desglose de contexto por componente.
 *
 * Responde a la pregunta que el propio equipo documentó: ¿en qué se gastó el
 * prompt? El desglose se reconcilia contra el `usage.promptTokens` real del
 * proveedor; el residuo no explicado se reporta como `overhead` observado y
 * nunca se reparte "a ojo" entre componentes.
 */

export const COMPONENTS = [
  'systemStatic',
  'toolSet',
  'workspaceState',
  'checkpoint',
  'memorySummary',
  'history',
  'observations',
  'userMessage',
  'overhead',
];

export const COMPONENT_LABELS = {
  systemStatic: 'System (identidad, política)',
  toolSet: 'Tools / esquemas',
  workspaceState: 'Equipo, Blueprint, intenciones',
  checkpoint: 'Checkpoint operativo',
  memorySummary: 'Resumen de memoria',
  history: 'Historial reciente',
  observations: 'Observaciones de tools',
  userMessage: 'Mensaje del usuario',
  overhead: 'Overhead de formato/tokenización',
};

export function emptyBreakdown() {
  return Object.fromEntries(COMPONENTS.map((component) => [component, 0]));
}

export function normalizeBreakdown(input = {}) {
  const breakdown = emptyBreakdown();
  for (const component of COMPONENTS) {
    const value = Number(input[component] ?? 0);
    breakdown[component] = Number.isFinite(value) && value >= 0 ? Math.trunc(value) : 0;
  }
  return breakdown;
}

export function sumBreakdown(breakdown) {
  return COMPONENTS.reduce((total, component) => total + (breakdown[component] ?? 0), 0);
}

export function breakdownShares(breakdown) {
  const total = sumBreakdown(breakdown);
  if (total === 0) return Object.fromEntries(COMPONENTS.map((c) => [c, 0]));
  return Object.fromEntries(
    COMPONENTS.map((component) => [
      component,
      Number(((breakdown[component] ?? 0) / total).toFixed(4)),
    ]),
  );
}

/**
 * Reconciliación con el prompt real. `ratio` > 1 significa que el prompt real
 * fue mayor que la estimación (lo habitual: tokenización y formato).
 */
export function reconcile(breakdown, actualPromptTokens) {
  const sum = sumBreakdown(breakdown);
  const actual = Math.max(0, Math.trunc(actualPromptTokens ?? 0));
  const delta = actual - sum;
  return {
    estimatedSum: sum,
    actualPromptTokens: actual,
    delta,
    ratio: sum > 0 && actual > 0 ? Number((actual / sum).toFixed(4)) : null,
    explained: actual > 0 ? Number((Math.min(sum, actual) / actual).toFixed(4)) : null,
    unexplained: Math.max(0, delta),
  };
}

/** Agrega varios desgloses (por paso) en uno. */
export function mergeBreakdowns(list) {
  const merged = emptyBreakdown();
  for (const breakdown of list) {
    for (const component of COMPONENTS) {
      merged[component] += breakdown?.[component] ?? 0;
    }
  }
  return merged;
}
