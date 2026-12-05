import type { TurnStopReason } from '../memory/budget.ts';

type PendingCapabilityData = {
  status?: unknown;
  activityId?: unknown;
  runId?: unknown;
  extensionKey?: unknown;
  toolId?: unknown;
};

/** ¿La observación es una capacidad todavía pendiente (queued/running)? */
export function isPendingCapabilityOutcome(tool: string, data: unknown): boolean {
  if (tool !== 'invoke_extension' && tool !== 'get_activity_result') return false;
  const status = (data as PendingCapabilityData | null | undefined)?.status;
  return status === 'queued' || status === 'running';
}

/** Cierre honesto y corto cuando la capacidad aún no terminó. */
export function pendingCapabilityClosingText(data: PendingCapabilityData): string {
  const status = data.status === 'running' ? 'en curso' : 'en cola (no iniciada)';
  const activity = typeof data.activityId === 'string' ? data.activityId : 'sin activityId';
  const run = typeof data.runId === 'string' ? data.runId : 'sin runId';
  return [
    `La lectura quedó ${status}. activityId: ${activity} · runId: ${run}.`,
    'No la presento como completada. El worker la ejecutará cuando esté disponible; puedes pedirme el resultado más tarde o revisarlo en Runs.',
  ].join('\n');
}

/** Cierre humano cuando el turno se corta por presupuesto, tiempo o pasos. */
export function budgetClosingText(observation: string, reason: TurnStopReason): string {
  const why =
    reason === 'turn_budget'
      ? 'se agotó el presupuesto de contexto del turno'
      : reason === 'inference_limit'
        ? 'la siguiente inferencia no cabía en el contexto permitido'
        : reason === 'timeout'
          ? 'se agotó el tiempo del turno'
          : reason === 'max_steps'
            ? 'se alcanzó el límite de pasos'
            : 'el turno no pudo continuar';
  const last = observation.trim();
  return [
    last,
    `No llegué a una respuesta final porque ${why}. Lo anterior es el último resultado real; pídeme continuar y retomo desde ahí.`,
  ]
    .filter(Boolean)
    .join('\n\n');
}
