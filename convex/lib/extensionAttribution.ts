/**
 * Atribución de una capacidad (`extension_invoke`).
 *
 * No es una actividad de Soporte por defecto: si la invoca el orquestador, el
 * run queda como `orchestrator`; si la invoca un arnés, conserva su tipo. El
 * fallback `support` solo aplica a agentes sin rol reconocible.
 *
 * La lista local evita acoplar este helper puro al bundle de actividades; los
 * valores son los mismos cuatro arneses de `HARNESS_TYPES`.
 */
const HARNESS_ROLES = new Set(['support', 'b2b', 'prospecting', 'marketing']);

function isHarnessRole(value: unknown): value is string {
  return typeof value === 'string' && HARNESS_ROLES.has(value);
}

export function resolveExtensionHarnessType(requested: unknown, agentRole: unknown): string {
  if (isHarnessRole(requested)) return requested;
  if (agentRole === 'orchestrator') return 'orchestrator';
  if (isHarnessRole(agentRole)) return agentRole;
  return 'support';
}
