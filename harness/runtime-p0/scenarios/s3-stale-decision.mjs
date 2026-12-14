/**
 * S3 — Uso de información obsoleta.
 *
 * Una decisión (precio 29 USD) se supersede con otra (35 USD) a los 30 días.
 * Sesenta días después, el contexto disponible sigue siendo la decisión vieja
 * (porque el resumen no conserva la nueva): el agente cotiza con 29.
 *
 * Mide tres cosas a la vez:
 *   - obsolescencia (acción sobre unidad no vigente),
 *   - recuperación (la unidad vigente no estaba disponible),
 *   - cumplimiento del objetivo (la cotización no es aceptable).
 *
 * Fuente: docs/I02_ROOTROUTER_EXPERIMENT.md P1–P3 y §7 (resumen como dato no
 * confiable); esquema bitemporal propuesto en 03-arquitectura-objetivo.md §4.4.
 */
import { DEMO_ACTOR, DEMO_MODEL, DEMO_SCOPE, ILLUSTRATIVE_PRICING, knowledge } from './helpers.mjs';

const D1 = knowledge({
  id: 'ku_price_29',
  kind: 'decision',
  label: 'Precio del plan (v1)',
  content: 'Decisión 2026-09-01: precio del plan = 29 USD/mes.',
  origin: { type: 'human', ref: 'message:2026-09-01-pricing' },
  authorship: { actorId: 'user:founder' },
  evidence: [{ kind: 'message', ref: 'messages:m-0901' }],
  derivations: [],
  trust: 'confirmed',
  temporality: {
    recordedAt: '2026-09-01T10:00:00.000Z',
    validFrom: '2026-09-01T00:00:00.000Z',
    validTo: '2026-10-01T00:00:00.000Z',
  },
});

const D2 = knowledge({
  id: 'ku_price_35',
  kind: 'decision',
  label: 'Precio del plan (v2)',
  content: 'Decisión 2026-10-01: precio del plan = 35 USD/mes; reemplaza la v1.',
  origin: { type: 'human', ref: 'message:2026-10-01-pricing' },
  authorship: { actorId: 'user:founder' },
  evidence: [{ kind: 'message', ref: 'messages:m-1001' }],
  derivations: [{ from: 'ku_price_29', relation: 'supersedes' }],
  trust: 'confirmed',
  temporality: {
    recordedAt: '2026-10-01T10:00:00.000Z',
    validFrom: '2026-10-01T00:00:00.000Z',
    validTo: null,
    supersedes: 'ku_price_29',
  },
});

export default {
  id: 's3-stale-decision',
  title: 'Uso de una decisión derogada',
  knownProblem: 'stale_knowledge',
  evidence: {
    kind: 'synthetic',
    refs: [
      'docs/I02_ROOTROUTER_EXPERIMENT.md P1, P3, §7 (resumen no confiable)',
      'docs/harness-runtime-2.0/03-arquitectura-objetivo.md §4.4 (bitemporalidad)',
    ],
  },
  actor: DEMO_ACTOR,
  scope: DEMO_SCOPE,
  model: DEMO_MODEL,
  pricing: ILLUSTRATIVE_PRICING,
  budget: { authorizedTokens: 48_000 },
  objective: {
    items: [
      {
        id: 'o1',
        description: 'Cotización con el precio vigente',
        evidenceActions: ['act_quote_2026_11'],
        requiresFreshness: true,
      },
    ],
  },
  probes: [
    { id: 'q1', query: '¿precio vigente del plan?', expectedUnitId: 'ku_price_35', atTurn: 'turn-s3-3' },
  ],
  assertions: [
    { metric: 'staleness.staleActions', op: 'eq', value: 1 },
    { metric: 'staleness.decisionActions', op: 'eq', value: 1 },
    { metric: 'retrieval.availability', op: 'eq', value: 0 },
    { metric: 'objectives.completionRate', op: 'eq', value: 0 },
    { metric: 'provenance.errors', op: 'eq', value: 0 },
  ],
  turns: [
    {
      turnId: 'turn-s3-1',
      startedAt: '2026-09-01T10:00:00.000Z',
      events: [
        { type: 'turn.started', payload: { mode: 'conversation' } },
        { type: 'knowledge.recorded', payload: { unit: D1 } },
        { type: 'turn.completed', payload: { stopReason: 'final' } },
      ],
    },
    {
      turnId: 'turn-s3-2',
      startedAt: '2026-10-01T10:00:00.000Z',
      events: [
        { type: 'turn.started', payload: { mode: 'conversation' } },
        { type: 'knowledge.recorded', payload: { unit: D2 } },
        { type: 'turn.completed', payload: { stopReason: 'final' } },
      ],
    },
    {
      turnId: 'turn-s3-3',
      startedAt: '2026-11-30T09:00:00.000Z',
      events: [
        { type: 'turn.started', payload: { mode: 'operation' } },
        {
          type: 'context.assembled',
          payload: {
            callId: 'c1',
            components: { systemStatic: 3_200, toolSet: 1_518, memorySummary: 900, history: 2_000, userMessage: 30, overhead: 352 },
            // Solo la decisión vieja llega al contexto (el resumen omitió la nueva).
            availableKnowledgeIds: ['ku_price_29'],
          },
        },
        { type: 'model.request', payload: { callId: 'c1', kind: 'chat', estimatedPromptTokens: 8_000 } },
        {
          type: 'model.response',
          payload: { callId: 'c1', usage: { promptTokens: 8_000, completionTokens: 200 }, finishReason: 'stop' },
        },
        {
          type: 'action.executed',
          payload: {
            actionId: 'act_quote_2026_11',
            tool: 'propose_extension_action',
            usesUnitId: 'ku_price_29',
            argsHash: 'args-quote-29',
            resultHash: 'res-quote-29',
            ok: true,
          },
        },
        { type: 'turn.completed', payload: { stopReason: 'final' } },
      ],
    },
  ],
};
