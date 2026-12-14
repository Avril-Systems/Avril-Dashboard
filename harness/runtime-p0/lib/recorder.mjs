/**
 * P0 — Grabador de un turno.
 *
 * Toma una secuencia de eventos declarativa (el "fixture" del escenario) y
 * produce, sin red y sin base de datos:
 *
 *   - traza encadenada (telemetría operacional)
 *   - ledger de uso (tokens, caché, costo)
 *   - decisiones de presupuesto, recalculadas con el `TurnBudget` REAL del repo
 *   - desglose de contexto reconciliado contra el prompt real
 *   - unidades de provenance + validación
 *   - cadena de auditoría metadata-only
 *   - hechos observados para métricas
 *
 * Reutiliza `src/modules/memory/budget.ts`, `config.ts` y `cost.ts` en vez de
 * reimplementar presupuesto, estimación o costo.
 */
import { readMemoryConfig } from '../../../src/modules/memory/config.ts';
import { TurnBudget, withAuthorizedTurnBudget } from '../../../src/modules/memory/budget.ts';
import { buildTrace } from './trace.mjs';
import { buildAudit } from './audit.mjs';
import {
  breakdownShares,
  mergeBreakdowns,
  normalizeBreakdown,
  reconcile,
  sumBreakdown,
} from './breakdown.mjs';
import { makeUnit } from './provenance.mjs';
import { summarizeUsage, usageRow } from './usage.mjs';

export function budgetConfigFor(authorizedTokens) {
  const base = readMemoryConfig({});
  return withAuthorizedTurnBudget(base, authorizedTokens);
}

/**
 * @param {object} turn
 * @param {string} turn.turnId
 * @param {string} [turn.variantId]
 * @param {string} turn.startedAt
 * @param {number} [turn.authorizedTokens]
 * @param {Array} turn.events
 * @param {object} scenario
 */
