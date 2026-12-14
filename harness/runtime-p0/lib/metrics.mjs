/**
 * P0 — Métricas de la línea base.
 *
 * Seis familias, alineadas con lo aprobado para P0:
 *   1. recuperación de información (disponibilidad de evidencia en contexto)
 *   2. continuidad tras interrupciones (re-ejecución y conocimiento preservado)
 *   3. cumplimiento de objetivos (checklist con evidencia verificable)
 *   4. uso de información obsoleta (acciones sobre unidades no vigentes)
 *   5. costo (tokens y USD con precios declarados)
 *   6. consumo de contexto (presupuesto, agotamiento, repetición)
 *
 * Nota epistemológica: P0 no llama a un modelo. La "recuperación" se mide como
 * DISPONIBILIDAD de la evidencia en el contexto ensamblado, que es el techo
 * determinista de lo que el modelo podría recuperar. Si la evidencia no está,
 * el fallo es seguro; si está, el acierto no está garantizado.
 */
import { isValidAt } from './provenance.mjs';
import { breakdownShares, mergeBreakdowns } from './breakdown.mjs';

function round(value, digits = 4) {
  if (!Number.isFinite(value)) return null;
  return Number(value.toFixed(digits));
}

function lastSnapshotFor(records, turnIndex) {
  const all = [];
  for (const record of records.slice(0, turnIndex + 1)) {
    all.push(...record.facts.availableByEvent);
  }
  return all;
}

