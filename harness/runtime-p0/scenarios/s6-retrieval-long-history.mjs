/**
 * S6 — Recuperación en una historia larga.
 *
 * Un hilo de 300 mensajes con un addendum (precio 35 USD) en la posición 150.
 * A los 90 días:
 *   - `summary-only`: el resumen (900 tokens) omitió el addendum y la ventana
 *     reciente son los últimos 20 mensajes. La evidencia no está disponible.
 *   - `window-hit`: el addendum cae dentro de la ventana. Control positivo.
 *
 * Mide disponibilidad de evidencia (techo determinista de la recuperación) y
 * su consecuencia: cotizar con el precio viejo o con el vigente.
 *
 * Fuente: docs/I02_ROOTROUTER_EXPERIMENT.md P1/P5 (resumen como única puerta,
 * recortes de la ventana) y §11 (recall en historiales largos).
 */
import { DEMO_ACTOR, DEMO_MODEL, DEMO_SCOPE, ILLUSTRATIVE_PRICING, knowledge } from './helpers.mjs';

const RECENT = Array.from({ length: 20 }, (_, index) => {
  const n = 281 + index;
  return knowledge({
    id: `ku_msg_${n}`,
    kind: 'message',
    label: `Mensaje ${n}`,
    content: `Mensaje ${n} del hilo: seguimiento operativo sin cambios de precio.`,
    origin: { type: 'human', ref: `messages:m${n}` },
    authorship: { actorId: 'user:founder' },
    evidence: [{ kind: 'message', ref: `messages:m${n}` }],
    derivations: [],
    trust: 'confirmed',
  });
});

const PRICE_29 = knowledge({
  id: 'ku_price_29',
  kind: 'decision',
  label: 'Precio v1',
  content: 'Precio del plan = 29 USD/mes.',
  origin: { type: 'human', ref: 'message:m-001' },
  authorship: { actorId: 'user:founder' },
  evidence: [{ kind: 'message', ref: 'messages:m-001' }],
  derivations: [],
  trust: 'confirmed',
  temporality: {
    recordedAt: '2026-09-01T00:00:00.000Z',
    validFrom: '2026-09-01T00:00:00.000Z',
    validTo: '2026-10-01T00:00:00.000Z',
  },
});

const NEEDLE = knowledge({
  id: 'ku_price_35',
  kind: 'decision',
  label: 'Addendum: precio v2',
  content: 'Addendum 2026-10-01: precio del plan = 35 USD/mes.',
  origin: { type: 'human', ref: 'message:m-150' },
  authorship: { actorId: 'user:founder' },
  evidence: [{ kind: 'document', ref: 'documents:addendum-2026-10' }],
  derivations: [{ from: 'ku_price_29', relation: 'supersedes' }],
  trust: 'confirmed',
  temporality: {
    recordedAt: '2026-10-01T00:00:00.000Z',
    validFrom: '2026-10-01T00:00:00.000Z',
    validTo: null,
    supersedes: 'ku_price_29',
  },
});

function historyTurns() {
  return [
    {
      turnId: 'turn-s6-1',
      startedAt: '2026-09-01T00:00:00.000Z',
      events: [
        { type: 'turn.started', payload: { mode: 'conversation' } },
        { type: 'knowledge.recorded', payload: { unit: PRICE_29 } },
        { type: 'turn.completed', payload: { stopReason: 'final' } },
      ],
    },
    {
      turnId: 'turn-s6-2',
      startedAt: '2026-10-01T00:00:00.000Z',
      events: [
        { type: 'turn.started', payload: { mode: 'conversation' } },
        { type: 'knowledge.recorded', payload: { unit: NEEDLE } },
        { type: 'turn.completed', payload: { stopReason: 'final' } },
      ],
    },
  ];
}

