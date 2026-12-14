import test from 'node:test';
import assert from 'node:assert/strict';

import { createConvexStore } from '../src/adapters/convexStore.ts';

const SCOPE = { organizationId: 'org_c', sessionId: 'sess_c', agentKey: 'agent_c' };

function fakeDeps(overrides = {}) {
  const calls = { sendMessage: [], sendAgentMessage: [], toolCalls: [], usage: [], checkpoints: [], events: [] };
  const deps = {
    calls,
    async getOrCreateAgentChat(input) {
      calls.chat = input;
      return { chatId: 'chat_1' };
    },
    async getChatMemory() {
      return { summary: 'resumen', summaryTokens: 12, summaryCursor: 'c1' };
    },
    async listRecentMessages() {
      return [
        { _id: 'm1', authorType: 'human', authorId: 'u', content: 'hola', createdAt: '2026-01-01T00:00:00.000Z' },
        { _id: 'm2', authorType: 'agent', authorId: 'AvrilAgent', content: 'respuesta', createdAt: '2026-01-01T00:00:01.000Z' },
      ];
    },
    async sendMessage(input) {
      calls.sendMessage.push(input);
      return { id: 'x' };
    },
    async sendAgentMessage(input) {
      calls.sendAgentMessage.push(input);
      return { id: 'y' };
    },
    async recordAgentToolCall(input) {
      calls.toolCalls.push(input);
      return 'tc';
    },
    async recordInferenceUsage(input) {
      calls.usage.push(input);
      return 'usage';
    },
    async createAgentCheckpoint(input) {
      calls.checkpoints.push(input);
      return 'ckpt_1';
    },
    async createAgentToolProposal() {
      return { proposalId: 'prop_1' };
    },
    async claimAgentToolProposal() {
      return { ok: true, token: 'tok', proposal: { tool: 'read_x', args: { a: 1 }, summary: 's' } };
    },
    async appendOrchestrationEvent(input) {
      calls.events.push(input);
      return null;
    },
    async reserveAgentMissionTurn() {
      return { ok: true, available: 1000 };
    },
    async releaseAgentMissionTurn() {
      return { ok: true };
    },
    async recordAgentMissionUsage() {
      return { ok: true };
    },
    ...overrides,
  };
  return deps;
}

test('Convex adapter: sesión, mensajes y memoria usan los wrappers reales', async () => {
  const deps = fakeDeps();
  const store = createConvexStore(deps);
  const session = await store.getSession(SCOPE);
  assert.equal(session.summary, 'resumen');
  assert.equal(deps.calls.chat.sessionId, 'sess_c');

  const rows = await store.listMessages(SCOPE, { limit: 10 });
  assert.deepEqual(rows.map((row) => row.role), ['user', 'assistant']);

  await store.appendMessage({ scope: SCOPE, role: 'user', content: 'hola', createdAt: '2026-01-01T00:00:00.000Z' });
  await store.appendMessage({ scope: SCOPE, role: 'assistant', content: 'ok', createdAt: '2026-01-01T00:00:01.000Z' });
  await store.appendMessage({ scope: SCOPE, role: 'tool', content: 'obs', createdAt: '2026-01-01T00:00:02.000Z', toolCallId: 'c1' });
  assert.equal(deps.calls.sendMessage.length, 1);
  assert.equal(deps.calls.sendAgentMessage.length, 2);
  assert.equal(deps.calls.sendAgentMessage[1].meta.role, 'tool');
});

