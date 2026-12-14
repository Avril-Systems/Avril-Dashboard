/**
 * P0 — Replay determinista de escenarios.
 *
 * No hay red, ni modelo, ni base de datos: los eventos son datos. Lo que sí es
 * real es el presupuesto (`TurnBudget`), la estimación y el costo (módulos del
 * runtime actual). El replay produce exactamente los mismos hashes en cada
 * ejecución, y `verify` compara contra la línea base publicada.
 */
import { sha256 } from './canonical.mjs';
import { recordTurn } from './recorder.mjs';
import { computeMetrics } from './metrics.mjs';
import { verifyTrace } from './trace.mjs';
import { verifyAuditChain } from './audit.mjs';
import { validateUnits } from './provenance.mjs';

export const P0_VERSION = 'p0.1';

function variantsOf(scenario) {
  if (Array.isArray(scenario.variants) && scenario.variants.length > 0) {
    return scenario.variants.map((variant) => ({
      id: variant.id,
      description: variant.description ?? null,
      turns: variant.turns,
      budget: variant.budget ?? scenario.budget,
      assertions: variant.assertions ?? scenario.assertions,
      probes: variant.probes ?? scenario.probes,
      objective: variant.objective ?? scenario.objective,
    }));
  }
  return [
    {
      id: 'default',
      description: null,
      turns: scenario.turns,
      budget: scenario.budget,
      assertions: scenario.assertions,
      probes: scenario.probes,
      objective: scenario.objective,
    },
  ];
}

export function runScenario(scenario) {
  const runs = variantsOf(scenario).map((variant) => {
    const variantScenario = {
      ...scenario,
      variantId: variant.id,
      budget: variant.budget,
      assertions: variant.assertions,
      probes: variant.probes,
      objective: variant.objective,
    };
    const records = variant.turns.map((turn) =>
      recordTurn({
        turn: { authorizedTokens: variant.budget?.authorizedTokens, ...turn },
        scenario: variantScenario,
      }),
    );

    const traceErrors = records.flatMap((record) =>
      verifyTrace(record.trace).map((error) => `${record.turnId}: ${error}`),
    );
    const auditErrors = records.flatMap((record) =>
      verifyAuditChain(record.audit).map((error) => `${record.turnId}: ${error}`),
    );
    const allUnits = records.flatMap((record) => record.provenance.units);
    const provenanceErrors = validateUnits(allUnits);

    const { metrics, checks, reproduced } = computeMetrics({
      scenario: variantScenario,
      records,
      provenanceErrors,
    });

    return {
      variantId: variant.id,
      description: variant.description,
      turns: records,
      metrics,
      checks,
      reproduced,
      integrity: {
        traceErrors,
        auditErrors,
        provenanceErrors,
        ok:
          traceErrors.length === 0 &&
          auditErrors.length === 0 &&
          provenanceErrors.length === 0,
        digests: records.map((record) => record.trace.digest),
        auditRoots: records.map((record) => record.audit.rootHash),
      },
    };
  });

  return {
    version: P0_VERSION,
    scenarioId: scenario.id,
    title: scenario.title,
    knownProblem: scenario.knownProblem,
    evidence: scenario.evidence,
    runs,
    digest: sha256({
      scenarioId: scenario.id,
      variants: runs.map((run) => ({
        variantId: run.variantId,
        digests: run.integrity.digests,
        auditRoots: run.integrity.auditRoots,
      })),
    }),
  };
}

export function runAll(scenarios) {
  const results = scenarios.map(runScenario);
  return {
    version: P0_VERSION,
    generatedAt: 'deterministic', // el tiempo no forma parte del resultado
    scenarios: results,
    digest: sha256(results.map((result) => ({ id: result.scenarioId, digest: result.digest }))),
  };
}

/** Compara una corrida con la línea base publicada (sin timestamps). */
export function compareWithBaseline(run, baseline) {
  const differences = [];
  if (run.digest !== baseline.digest) differences.push('digest global distinto');
  const baselineById = new Map(baseline.scenarios.map((item) => [item.scenarioId, item]));
  for (const scenario of run.scenarios) {
    const previous = baselineById.get(scenario.scenarioId);
    if (!previous) {
      differences.push(`escenario nuevo: ${scenario.scenarioId}`);
      continue;
    }
    if (previous.digest !== scenario.digest) {
      differences.push(`digest distinto: ${scenario.scenarioId}`);
    }
    for (const variant of scenario.runs) {
      const previousVariant = previous.runs.find((item) => item.variantId === variant.variantId);
      if (!previousVariant) {
        differences.push(`variante nueva: ${scenario.scenarioId}/${variant.variantId}`);
        continue;
      }
      if (previousVariant.integrity.digests.join(',') !== variant.integrity.digests.join(',')) {
        differences.push(`traza distinta: ${scenario.scenarioId}/${variant.variantId}`);
      }
      if (
        JSON.stringify(previousVariant.metrics) !== JSON.stringify(variant.metrics)
      ) {
        differences.push(`métricas distintas: ${scenario.scenarioId}/${variant.variantId}`);
      }
    }
  }
  return differences;
}
