/**
 * S1 — Agotamiento de contexto en un turno multi-tool.
 *
 * Reproduce el caso documentado de MotusDAO: 17.549 tokens en la primera
 * inferencia, 40.640 en el turno completo con 3 llamadas, y una cuarta
 * inferencia de tool bloqueada por la reserva de síntesis (48k).
 *
 * Fuente: docs/AGENT_HARNESS_EVOLUTION.md §0 y §6.3;
 *         docs/I02_ROOTROUTER_EXPERIMENT.md §3.1 (coste del loop).
 *
 * Los números de prompt y uso son los documentados; el desglose por componente
 * es la reconstrucción publicada en §0. Se marca como `reconstructed`.
 */
import { DEMO_ACTOR, DEMO_MODEL, DEMO_SCOPE, ILLUSTRATIVE_PRICING, knowledge } from './helpers.mjs';

const STARTED = '2026-12-05T08:34:00.000Z';

export default {
  id: 's1-context-exhaustion',
  title: 'Agotamiento de contexto en turno multi-tool',
  knownProblem: 'context_exhaustion',
  evidence: {
    kind: 'reconstructed',
    refs: [
      'docs/AGENT_HARNESS_EVOLUTION.md §0 (verificación MotusDAO)',
      'docs/AGENT_HARNESS_EVOLUTION.md §6.3 (composición del prompt)',
      'docs/I02_ROOTROUTER_EXPERIMENT.md §3.1 (coste del loop)',
    ],
  },
  actor: DEMO_ACTOR,
  scope: DEMO_SCOPE,
  model: DEMO_MODEL,
  pricing: ILLUSTRATIVE_PRICING,
  budget: { authorizedTokens: 48_000 },
  objective: {
    items: [
      { id: 'o1', description: 'Actividad consultada con resultado real', evidenceUnitIds: ['ku_activity_result'] },
      { id: 'o2', description: 'Extensión invocada con resultado real', evidenceUnitIds: ['ku_extension_result'] },
      { id: 'o3', description: 'Síntesis final anclada a ambos resultados', evidenceUnitIds: ['ku_summary'] },
    ],
  },
  probes: [
    { id: 'q1', query: '¿qué dice el Blueprint?', expectedUnitId: 'ku_blueprint', atTurn: 'turn-s1-1' },
  ],
  assertions: [
    { metric: 'cost.inputTokens', op: 'eq', value: 40640 },
    { metric: 'cost.calls', op: 'eq', value: 3 },
    { metric: 'context.exhaustionEvents', op: 'eq', value: 1 },
    { metric: 'context.firstExhaustionStep', op: 'eq', value: 3 },
    { metric: 'context.repetitionFactor', op: 'gte', value: 2 },
    { metric: 'context.budgetUtilization', op: 'gte', value: 0.75 },
    { metric: 'provenance.errors', op: 'eq', value: 0 },
    { metric: 'objectives.completionRate', op: 'eq', value: 1 },
  ],
  turns: [
    {
      turnId: 'turn-s1-1',
      startedAt: STARTED,
      events: [
        {
          type: 'turn.started',
          payload: { mode: 'operation', model: DEMO_MODEL, turnInputBudgetTokens: 48_000 },
        },
        {
          type: 'context.assembled',
          payload: {
            callId: 'c1',
            components: {
              systemStatic: 3_373,
              toolSet: 1_518,
              workspaceState: 0,
              checkpoint: 0,
              memorySummary: 506,
              history: 9_397,
              observations: 0,
              userMessage: 29,
              overhead: 700,
            },
            availableKnowledgeIds: ['ku_blueprint'],
          },
        },
        { type: 'model.request', payload: { callId: 'c1', kind: 'chat', estimatedPromptTokens: 17_549 } },
        {
          type: 'model.response',
          payload: {
            callId: 'c1',
            usage: { promptTokens: 17_549, completionTokens: 269, cachedTokens: 1_536 },
            finishReason: 'tool_calls',
            toolCalls: [{ name: 'get_activity_result', argsHash: 'args-activity' }],
          },
        },
        {
          type: 'tool.requested',
          payload: { callId: 't1', tool: 'get_activity_result', kind: 'read', argsHash: 'args-activity' },
        },
        {
          type: 'tool.completed',
          payload: {
            callId: 't1',
            tool: 'get_activity_result',
            kind: 'read',
            ok: true,
            argsHash: 'args-activity',
            resultHash: 'res-activity',
            resultTokens: 346,
          },
        },
        {
          type: 'knowledge.recorded',
          payload: {
            unit: knowledge({
              id: 'ku_activity_result',
              kind: 'tool_result',
              label: 'Resultado de actividad (incident_triage)',
              content: 'incident_triage: 12 tickets triaged; 3 escalated; artifact ref act_mxa9',
              origin: { type: 'tool', ref: 't1' },
              authorship: { actorId: DEMO_ACTOR, agentKey: 'support' },
              evidence: [{ kind: 'tool_call', ref: 'agentToolCalls:t1' }],
              derivations: [],
              trust: 'confirmed',
            }),
          },
        },
        {
          type: 'model.request',
          payload: { callId: 'c2', kind: 'tool_followup', estimatedPromptTokens: 18_200 },
        },
        {
          type: 'model.response',
          payload: {
            callId: 'c2',
            usage: { promptTokens: 20_100, completionTokens: 348, cachedTokens: 1_536 },
            finishReason: 'tool_calls',
            toolCalls: [{ name: 'invoke_extension', argsHash: 'args-exa' }],
          },
        },
        {
          type: 'tool.requested',
          payload: { callId: 't2', tool: 'invoke_extension', kind: 'read', argsHash: 'args-exa' },
        },
        {
          type: 'tool.completed',
          payload: {
            callId: 't2',
            tool: 'invoke_extension',
            kind: 'read',
            ok: true,
            argsHash: 'args-exa',
            resultHash: 'res-exa',
            resultTokens: 299,
          },
        },
        {
          type: 'knowledge.recorded',
          payload: {
            unit: knowledge({
              id: 'ku_extension_result',
              kind: 'tool_result',
              label: 'Resultado de extensión (Exa)',
              content: 'comepsi.mx/directorio-nacional-de-psicologos: 24 perfiles verificados',
              origin: { type: 'external', ref: 'exa:search' },
              authorship: { actorId: DEMO_ACTOR, agentKey: 'prospecting' },
              evidence: [{ kind: 'tool_call', ref: 'agentToolCalls:t2' }],
              derivations: [],
              trust: 'confirmed',
            }),
          },
        },
        {
          type: 'model.request',
          payload: { callId: 'c3', kind: 'tool_followup', estimatedPromptTokens: 18_500 },
        },
        {
          type: 'budget.warning',
          payload: { callId: 'c3', reason: 'turn_budget', action: 'synthesis' },
        },
        {
          type: 'model.request',
          payload: { callId: 'c4', kind: 'synthesis', estimatedPromptTokens: 3_200 },
        },
        {
          type: 'model.response',
          payload: {
            callId: 'c4',
            usage: { promptTokens: 2_991, completionTokens: 400 },
            finishReason: 'stop',
          },
        },
        {
          type: 'knowledge.recorded',
          payload: {
            unit: knowledge({
              id: 'ku_summary',
              kind: 'summary',
              label: 'Síntesis del turno',
              content: 'Resumen: triage 12 tickets (3 escalados) y 24 perfiles verificados; propuesta de campaña.',
              origin: { type: 'agent', ref: 'turn-s1-1' },
              authorship: {
                actorId: DEMO_ACTOR,
                agentKey: 'swarm-strategy',
                model: DEMO_MODEL.id,
                promptVersion: 'agent-prompt@2026-12-05',
              },
              evidence: [
                { kind: 'knowledge_unit', ref: 'ku_activity_result' },
                { kind: 'knowledge_unit', ref: 'ku_extension_result' },
              ],
              derivations: [
                { from: 'ku_activity_result', relation: 'summarizes' },
                { from: 'ku_extension_result', relation: 'summarizes' },
              ],
              trust: 'confirmed',
            }),
          },
        },
        { type: 'budget.exhausted', payload: { callId: 'c3', reason: 'turn_budget' } },
        { type: 'turn.completed', payload: { stopReason: 'final' } },
      ],
    },
  ],
  // Unidades de contexto previas (no producidas en este turno).
  seedUnits: [
    knowledge({
      id: 'ku_blueprint',
      kind: 'fact',
      label: 'Blueprint v10',
      content: 'MotusDAO: identidad, ICP y propuesta de valor confirmados.',
      origin: { type: 'human', ref: 'workspaceBlueprints:v10' },
      authorship: { actorId: 'user:founder' },
      evidence: [{ kind: 'document', ref: 'workspaceBlueprints:v10' }],
      derivations: [],
      trust: 'confirmed',
    }),
  ],
};
