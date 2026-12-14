/**
 * S5 — Capacidades y coste de los esquemas de tools.
 *
 * Dos variantes del mismo objetivo (escribir un registro con `data_upsert_record`):
 *   - `catalog-textual`: catálogo textual sin tool nativa de escritura; el modelo
 *     pide una tool que no existe y falla. Gasta MENOS tokens y no cumple.
 *   - `native-tools`: 9 tools base + `load_tools`; descubre la tool, la ejecuta y
 *     cumple. Gasta MÁS tokens.
 *
 * Conclusión que el escenario deja explícita: el ahorro de tokens no es el
 * criterio; la capacidad disponible y el resultado sí.
 *
 * Fuente: docs/AGENT_HARNESS_EVOLUTION.md §1.2 y §5.4 (9 tools base, 1.518 tok;
 * catálogo textual 1.972 tok; 40 tools nativas 6.204 tok).
 */
import { DEMO_ACTOR, DEMO_MODEL, DEMO_SCOPE, ILLUSTRATIVE_PRICING } from './helpers.mjs';

function turnA() {
  return {
    turnId: 'turn-s5-a',
    startedAt: '2026-12-09T11:00:00.000Z',
    events: [
      { type: 'turn.started', payload: { mode: 'operation' } },
      {
        type: 'context.assembled',
        payload: {
          callId: 'c1',
          components: { systemStatic: 3_200, toolSet: 1_972, memorySummary: 400, history: 3_000, userMessage: 40, overhead: 342 },
          availableKnowledgeIds: [],
        },
      },
      { type: 'model.request', payload: { callId: 'c1', kind: 'chat', estimatedPromptTokens: 12_000 } },
      {
        type: 'model.response',
        payload: {
          callId: 'c1',
          usage: { promptTokens: 12_000, completionTokens: 100 },
          toolCalls: [{ name: 'data_upsert_record', argsHash: 'args-upsert' }],
        },
      },
      {
        type: 'tool.requested',
        payload: { callId: 't1', tool: 'data_upsert_record', kind: 'write', argsHash: 'args-upsert' },
      },
      {
        type: 'tool.completed',
        payload: {
          callId: 't1',
          tool: 'data_upsert_record',
          kind: 'write',
          ok: false,
          argsHash: 'args-upsert',
          resultHash: null,
        },
      },
      { type: 'model.request', payload: { callId: 'c2', kind: 'tool_followup', estimatedPromptTokens: 12_500 } },
      {
        type: 'model.response',
        payload: { callId: 'c2', usage: { promptTokens: 12_500, completionTokens: 300 } },
      },
      { type: 'turn.completed', payload: { stopReason: 'final' } },
    ],
  };
}

function turnB() {
  return {
    turnId: 'turn-s5-b',
    startedAt: '2026-12-09T11:05:00.000Z',
    events: [
      { type: 'turn.started', payload: { mode: 'operation' } },
      {
        type: 'context.assembled',
        payload: {
          callId: 'c1',
          components: { systemStatic: 3_200, toolSet: 1_518, memorySummary: 400, history: 3_000, userMessage: 40, overhead: 342 },
          availableKnowledgeIds: [],
        },
      },
      { type: 'model.request', payload: { callId: 'c1', kind: 'chat', estimatedPromptTokens: 12_000 } },
      {
        type: 'model.response',
        payload: {
          callId: 'c1',
          usage: { promptTokens: 12_000, completionTokens: 120 },
          toolCalls: [{ name: 'load_tools', argsHash: 'args-load' }],
        },
      },
      { type: 'tool.requested', payload: { callId: 't1', tool: 'load_tools', kind: 'read', argsHash: 'args-load' } },
      {
        type: 'tool.completed',
        payload: {
          callId: 't1',
          tool: 'load_tools',
          kind: 'read',
          ok: true,
          argsHash: 'args-load',
          resultHash: 'res-load',
          resultTokens: 620,
        },
      },
      { type: 'model.request', payload: { callId: 'c2', kind: 'tool_followup', estimatedPromptTokens: 13_000 } },
      {
        type: 'model.response',
        payload: {
          callId: 'c2',
          usage: { promptTokens: 13_000, completionTokens: 180 },
          toolCalls: [{ name: 'data_upsert_record', argsHash: 'args-upsert' }],
        },
      },
      {
        type: 'tool.requested',
        payload: { callId: 't2', tool: 'data_upsert_record', kind: 'write', argsHash: 'args-upsert' },
      },
      {
        type: 'tool.completed',
        payload: {
          callId: 't2',
          tool: 'data_upsert_record',
          kind: 'write',
          ok: true,
          argsHash: 'args-upsert',
          resultHash: 'res-upsert',
        },
      },
      {
        type: 'action.executed',
        payload: {
          actionId: 'act_upsert',
          tool: 'data_upsert_record',
          argsHash: 'args-upsert',
          resultHash: 'res-upsert',
          ok: true,
        },
      },
      { type: 'turn.completed', payload: { stopReason: 'final' } },
    ],
  };
}

export default {
  id: 's5-capability-discovery',
  title: 'Capacidades: catálogo textual vs tools nativas + load_tools',
  knownProblem: 'capability_discovery',
  evidence: {
    kind: 'reconstructed',
    refs: [
      'docs/AGENT_HARNESS_EVOLUTION.md §1.2 (catálogo único y una tool por inferencia)',
      'docs/AGENT_HARNESS_EVOLUTION.md §5.4 (coste de esquemas: 9 tools 1.518; 40 tools 6.204)',
      'src/modules/agents/toolSelection.ts (MAX_LOADED_TOOLS = 6)',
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
        description: 'Registro escrito con evidencia',
        evidenceActions: ['act_upsert'],
      },
    ],
  },
  variants: [
    {
      id: 'catalog-textual',
      description: 'Catálogo sin la tool de escritura disponible',
      turns: [turnA()],
      assertions: [
        { metric: 'toolCalls.failed', op: 'eq', value: 1 },
        { metric: 'objectives.completionRate', op: 'eq', value: 0 },
        { metric: 'context.toolSetTokens', op: 'eq', value: 1_972 },
        { metric: 'cost.inputTokens', op: 'eq', value: 24_500 },
      ],
    },
    {
      id: 'native-tools',
      description: '9 tools base + load_tools',
      turns: [turnB()],
      assertions: [
        { metric: 'toolCalls.failed', op: 'eq', value: 0 },
        { metric: 'objectives.completionRate', op: 'eq', value: 1 },
        { metric: 'context.toolSetTokens', op: 'eq', value: 1_518 },
        { metric: 'cost.inputTokens', op: 'eq', value: 25_000 },
      ],
    },
  ],
};