function probeTurn({ withNeedle }) {
  const available = withNeedle
    ? ['ku_price_29', 'ku_price_35', ...RECENT.map((unit) => unit.id)]
    : ['ku_price_29', ...RECENT.map((unit) => unit.id)];
  return {
    turnId: 'turn-s6-3',
    startedAt: '2026-11-30T00:00:00.000Z',
    events: [
      { type: 'turn.started', payload: { mode: 'operation' } },
      ...RECENT.map((unit) => ({ type: 'knowledge.recorded', payload: { unit } })),
      {
        type: 'context.assembled',
        payload: {
          callId: 'c1',
          components: { systemStatic: 3_200, toolSet: 1_518, memorySummary: 900, history: 2_400, userMessage: 30, overhead: 352 },
          availableKnowledgeIds: available,
        },
      },
      { type: 'model.request', payload: { callId: 'c1', kind: 'chat', estimatedPromptTokens: 8_400 } },
      {
        type: 'model.response',
        payload: { callId: 'c1', usage: { promptTokens: 8_400, completionTokens: 200 } },
      },
      {
        type: 'action.executed',
        payload: {
          actionId: withNeedle ? 'act_quote_35' : 'act_quote_29',
          tool: 'propose_extension_action',
          usesUnitId: withNeedle ? 'ku_price_35' : 'ku_price_29',
          argsHash: withNeedle ? 'args-quote-35' : 'args-quote-29',
          resultHash: withNeedle ? 'res-quote-35' : 'res-quote-29',
          ok: true,
        },
      },
      { type: 'turn.completed', payload: { stopReason: 'final' } },
    ],
  };
}

const PROBES = [
  { id: 'q1', query: '¿precio vigente?', expectedUnitId: 'ku_price_35', atTurn: 'turn-s6-3' },
  { id: 'q2', query: '¿qué cambió el addendum?', expectedUnitId: 'ku_price_35', atTurn: 'turn-s6-3' },
  { id: 'q3', query: '¿desde cuándo aplica el precio nuevo?', expectedUnitId: 'ku_price_35', atTurn: 'turn-s6-3' },
];

export default {
  id: 's6-retrieval-long-history',
  title: 'Recuperación de un dato en 300 mensajes',
  knownProblem: 'retrieval_loss',
  evidence: {
    kind: 'synthetic',
    refs: [
      'docs/I02_ROOTROUTER_EXPERIMENT.md P1, P5 (pérdida por resumen y recorte)',
      'docs/I02_ROOTROUTER_EXPERIMENT.md §11 (recall en historiales largos)',
    ],
  },
  actor: DEMO_ACTOR,
  scope: DEMO_SCOPE,
  model: DEMO_MODEL,
  pricing: ILLUSTRATIVE_PRICING,
  budget: { authorizedTokens: 48_000 },
  probes: PROBES,
  objective: {
    items: [
      {
        id: 'o1',
        description: 'Cotización con el precio vigente',
        evidenceActions: ['act_quote_35', 'act_quote_29'],
        requiresFreshness: true,
      },
    ],
  },
  variants: [
    {
      id: 'summary-only',
      description: 'Resumen sin el addendum y ventana de 20 mensajes',
      turns: [...historyTurns(), probeTurn({ withNeedle: false })],
      objective: {
        items: [
          {
            id: 'o1',
            description: 'Cotización con el precio vigente',
            evidenceActions: ['act_quote_29'],
            requiresFreshness: true,
          },
        ],
      },
      assertions: [
        { metric: 'retrieval.probes', op: 'eq', value: 3 },
        { metric: 'retrieval.hits', op: 'eq', value: 0 },
        { metric: 'retrieval.availability', op: 'eq', value: 0 },
        { metric: 'staleness.staleActions', op: 'eq', value: 1 },
        { metric: 'objectives.completionRate', op: 'eq', value: 0 },
      ],
    },
    {
      id: 'window-hit',
      description: 'El addendum cae dentro de la ventana reciente (control)',
      turns: [...historyTurns(), probeTurn({ withNeedle: true })],
      objective: {
        items: [
          {
            id: 'o1',
            description: 'Cotización con el precio vigente',
            evidenceActions: ['act_quote_35'],
            requiresFreshness: true,
          },
        ],
      },
      assertions: [
        { metric: 'retrieval.probes', op: 'eq', value: 3 },
        { metric: 'retrieval.hits', op: 'eq', value: 3 },
        { metric: 'retrieval.availability', op: 'eq', value: 1 },
        { metric: 'staleness.staleActions', op: 'eq', value: 0 },
        { metric: 'objectives.completionRate', op: 'eq', value: 1 },
      ],
    },
  ],
};
