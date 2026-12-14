/**
 * S4 — Delegación: presupuesto de la familia y profundidad.
 *
 * El padre gasta 20k, delega un hijo que gasta 30k y al volver gasta 10k más.
 * El presupuesto del padre (48k) no incluye el gasto del hijo: la familia suma
 * 60k sin que salte ningún agotamiento. Además el hijo intenta delegar
 * (profundidad 2), que debe rechazarse.
 *
 * Fuente: docs/P3_MULTI_AGENT_EXECUTION.md §4 (global 96k, hijo 48k, profundidad 1)
 *         y §9 (límites deliberados).
 */
import { DEMO_ACTOR, DEMO_MODEL, DEMO_SCOPE, ILLUSTRATIVE_PRICING, knowledge } from './helpers.mjs';

const CHILD_RESULT = knowledge({
  id: 'ku_prospect_result',
  kind: 'tool_result',
  label: 'Resultado del hijo (prospecting)',
  content: '24 perfiles verificados en comepsi.mx; 3 con señal técnica.',
  origin: { type: 'agent', ref: 'delegation:d1' },
  authorship: { actorId: DEMO_ACTOR, agentKey: 'prospecting' },
  evidence: [{ kind: 'tool_call', ref: 'agentToolCalls:child-1' }],
  derivations: [],
  trust: 'confirmed',
});

export default {
  id: 's4-delegation-budget',
  title: 'Delegación: presupuesto de familia y profundidad',
  knownProblem: 'delegation_budget',
  evidence: {
    kind: 'reconstructed',
    refs: [
      'docs/P3_MULTI_AGENT_EXECUTION.md §4 (presupuestos por delegación)',
      'docs/P3_MULTI_AGENT_EXECUTION.md §9 (profundidad máxima 1)',
    ],
  },
  actor: DEMO_ACTOR,
  scope: DEMO_SCOPE,
  model: DEMO_MODEL,
  pricing: ILLUSTRATIVE_PRICING,
  budget: { authorizedTokens: 48_000, globalDelegationTokens: 96_000 },
  objective: {
    items: [
      { id: 'o1', description: 'Resultado del especialista integrado', evidenceUnitIds: ['ku_prospect_result'] },
    ],
  },
  assertions: [
    { metric: 'delegation.delegatedInputTokens', op: 'eq', value: 30_000 },
    { metric: 'delegation.familyInputTokens', op: 'eq', value: 60_000 },
    { metric: 'delegation.maxDepth', op: 'eq', value: 2 },
    { metric: 'delegation.depthViolations', op: 'eq', value: 1 },
    { metric: 'cost.inputTokens', op: 'eq', value: 30_000 },
    { metric: 'context.exhaustionEvents', op: 'eq', value: 0 },
    { metric: 'objectives.completionRate', op: 'eq', value: 1 },
  ],
  turns: [
    {
      turnId: 'turn-s4-parent',
      startedAt: '2026-12-08T10:00:00.000Z',
      events: [
        { type: 'turn.started', payload: { mode: 'operation' } },
        {
          type: 'context.assembled',
          payload: {
            callId: 'c1',
            components: { systemStatic: 3_200, toolSet: 1_518, memorySummary: 500, history: 4_000, userMessage: 40, overhead: 342 },
            availableKnowledgeIds: [],
          },
        },
        { type: 'model.request', payload: { callId: 'c1', kind: 'chat', estimatedPromptTokens: 20_000 } },
        {
          type: 'model.response',
          payload: {
            callId: 'c1',
            usage: { promptTokens: 20_000, completionTokens: 500 },
            toolCalls: [{ name: 'delegate_to_agent', argsHash: 'args-delegate' }],
          },
        },
        {
          type: 'delegation.started',
          payload: { delegationId: 'd1', childAgentKey: 'prospecting', budgetTokens: 48_000, depth: 1 },
        },
        {
          type: 'delegation.completed',
          payload: {
            delegationId: 'd1',
            childAgentKey: 'prospecting',
            depth: 1,
            ok: true,
            inputTokens: 30_000,
            outputTokens: 1_200,
          },
        },
        {
          type: 'delegation.started',
          payload: { delegationId: 'd1-child', childAgentKey: 'b2b', budgetTokens: 48_000, depth: 2 },
        },
        {
          type: 'delegation.completed',
          payload: { delegationId: 'd1-child', childAgentKey: 'b2b', depth: 2, ok: false },
        },
        { type: 'knowledge.recorded', payload: { unit: CHILD_RESULT } },
        { type: 'model.request', payload: { callId: 'c2', kind: 'synthesis', estimatedPromptTokens: 10_000 } },
        {
          type: 'model.response',
          payload: { callId: 'c2', usage: { promptTokens: 10_000, completionTokens: 300 } },
        },
        { type: 'turn.completed', payload: { stopReason: 'final' } },
      ],
    },
  ],
};
