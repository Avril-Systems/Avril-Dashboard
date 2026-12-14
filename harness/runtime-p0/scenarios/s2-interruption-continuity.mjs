/**
 * S2 — Continuidad después de una interrupción.
 *
 * Dos variantes del mismo trabajo:
 *   - `checkpoint-missed`: el worker muere después de ejecutar la tool y antes
 *     de persistir el checkpoint. Al reanudar no hay estado: se repite la tool
 *     (riesgo de efecto duplicado) y se pierde la decisión registrada.
 *   - `checkpoint-ok`: el checkpoint se escribe antes de la interrupción; al
 *     reanudar no se repite nada y la decisión sigue disponible.
 *
 * Fuente: docs/P3_MULTI_AGENT_EXECUTION.md §6; docs/WORKER_REACTIVE.md §2-3;
 *         docs/AGENT_HARNESS_EVOLUTION.md §0 (caso MotusDAO B).
 */
import { DEMO_ACTOR, DEMO_MODEL, DEMO_SCOPE, ILLUSTRATIVE_PRICING, knowledge } from './helpers.mjs';

const SCOPE_UNIT = knowledge({
  id: 'ku_scope_decision',
  kind: 'decision',
  label: 'Decisión de alcance del turno',
  content: 'Alcance: auditar Blueprint y proponer campaña para MotusDAO; sin publicar.',
  origin: { type: 'human', ref: 'message:turn-s2-a-user' },
  authorship: { actorId: 'user:founder' },
  evidence: [{ kind: 'message', ref: 'messages:s2-user' }],
  derivations: [],
  trust: 'confirmed',
  temporality: {
    recordedAt: '2026-12-06T09:00:07.000Z',
    validFrom: '2026-12-06T09:00:07.000Z',
    validTo: null,
  },
});

const BLUEPRINT_UNIT = knowledge({
  id: 'ku_blueprint_tool',
  kind: 'tool_result',
  label: 'Blueprint leído',
  content: 'Blueprint v10: identidad, ICP, propuesta de valor.',
  origin: { type: 'tool', ref: 'get_company_blueprint' },
  authorship: { actorId: DEMO_ACTOR, agentKey: 'swarm-strategy' },
  evidence: [{ kind: 'tool_call', ref: 'agentToolCalls:s2-t1' }],
  derivations: [],
  trust: 'confirmed',
  temporality: { recordedAt: '2026-12-06T09:00:06.000Z' },
});

function turnA({ withCheckpoint }) {
  const events = [
    { type: 'turn.started', payload: { mode: 'operation' } },
    {
      type: 'context.assembled',
      payload: {
        callId: 'c1',
        components: { systemStatic: 3_200, toolSet: 1_518, memorySummary: 400, history: 3_500, userMessage: 40, overhead: 342 },
        availableKnowledgeIds: ['ku_scope_decision'],
      },
    },
    { type: 'model.request', payload: { callId: 'c1', kind: 'chat', estimatedPromptTokens: 9_000 } },
    {
      type: 'model.response',
      payload: {
        callId: 'c1',
        usage: { promptTokens: 9_000, completionTokens: 150 },
        toolCalls: [{ name: 'get_company_blueprint', argsHash: 'args-bp' }],
      },
    },
    { type: 'tool.requested', payload: { callId: 't1', tool: 'get_company_blueprint', kind: 'read', argsHash: 'args-bp' } },
    {
      type: 'tool.completed',
      payload: { callId: 't1', tool: 'get_company_blueprint', kind: 'read', ok: true, argsHash: 'args-bp', resultHash: 'res-bp', resultTokens: 800 },
    },
    { type: 'knowledge.recorded', payload: { unit: BLUEPRINT_UNIT } },
    { type: 'knowledge.recorded', payload: { unit: SCOPE_UNIT } },
  ];
  if (withCheckpoint) {
    events.push({
      type: 'checkpoint.written',
      payload: { checkpointId: 'ckpt-s2-1', sequence: 1, completedToolCallIds: ['t1'], pending: [] },
    });
  }
  events.push({ type: 'interruption', payload: { reason: 'worker_lost' } });
  events.push({ type: 'turn.failed', payload: { code: 'INTERRUPTED' } });
  return { turnId: 'turn-s2-a', startedAt: '2026-12-06T09:00:00.000Z', events };
}