test('Convex adapter: checkpoints, tool calls y uso se delegan con turnId', async () => {
  const deps = fakeDeps();
  const store = createConvexStore(deps);
  const checkpoint = await store.writeCheckpoint({
    scope: SCOPE,
    checkpoint: {
      turnId: 'turn_9',
      sequence: 2,
      status: 'running',
      completedToolCallIds: ['call_1'],
      pending: [],
      nextSteps: ['continuar'],
      lastError: null,
      modelStateRef: null,
    },
  });
  assert.equal(checkpoint.checkpointId, 'ckpt_1');
  assert.equal(deps.calls.checkpoints[0].chatId, 'chat_1');
  assert.equal(deps.calls.checkpoints[0].turnId, 'turn_9');

  await store.recordToolCall({
    scope: SCOPE,
    record: { turnId: 'turn_9', callId: 'call_1', tool: 'read', argsHash: 'a', ok: true, resultHash: 'r' },
  });
  await store.recordUsage({
    scope: SCOPE,
    usage: { callId: 's1', turnId: 'turn_9', step: 1, kind: 'chat', model: 'm', provider: 'p', promptTokens: 10, completionTokens: 2, cachedTokens: 0, totalTokens: 12, costUsd: 0 },
  });
  assert.equal(deps.calls.toolCalls[0].tool, 'read');
  assert.equal(deps.calls.usage[0].turnId, 'turn_9');
  assert.equal(deps.calls.usage[0].chatId, 'chat_1');
  assert.equal(deps.calls.usage[0].ok, true);
  assert.equal(typeof deps.calls.usage[0].latencyMs, 'number');
});

test('Convex adapter: reserva de misión y propuestas', async () => {
  const deps = fakeDeps();
  const store = createConvexStore(deps);
  const reservation = await store.reserveBudget({
    scope: SCOPE,
    missionId: 'mission_1',
    estimatedTokens: 1000,
    idempotencyKey: 'turn_9',
  });
  assert.equal(reservation.ok, true);
  await store.settleBudget({
    scope: SCOPE,
    settlement: { reservationId: reservation.reservationId, actualTokens: 800, state: 'settled' },
  });

  const proposal = await store.createProposal({
    scope: SCOPE,
    actor: { id: 'operator:1', kind: 'human' },
    tool: 'write_x',
    args: { a: 1 },
    argsHash: 'h',
    summary: 's',
  });
  assert.equal(proposal.proposalId, 'prop_1');
  const claim = await store.claimProposal({
    scope: SCOPE,
    proposalId: 'prop_1',
    actor: { id: 'operator:1', kind: 'human' },
  });
  assert.equal(claim.ok, true);
  assert.equal(claim.proposal.tool, 'read_x');
});

test('Convex adapter: appendEvent usa appendOrchestrationEvent', async () => {
  const deps = fakeDeps();
  const store = createConvexStore(deps);
  await store.appendEvent({
    type: 'activity.completed',
    at: '2026-01-01T00:00:00.000Z',
    scope: SCOPE,
    actor: { id: 'system', kind: 'system' },
    payloadHash: 'p',
    idempotencyKey: 'k',
  });
  assert.equal(deps.calls.events.length, 1);
  assert.equal(deps.calls.events[0].sessionId, 'sess_c');
});


test('Convex adapter: idempotencia usa las funciones de harnessTurns', async () => {
  const saved = [];
  const deps = fakeDeps({
    async getTurnResult(input) {
      assert.equal(input.idempotencyKey, 'k1');
      return { result: { text: 'cacheado' } };
    },
    async saveTurnResult(input) {
      saved.push(input);
      return 'id';
    },
  });
  const store = createConvexStore(deps);
  const cached = await store.getTurnResult(SCOPE, 'k1');
  assert.deepEqual(cached, { result: { text: 'cacheado' } });
  await store.saveTurnResult(SCOPE, 'k1', { text: 'nuevo' });
  assert.equal(saved.length, 1);
  assert.equal(saved[0].idempotencyKey, 'k1');
  assert.deepEqual(saved[0].result, { text: 'nuevo' });
});


test('Convex adapter: ventana histórica usa listMessagesBefore', async () => {
  let captured = null;
  const deps = fakeDeps({
    async listMessagesBefore(input) {
      captured = input;
      return [{ _id: 'old_1', authorType: 'human', content: 'memoria histórica', createdAt: '2025-12-01T00:00:00.000Z' }];
    },
  });
  const store = createConvexStore(deps);
  const rows = await store.listMessages(SCOPE, { limit: 5, before: '2026-01-01T00:00:00.000Z' });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].content, 'memoria histórica');
  assert.equal(captured.beforeCreatedAt, '2026-01-01T00:00:00.000Z');
  assert.equal(captured.limit, 5);
});
