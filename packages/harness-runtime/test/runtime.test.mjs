import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { runTurn } from '../../harness-runtime/src/kernel.ts';
import { JsonStore } from '../../harness-runtime/src/store/jsonStore.ts';
import {
  FakeModel,
  InMemoryAudit,
  InMemoryProvenance,
  InMemoryTelemetry,
} from '../../harness-core/src/index.ts';

const SCOPE = { organizationId: 'org_test', sessionId: 'sess_1', agentKey: 'agent_test' };

function command(overrides = {}) {
  return {
    turnId: 'turn_1',
    scope: SCOPE,
    actor: { id: 'user:test', kind: 'human' },
    agentKey: 'agent_test',
    input: { kind: 'message', text: 'hola' },
    budget: { turnInputBudgetTokens: 48_000 },
    idempotencyKey: 'k1',
    mode: 'conversation',
    model: { provider: 'fake', model: 'fake' },
    ...overrides,
  };
}

function fakeTool({ kind = 'read', name = 'echo' } = {}) {
  const executed = [];
  return {
    executed,
    async describe() {
      return {
        def: { name, kind, description: 'echo', args: [{ name: 'text', type: 'string', description: 'texto' }] },
        metered: false,
        requiresApproval: kind === 'write',
      };
    },
    async execute(call) {
      executed.push(call);
      return { ok: true, result: { echoed: call.args.text }, resultHash: 'h'.repeat(64), resultTokens: 3 };
    },
  };
}

async function drain(generator) {
  const events = [];
  for await (const event of generator) events.push(event);
  return events;
}

function completed(events) {
  const event = events.find((item) => item.type === 'turn.completed');
  assert.ok(event, 'debe emitir turn.completed');
  return event.result;
}

test('P2: turno simple sin tools persiste mensajes, auditoría y provenance', async () => {
  const store = await JsonStore.open(null);
  const audit = new InMemoryAudit();
  const provenance = new InMemoryProvenance();
  const model = new FakeModel([
    { text: 'hola, soy Avril', toolCalls: [], finishReason: 'stop', usage: { promptTokens: 120, completionTokens: 7 } },
  ]);
  const events = await drain(
    runTurn(command({ tools: [] }), {
      store,
      model,
      tools: fakeTool(),
      audit,
      provenance,
      telemetry: new InMemoryTelemetry(),
    }),
  );
  const result = completed(events);
  assert.equal(result.text, 'hola, soy Avril');
  assert.equal(result.stopReason, 'final');
  assert.equal(result.steps, 1);
  assert.equal(store.snapshot().messages, 2);

  const chain = await audit.chain('turn_1');
  assert.ok(chain && chain.recordCount >= 3);
  const units = [...provenance.units.values()];
  assert.equal(units.length, 1);
  assert.equal(units[0].epistemic.type, 'interpretation');
  assert.equal(units[0].epistemic.verification.status, 'unverified');
});

test('P2: loop de tool ejecuta, registra y vuelve al modelo', async () => {
  const store = await JsonStore.open(null);
  const tools = fakeTool();
  const provenance = new InMemoryProvenance();
  const model = new FakeModel([
    {
      text: '',
      toolCalls: [{ id: 'call_1', name: 'echo', args: { text: 'mundo' } }],
      finishReason: 'tool_calls',
      usage: { promptTokens: 200, completionTokens: 20 },
    },
    { text: 'listo', toolCalls: [], finishReason: 'stop', usage: { promptTokens: 260, completionTokens: 5 } },
  ]);
  const events = await drain(
    runTurn(
      command({ tools: ['echo'] }),
      { store, model, tools, provenance, audit: new InMemoryAudit() },
    ),
  );
  const result = completed(events);
  assert.equal(result.text, 'listo');
  assert.equal(result.steps, 2);
  assert.equal(result.toolCalls.length, 1);
  assert.equal(tools.executed.length, 1);
  assert.equal(tools.executed[0].tool, 'echo');
  assert.ok(store.snapshot().checkpoints >= 1);
  assert.ok(events.some((event) => event.type === 'checkpoint.written'));

  const units = [...provenance.units.values()];
  assert.ok(units.some((unit) => unit.epistemic.type === 'observation'));
  assert.ok(units.some((unit) => unit.kind === 'summary'));
});