export function recordTurn({ turn, scenario }) {
  if (!Array.isArray(turn.events) || turn.events.length === 0) {
    throw new TypeError(`Turno sin eventos: ${turn.turnId}`);
  }

  const trace = buildTrace({
    turnId: turn.turnId,
    scenarioId: scenario.id,
    variantId: scenario.variantId ?? turn.variantId,
    startedAt: turn.startedAt,
    events: turn.events,
  });

  const config = budgetConfigFor(turn.authorizedTokens ?? scenario.budget?.authorizedTokens ?? 48_000);
  const budget = new TurnBudget(config);

  const usageRows = [];
  const promptTokensByCall = [];
  const budgetDecisions = [];
  const breakdownByCall = [];
  const reconciliations = [];
  const units = [];
  const toolCalls = [];
  const interruptions = [];
  const delegations = [];
  const actions = [];
  const availableByEvent = [];

  let lastRequest = null;
  let step = 0;
  let stopReason = 'final';
  let failedCode = null;

  for (const event of trace.events) {
    const payload = event.payload ?? {};
    switch (event.type) {
      case 'model.request': {
        step += 1;
        const estimated = Math.max(
          0,
          Math.trunc(payload.estimatedPromptTokens ?? 0),
        );
        const decision = budget.reserve(estimated, { kind: payload.kind ?? 'chat' });
        budgetDecisions.push({
          callId: payload.callId,
          step,
          kind: payload.kind ?? 'chat',
          estimatedPromptTokens: estimated,
          ratio: Number(budget.calibrationRatio.toFixed(4)),
          ok: decision.ok,
          reason: decision.ok ? null : decision.reason,
          spentBefore: budget.inputTokens,
        });
        lastRequest = {
          callId: payload.callId,
          step,
          kind: payload.kind ?? 'chat',
          estimated,
          ok: decision.ok,
        };
        break;
      }
      case 'model.response': {
        const usage = payload.usage ?? {};
        if (lastRequest && lastRequest.callId === payload.callId) {
          budget.record(
            usage.promptTokens ?? 0,
            usage.completionTokens ?? 0,
            lastRequest.estimated,
          );
        }
        promptTokensByCall.push(Math.max(0, Math.trunc(usage.promptTokens ?? 0)));
        usageRows.push(
          usageRow({
            callId: payload.callId,
            step: lastRequest?.step ?? step,
            kind: payload.kind ?? lastRequest?.kind ?? 'chat',
            model: payload.model ?? scenario.model?.id ?? 'unknown',
            usage,
            cachedTokens: payload.cachedTokens,
            pricing: scenario.pricing,
          }),
        );
        break;
      }
      case 'context.assembled': {
        const components = normalizeBreakdown(payload.components);
        breakdownByCall.push({
          callId: payload.callId ?? null,
          step: breakdownByCall.length + 1,
          components,
          sum: sumBreakdown(components),
        });
        if (Array.isArray(payload.availableKnowledgeIds)) {
          availableByEvent.push({
            callId: payload.callId ?? null,
            at: event.at,
            ids: payload.availableKnowledgeIds,
          });
        }
        break;
      }
      case 'tool.completed': {
        toolCalls.push({
          tool: payload.tool,
          kind: payload.kind ?? 'read',
          argsHash: payload.argsHash ?? null,
          resultHash: payload.resultHash ?? null,
          ok: payload.ok !== false,
          step,
          at: event.at,
          afterInterruption: interruptions.length > 0,
        });
        break;
      }
      case 'interruption': {
        interruptions.push({ at: event.at, reason: payload.reason ?? 'unknown', step });
        break;
      }
      case 'delegation.started':
      case 'delegation.completed': {
        delegations.push({
          type: event.type,
          delegationId: payload.delegationId,
          childAgentKey: payload.childAgentKey ?? null,
          budgetTokens: payload.budgetTokens ?? null,
          inputTokens: payload.usage?.promptTokens ?? payload.inputTokens ?? 0,
          outputTokens: payload.usage?.completionTokens ?? payload.outputTokens ?? 0,
          depth: payload.depth ?? 1,
          at: event.at,
          ok: payload.ok !== false,
        });
        break;
      }
      case 'knowledge.recorded': {
        units.push(makeUnit({ ...payload.unit, scope: payload.unit.scope ?? scenario.scope }, { recordedAt: event.at }));
        break;
      }
      case 'action.executed': {
        actions.push({
          actionId: payload.actionId,
          tool: payload.tool,
          usesUnitId: payload.usesUnitId ?? null,
          argsHash: payload.argsHash ?? null,
          resultHash: payload.resultHash ?? null,
          ok: payload.ok !== false,
          at: event.at,
        });
        break;
      }
      case 'turn.completed':
        stopReason = payload.stopReason ?? 'final';
        budget.stop(stopReason);
        break;
      case 'turn.failed':
        failedCode = payload.code ?? 'INTERNAL_ERROR';
        budget.stop('error');
        stopReason = 'error';
        break;
      default:
        break;
    }
  }

  // Reconciliación desglose ↔ prompt real, por llamada.
  for (const breakdown of breakdownByCall) {
    const usage = usageRows.find((row) => row.callId === breakdown.callId);
    if (!usage) continue;
    reconciliations.push({
      callId: breakdown.callId,
      ...reconcile(breakdown.components, usage.promptTokens),
    });
  }

  const mergedBreakdown = mergeBreakdowns(breakdownByCall.map((item) => item.components));
  const audit = buildAudit({ trace, actor: scenario.actor });

  return {
    scenarioId: scenario.id,
    variantId: scenario.variantId ?? null,
    turnId: turn.turnId,
    facts: {
      steps: step,
      stopReason,
      failedCode,
      toolCalls,
      interruptions,
      delegations,
      actions,
      units,
      availableByEvent,
      budgetDecisions,
      promptTokensByCall,
      exhausted: budgetDecisions.filter((decision) => !decision.ok),
      reexecuted:
        toolCalls.filter((call) =>
          toolCalls.some(
            (other) =>
              other !== call &&
              other.tool === call.tool &&
              other.argsHash === call.argsHash &&
              other.step < call.step,
          ),
        ).length,
    },
    trace,
    audit,
    usage: summarizeUsage(usageRows, scenario.pricing),
    budget: {
      config: {
        turnInputBudgetTokens: config.turnInputBudgetTokens,
        turnTotalBudgetTokens: config.turnTotalBudgetTokens,
        maxInferenceTokens: config.maxInferenceTokens,
        synthesisReserveTokens: config.synthesisReserveTokens,
      },
      decisions: budgetDecisions,
      summary: budget.summary(),
    },
    breakdown: {
      byCall: breakdownByCall,
      merged: mergedBreakdown,
      shares: breakdownShares(mergedBreakdown),
      reconciliations,
    },
    provenance: {
      version: 'p0.1',
      // La validación se hace sobre el conjunto del escenario (las unidades
      // pueden derivar de otras registradas en turnos anteriores).
      units,
    },
  };
}
