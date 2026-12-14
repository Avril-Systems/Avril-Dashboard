import test from 'node:test';
import assert from 'node:assert/strict';

import { createAgentToolPort } from '../src/adapters/agentTools.ts';

const SCOPE = { organizationId: 'org_t', sessionId: 'sess_t', agentKey: 'agent_t' };
const ACTOR = { id: 'operator:1', kind: 'human', role: 'operator' };

function fakeDeps(overrides = {}) {
  const readCalls = [];
  const writeCalls = [];
  return {
    readCalls,
    writeCalls,
    getTool(tool) {
      if (tool === 'echo') return { name: 'echo', kind: 'read', description: 'echo', args: [] };
      if (tool === 'write_note') return { name: 'write_note', kind: 'write', description: 'note', args: [] };
      return undefined;
    },
    async executeRead(call, context) {
      readCalls.push({ call, context });
      return { tool: call.tool, ok: true, data: { echoed: call.args.text ?? null } };
    },
    async executeWrite(call) {
      writeCalls.push(call);
      return { tool: call.tool, ok: true, data: {} };
    },
    ...overrides,
  };
}

test('ToolPort real: describe distingue lectura y escritura', async () => {
  const port = createAgentToolPort(fakeDeps());
  const read = await port.describe('echo', SCOPE);
  assert.equal(read?.requiresApproval, false);
  const write = await port.describe('write_note', SCOPE);
  assert.equal(write?.requiresApproval, true);
  assert.equal(await port.describe('nope', SCOPE), null);
});

test('ToolPort real: lectura delega en executeAgentTool con contexto real', async () => {
  const deps = fakeDeps();
  const port = createAgentToolPort(deps);
  const outcome = await port.execute(
    { callId: 'c1', tool: 'echo', args: { text: 'hola' }, argsHash: 'a' },
    { scope: SCOPE, actor: ACTOR, turnId: 't1', signal: new AbortController().signal },
  );
  assert.equal(outcome.ok, true);
  assert.match(outcome.resultHash, /^[0-9a-f]{64}$/);
  assert.deepEqual(outcome.result, { echoed: 'hola' });
  assert.equal(deps.readCalls[0].context.sessionId, 'sess_t');
  assert.equal(deps.readCalls[0].context.actorAddress, 'operator:1');
  assert.equal(deps.readCalls[0].context.actorRole, 'operator');
});

test('ToolPort real: escritura rechazada sin aprobación', async () => {
  const deps = fakeDeps();
  const port = createAgentToolPort(deps);
  const outcome = await port.execute(
    { callId: 'c2', tool: 'write_note', args: {}, argsHash: 'a' },
    { scope: SCOPE, actor: ACTOR, turnId: 't1', signal: new AbortController().signal },
  );
  assert.equal(outcome.ok, false);
  assert.equal(outcome.errorCode, 'APPROVAL_REQUIRED');
  assert.equal(deps.readCalls.length, 0);
  assert.equal(deps.writeCalls.length, 0);
});

test('ToolPort real: tool desconocida, excepción y scope incompleto', async () => {
  const port = createAgentToolPort(
    fakeDeps({
      async executeRead() {
        throw new Error('boom');
      },
    }),
  );
  const unknown = await port.execute(
    { callId: 'c3', tool: 'nope', args: {}, argsHash: 'a' },
    { scope: SCOPE, actor: ACTOR, turnId: 't', signal: new AbortController().signal },
  );
  assert.equal(unknown.errorCode, 'UNKNOWN_TOOL');

  const thrown = await port.execute(
    { callId: 'c4', tool: 'echo', args: {}, argsHash: 'a' },
    { scope: SCOPE, actor: ACTOR, turnId: 't', signal: new AbortController().signal },
  );
  assert.equal(thrown.errorCode, 'AGENT_TOOL_THREW');
  assert.equal(thrown.retryable, true);

  const noSession = await port.execute(
    { callId: 'c5', tool: 'echo', args: {}, argsHash: 'a' },
    { scope: { organizationId: 'org_t' }, actor: ACTOR, turnId: 't', signal: new AbortController().signal },
  );
  assert.equal(noSession.errorCode, 'SCOPE_REQUIRED');
});


test('ToolPort real: escritura con proposalId ejecuta el flujo confirmado', async () => {
  const written = [];
  const port = createAgentToolPort({
    getTool(tool) {
      if (tool === 'write_note') return { name: 'write_note', kind: 'write', description: 'note', args: [] };
      return undefined;
    },
    async executeRead() {
      throw new Error('no debe ejecutarse una lectura');
    },
    async executeWrite(call, context) {
      written.push({ call, context });
      return { tool: call.tool, ok: true, data: { saved: true } };
    },
  });
  const outcome = await port.execute(
    { callId: 'c9', tool: 'write_note', args: { text: 'x' }, argsHash: 'a', proposalId: 'prop_1' },
    { scope: SCOPE, actor: ACTOR, turnId: 't', signal: new AbortController().signal },
  );
  assert.equal(outcome.ok, true);
  assert.equal(written.length, 1);
  assert.equal(written[0].context.proposalId, 'prop_1');
});


test('ToolPort real: herramienta direct ejecuta sin proposalId', async () => {
  const written = [];
  const port = createAgentToolPort({
    getTool(tool) {
      if (tool === 'delegate_to_agent') {
        return { name: 'delegate_to_agent', kind: 'write', direct: true, description: 'delega', args: [] };
      }
      return undefined;
    },
    async executeRead() {
      throw new Error('no debe ejecutarse');
    },
    async executeWrite(call, context) {
      written.push({ call, context });
      return { tool: call.tool, ok: true, data: { delegationId: 'd1' } };
    },
  });
  const outcome = await port.execute(
    { callId: 'c10', tool: 'delegate_to_agent', args: { agentKey: 'prospecting' }, argsHash: 'a' },
    { scope: SCOPE, actor: ACTOR, turnId: 't', signal: new AbortController().signal },
  );
  assert.equal(outcome.ok, true);
  assert.equal(written.length, 1);
  assert.equal(written[0].context.proposalId, undefined);
});


test('ToolPort real: propaga harnessType y chatId del contexto de ejecución', async () => {
  const deps = fakeDeps();
  const port = createAgentToolPort(deps);
  await port.execute(
    { callId: 'c3', tool: 'echo', args: { text: 'x' }, argsHash: 'a' },
    {
      scope: SCOPE,
      actor: ACTOR,
      turnId: 't3',
      signal: new AbortController().signal,
      harnessType: 'prospecting',
      chatId: 'chat_9',
    },
  );
  assert.equal(deps.readCalls[0].context.harnessType, 'prospecting');
  assert.equal(deps.readCalls[0].context.chatId, 'chat_9');
});
