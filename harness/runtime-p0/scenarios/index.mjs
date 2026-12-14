/**
 * Registro de escenarios P0. El orden es estable: el digest global depende de él.
 */
import s1 from './s1-context-exhaustion.mjs';
import s2 from './s2-interruption-continuity.mjs';
import s3 from './s3-stale-decision.mjs';
import s4 from './s4-delegation-budget.mjs';
import s5 from './s5-capability-discovery.mjs';
import s6 from './s6-retrieval-long-history.mjs';

export const SCENARIOS = [s1, s2, s3, s4, s5, s6];

export function getScenario(id) {
  const scenario = SCENARIOS.find((candidate) => candidate.id === id);
  if (!scenario) throw new Error(`Escenario desconocido: ${id}`);
  return scenario;
}
