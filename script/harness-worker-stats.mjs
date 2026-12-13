/**
 * Contadores del worker de arneses.
 *
 * Módulo puro: sin Convex, sin red y sin efectos de importación. Existe para que
 * el resumen del worker cuente cada desenlace con su propio contador y para poder
 * probarlo sin levantar el worker completo.
 *
 * Regresión que cubre: `finish()` incrementaba `completed` para cualquier estado,
 * así que una actividad `blocked` se reportaba como `completed` en el resumen.
 */

/** Estados con los que el worker cierra una actividad. */
export const FINISH_STATUSES = ['completed', 'failed', 'blocked'];

/** Estado inicial del resumen que imprime el worker al apagarse. */
export function createWorkerStats() {
  return {
    claims: 0,
    claimHits: 0,
    heartbeats: 0,
    notifications: 0,
    reconciles: 0,
    requeues: 0,
    blocked: 0,
    completed: 0,
    failed: 0,
    errors: 0,
  };
}

/**
 * Registra el desenlace de una actividad en el contador que le corresponde.
 * Un estado desconocido cuenta como error de observabilidad en vez de inflar
 * `completed` otra vez.
 */
export function recordFinishedStatus(stats, status) {
  if (status === 'completed') stats.completed += 1;
  else if (status === 'failed') stats.failed += 1;
  else if (status === 'blocked') stats.blocked += 1;
  else stats.errors += 1;
  return stats;
}