export function computeMetrics({ scenario, records, provenanceErrors = [] }) {
  const units = records.flatMap((record) => record.facts.units);
  const unitById = new Map(units.map((unit) => [unit.id, unit]));
  const actions = records.flatMap((record) => record.facts.actions);
  const toolCalls = records.flatMap((record) => record.facts.toolCalls);
  const interruptions = records.flatMap((record) => record.facts.interruptions);

  // Re-ejecución: una llamada (tool + argsHash) repetida DESPUÉS de una
  // interrupción. Es la señal de efecto duplicado, no un simple reintento.
  let reexecuted = 0;
  {
    const seen = new Set();
    let interruptionSeen = false;
    for (const record of records) {
      for (const call of record.facts.toolCalls) {
        const key = `${call.tool}|${call.argsHash}`;
        if (interruptionSeen && seen.has(key)) reexecuted += 1;
        seen.add(key);
      }
      if (record.facts.interruptions.length > 0) interruptionSeen = true;
    }
  }
  const usage = records.reduce(
    (acc, record) => {
      acc.inputTokens += record.usage.inputTokens;
      acc.outputTokens += record.usage.outputTokens;
      acc.cachedTokens += record.usage.cachedTokens;
      acc.costUsd += record.usage.costUsd;
      acc.calls += record.usage.calls;
      return acc;
    },
    { inputTokens: 0, outputTokens: 0, cachedTokens: 0, costUsd: 0, calls: 0 },
  );

  // 1. Recuperación: ¿la evidencia esperada estaba disponible en el contexto?
  const probes = (scenario.probes ?? []).map((probe) => {
    const turnIndex = Number.isInteger(probe.turnIndex)
      ? probe.turnIndex
      : records.findIndex((record) => record.turnId === probe.atTurn);
    const snapshots = lastSnapshotFor(records, turnIndex < 0 ? records.length - 1 : turnIndex);
    const hit = snapshots.some((snapshot) => snapshot.ids.includes(probe.expectedUnitId));
    return { ...probe, hit };
  });
  const retrievalHits = probes.filter((probe) => probe.hit).length;

  // 2. Continuidad
  const decisions = units.filter((unit) => unit.kind === 'decision');
  const decisionsBeforeInterruption = decisions.filter((unit) => {
    if (interruptions.length === 0) return false;
    const firstInterruption = interruptions[0].at;
    return Date.parse(unit.temporality.recordedAt) <= Date.parse(firstInterruption);
  });
  const postResumeSnapshots = records
    .slice(1)
    .flatMap((record) => record.facts.availableByEvent);
  const preserved = decisionsBeforeInterruption.filter((unit) =>
    postResumeSnapshots.some((snapshot) => snapshot.ids.includes(unit.id)),
  );

  // 3. Objetivos
  const items = scenario.objective?.items ?? [];
  const satisfied = items.filter((item) => {
    const unitsOk = (item.evidenceUnitIds ?? []).every((id) => unitById.has(id));
    const actionsOk = (item.evidenceActions ?? []).every((id) => {
      const action = actions.find((candidate) => candidate.actionId === id && candidate.ok);
      if (!action) return false;
      if (!item.requiresFreshness) return true;
      const unit = unitById.get(action.usesUnitId);
      return unit ? isValidAt(unit, action.at) : false;
    });
    return unitsOk && actionsOk;
  }).length;

  // 4. Obsolescencia
  const decisionActions = actions.filter((action) => action.usesUnitId);
  const staleActions = decisionActions.filter((action) => {
    const unit = unitById.get(action.usesUnitId);
    if (!unit) return true;
    return !isValidAt(unit, action.at);
  });

  // Delegación
  const delegations = records.flatMap((record) => record.facts.delegations);
  const completedDelegations = delegations.filter(
    (delegation) => delegation.type === 'delegation.completed' && delegation.ok,
  );
  const delegatedInputTokens = completedDelegations.reduce(
    (total, delegation) => total + (delegation.inputTokens ?? 0),
    0,
  );
  const delegatedOutputTokens = completedDelegations.reduce(
    (total, delegation) => total + (delegation.outputTokens ?? 0),
    0,
  );

  // 5. Costo
  const costUsd = round(usage.costUsd, 6);
  const costPerObjective = satisfied > 0 ? round(usage.costUsd / satisfied, 6) : null;

  // 6. Contexto
  const budgets = records.map((record) => record.budget.config.turnInputBudgetTokens);
  const reconciliations = records.flatMap((record) => record.breakdown.reconciliations);
  const maxPrompt = Math.max(
    0,
    ...records.flatMap((record) =>
      record.facts.budgetDecisions.map((decision) => decision.estimatedPromptTokens),
    ),
  );
  // El prompt máximo se toma del uso real, no solo de las llamadas con desglose.
  const actualMaxPrompt = Math.max(
    0,
    ...records.flatMap((record) =>
      // `usage.rows` no se persiste; se reconstruye desde las reconciliaciones y
      // el total no basta. Guardamos el máximo por llamada en `facts`.
      record.facts.promptTokensByCall ?? [],
    ),
  );
  const utilization = records.map((record, index) => {
    const limit = budgets[index] || 1;
    return round(record.usage.inputTokens / limit, 4);
  });
  const exhausted = records.flatMap((record) => record.facts.exhausted);
  const exhaustionSteps = exhausted.map((decision) => decision.step);
  const mergedBreakdown = mergeBreakdowns(
    records.flatMap((record) => record.breakdown.byCall.map((call) => call.components)),
  );

  const metrics = {
    scenarioId: scenario.id,
    title: scenario.title,
    knownProblem: scenario.knownProblem,
    turns: records.length,
    retrieval: {
      probes: probes.length,
      hits: retrievalHits,
      availability: probes.length ? round(retrievalHits / probes.length) : null,
      detail: probes.map((probe) => ({ id: probe.id, hit: probe.hit })),
    },
    continuity: {
      interruptions: interruptions.length,
      resumeTurns: Math.max(0, records.length - 1),
      reexecutedToolCalls: reexecuted,
      duplicateEffectRisk: reexecuted > 0,
      decisionsBeforeInterruption: decisionsBeforeInterruption.length,
      decisionsPreserved: preserved.length,
      knowledgePreserved: decisionsBeforeInterruption.length
        ? round(preserved.length / decisionsBeforeInterruption.length)
        : null,
    },
    objectives: {
      total: items.length,
      satisfied,
      completionRate: items.length ? round(satisfied / items.length) : null,
      blocked: items.length - satisfied,
    },
    staleness: {
      decisionActions: decisionActions.length,
      staleActions: staleActions.length,
      staleRate: decisionActions.length ? round(staleActions.length / decisionActions.length) : null,
      unknownUnitUses: decisionActions.filter((action) => !unitById.has(action.usesUnitId)).length,
    },
    cost: {
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      cachedTokens: usage.cachedTokens,
      calls: usage.calls,
      usd: costUsd,
      usdPerObjective: costPerObjective,
      tokensPerObjective: satisfied > 0 ? Math.round(usage.inputTokens / satisfied) : null,
    },
    context: {
      turnInputTokens: usage.inputTokens,
      maxPromptTokens: actualMaxPrompt,
      estimatedMaxPromptTokens: maxPrompt,
      budgetUtilization: utilization.length ? Math.max(...utilization) : null,
      exhaustionEvents: exhausted.length,
      firstExhaustionStep: exhaustionSteps.length ? Math.min(...exhaustionSteps) : null,
      // Cuántas veces se reenvía de media el prompt: 1 = sin repetición.
      repetitionFactor: actualMaxPrompt > 0 ? round(usage.inputTokens / actualMaxPrompt, 4) : null,
      breakdown: mergedBreakdown,
      shares: breakdownShares(mergedBreakdown),
      toolSetTokens: Math.max(
        0,
        ...records.flatMap((record) =>
          record.breakdown.byCall.map((call) => call.components.toolSet ?? 0),
        ),
      ),
    },
    provenance: {
      units: units.length,
      errors: provenanceErrors.length,
      decisions: decisions.length,
      withDerivations: units.filter((unit) => (unit.derivations ?? []).length > 0).length,
    },
    toolCalls: {
      total: toolCalls.length,
      failed: toolCalls.filter((call) => !call.ok).length,
    },
    delegation: {
      started: delegations.filter((delegation) => delegation.type === 'delegation.started').length,
      completed: completedDelegations.length,
      failed: delegations.filter(
        (delegation) => delegation.type === 'delegation.completed' && !delegation.ok,
      ).length,
      maxDepth: delegations.length
        ? Math.max(...delegations.map((delegation) => delegation.depth ?? 0))
        : 0,
      depthViolations: delegations.filter(
        (delegation) => (delegation.depth ?? 0) > 1 && !delegation.ok,
      ).length,
      delegatedInputTokens,
      delegatedOutputTokens,
      familyInputTokens: delegations.length ? usage.inputTokens + delegatedInputTokens : null,
    },
  };

  const checks = (scenario.assertions ?? []).map((assertion) => {
    const observed = readPath(metrics, assertion.metric);
    return {
      ...assertion,
      observed,
      pass: compare(observed, assertion.op, assertion.value),
    };
  });

  return {
    metrics,
    checks,
    reproduced: checks.length > 0 && checks.every((check) => check.pass),
  };
}

function readPath(object, path) {
  return String(path)
    .split('.')
    .reduce((value, key) => (value == null ? undefined : value[key]), object);
}

function compare(observed, op, expected) {
  switch (op) {
    case 'eq':
      return observed === expected;
    case 'gte':
      return Number(observed) >= Number(expected);
    case 'lte':
      return Number(observed) <= Number(expected);
    case 'gt':
      return Number(observed) > Number(expected);
    case 'lt':
      return Number(observed) < Number(expected);
    case 'truthy':
      return Boolean(observed);
    case 'falsy':
      return !observed;
    default:
      throw new TypeError(`Operador de aserción desconocido: ${op}`);
  }
}