test('P2: escritura sin aprobación no se ejecuta', async () => {
  const store = await JsonStore.open(null);
  const tools = fakeTool({ kind: 'write' });
  const model = new FakeModel([
    {
      text: '',
      toolCalls: [{ id: 'call_w', name: 'echo', args: { text: 'x' } }],
      finishReason: 'tool_calls',
      usage: { promptTokens: 150, completionTokens: 10 },
    },
    { text: 'no autorizado', toolCalls: [], finishReason: 'stop', usage: { promptTokens: 200, completionTokens: 4 } },
  ]);
  const events = await drain(
    runTurn(command({ tools: ['echo'] }), { store, model, tools, audit: new InMemoryAudit() }),
  );
  assert.equal(tools.executed.length, 0, 'la tool de escritura no debe ejecutarse');
  const toolEvent = events.find((event) => event.type === 'tool.completed');
  assert.equal(toolEvent.ok, true);
  assert.equal(store.snapshot().proposals, 1, 'la escritura debe quedar como propuesta pendiente');
  const result = completed(events);
  assert.equal(result.text, 'no autorizado');
});

test('P2: se detiene por presupuesto del turno antes de la segunda inferencia', async () => {
  const store = await JsonStore.open(null);
  const tools = fakeTool();
  const model = new FakeModel([
    {
      text: '',
      toolCalls: [{ id: 'call_b', name: 'echo', args: { text: 'x' } }],
      finishReason: 'tool_calls',
      usage: { promptTokens: 700, completionTokens: 10 },
    },
  ]);
  const events = await drain(
    runTurn(
      command({ tools: ['echo'], budget: { turnInputBudgetTokens: 1_500 } }),
      { store, model, tools, audit: new InMemoryAudit() },
    ),
  );
  const result = completed(events);
  assert.equal(result.stopReason, 'turn_budget');
  assert.equal(result.text, '');
  assert.equal(events.filter((event) => event.type === 'model.request').length, 1);
  assert.equal(tools.executed.length, 1);
});

test('P2: JsonStore persiste y reabre en disco', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'avril-p2-'));
  const file = path.join(dir, 'state.json');
  const store = await JsonStore.open(file);
  await store.appendMessage({ scope: SCOPE, role: 'user', content: 'persistido', createdAt: '2026-12-14T00:00:00.000Z' });
  const reopened = await JsonStore.open(file);
  const rows = await reopened.listMessages(SCOPE, { limit: 10 });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].content, 'persistido');
});


test('P2: idempotencia de turno no re-ejecuta ni duplica mensajes', async () => {
  const store = await JsonStore.open(null);
  const model = new FakeModel([
    { text: 'una vez', toolCalls: [], finishReason: 'stop', usage: { promptTokens: 40, completionTokens: 2 } },
  ]);
  const deps = { store, model, tools: fakeTool(), audit: new InMemoryAudit() };
  const cmd = command({ idempotencyKey: 'idem-1' });
  const first = await drain(runTurn(cmd, deps));
  assert.equal(completed(first).text, 'una vez');
  const second = await drain(runTurn(cmd, deps));
  assert.equal(completed(second).text, 'una vez');
  assert.equal(store.snapshot().messages, 2, 'no debe duplicar el historial');
});


test('P2: presupuesto de familia bloquea si se activa enforcement', async () => {
  const store = await JsonStore.open(null);
  const model = new FakeModel([]);
  const events = await drain(
    runTurn(
      command({
        enforceFamilyBudget: true,
        familyBudget: {
          missionId: 'm1',
          authorizedTokens: 100,
          parentConsumedTokens: 200,
          delegations: [],
        },
      }),
      { store, model, tools: fakeTool() },
    ),
  );
  const result = completed(events);
  assert.equal(result.stopReason, 'turn_budget');
  assert.equal(store.snapshot().messages, 0);
});


test('P6: resume inyecta el último checkpoint como nota de continuidad', async () => {
  const store = await JsonStore.open(null);
  await store.writeCheckpoint({
    scope: SCOPE,
    checkpoint: {
      turnId: 'turn_prev',
      sequence: 2,
      status: 'paused',
      completedToolCallIds: ['call_abc'],
      pending: [],
      nextSteps: ['revisar Blueprint'],
      lastError: null,
      modelStateRef: null,
    },
  });
  const requests = [];
  const capture = {
    async call(request) {
      requests.push(request);
      return { text: 'retomado', toolCalls: [], finishReason: 'stop', usage: { promptTokens: 60, completionTokens: 2 } };
    },
    capabilities() {
      return {
        nativeTools: false, parallelTools: false, strictToolSchemas: false, jsonSchemaResponse: false,
        toolResultRole: 'none', maxContextTokens: 8_000, supportsStreaming: false, supportsPromptCache: false,
      };
    },
  };
  const events = await drain(runTurn(command({ resume: true }), { store, model: capture, tools: fakeTool() }));
  assert.equal(completed(events).text, 'retomado');
  const system = requests[0].messages[0].content;
  assert.match(system, /<checkpoint /);
  assert.match(system, /call_abc/);
  assert.match(system, /revisar Blueprint/);
});