function turnB({ withCheckpoint }) {
  const events = [
    { type: 'turn.started', payload: { mode: 'operation', resume: withCheckpoint } },
    {
      type: 'context.assembled',
      payload: {
        callId: 'c1',
        components: { systemStatic: 3_200, toolSet: 1_518, memorySummary: 400, history: 3_500, userMessage: 40, overhead: 342 },
        availableKnowledgeIds: withCheckpoint ? ['ku_scope_decision', 'ku_blueprint_tool'] : [],
      },
    },
    { type: 'model.request', payload: { callId: 'c1', kind: 'chat', estimatedPromptTokens: withCheckpoint ? 5_000 : 9_000 } },
  ];
  if (!withCheckpoint) {
    events.push({
      type: 'model.response',
      payload: {
        callId: 'c1',
        usage: { promptTokens: 9_000, completionTokens: 150 },
        toolCalls: [{ name: 'get_company_blueprint', argsHash: 'args-bp' }],
      },
    });
    events.push({ type: 'tool.requested', payload: { callId: 't1b', tool: 'get_company_blueprint', kind: 'read', argsHash: 'args-bp' } });
    events.push({
      type: 'tool.completed',
      payload: { callId: 't1b', tool: 'get_company_blueprint', kind: 'read', ok: true, argsHash: 'args-bp', resultHash: 'res-bp', resultTokens: 800 },
    });
    events.push({ type: 'model.request', payload: { callId: 'c2', kind: 'synthesis', estimatedPromptTokens: 6_000 } });
    events.push({ type: 'model.response', payload: { callId: 'c2', usage: { promptTokens: 6_000, completionTokens: 200 } } });
  } else {
    events.push({ type: 'model.response', payload: { callId: 'c1', usage: { promptTokens: 5_000, completionTokens: 300 } } });
  }
  events.push({ type: 'turn.completed', payload: { stopReason: 'final' } });
  return { turnId: 'turn-s2-b', startedAt: '2026-12-06T09:05:00.000Z', events };
}

export default {
  id: 's2-interruption-continuity',
  title: 'Continuidad después de una interrupción',
  knownProblem: 'interruption_continuity',
  evidence: {
    kind: 'reconstructed',
    refs: [
      'docs/P3_MULTI_AGENT_EXECUTION.md §6 (checkpoints por run)',
      'docs/WORKER_REACTIVE.md §2-3 (lease y recuperación)',
      'docs/AGENT_HARNESS_EVOLUTION.md §0 (caso MotusDAO B: continuar no repite tools)',
    ],
  },
  actor: DEMO_ACTOR,
  scope: DEMO_SCOPE,
  model: DEMO_MODEL,
  pricing: ILLUSTRATIVE_PRICING,
  budget: { authorizedTokens: 48_000 },
  objective: {
    items: [{ id: 'o1', description: 'Blueprint disponible tras reanudar', evidenceUnitIds: ['ku_blueprint_tool'] }],
  },
  variants: [
    {
      id: 'checkpoint-missed',
      description: 'Interrupción antes de persistir el checkpoint',
      turns: [turnA({ withCheckpoint: false }), turnB({ withCheckpoint: false })],
      assertions: [
        { metric: 'continuity.interruptions', op: 'eq', value: 1 },
        { metric: 'continuity.reexecutedToolCalls', op: 'eq', value: 1 },
        { metric: 'continuity.duplicateEffectRisk', op: 'truthy', value: true },
        { metric: 'continuity.knowledgePreserved', op: 'eq', value: 0 },
      ],
    },
    {
      id: 'checkpoint-ok',
      description: 'Checkpoint persistido antes de la interrupción',
      turns: [turnA({ withCheckpoint: true }), turnB({ withCheckpoint: true })],
      assertions: [
        { metric: 'continuity.interruptions', op: 'eq', value: 1 },
        { metric: 'continuity.reexecutedToolCalls', op: 'eq', value: 0 },
        { metric: 'continuity.duplicateEffectRisk', op: 'falsy', value: false },
        { metric: 'continuity.knowledgePreserved', op: 'eq', value: 1 },
      ],
    },
  ],
};
