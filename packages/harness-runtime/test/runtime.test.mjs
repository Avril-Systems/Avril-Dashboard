import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { runTurn } from '../../harness-runtime/src/kernel.ts';
import { JsonStore } from '../../harness-runtime/src/store/jsonStore.ts';
import { JsonArtifactStore } from '../../harness-runtime/src/artifacts.ts';
import { sha256 } from '../../harness-runtime/src/hash.ts';
import { createSelectionContextEngine } from '../../harness-runtime/src/context/engines.ts';
import {
  FakeModel,
  FakeSelectionProvider,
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


test('P6: resultado grande se externaliza a artefacto y el contexto ve el ref', async () => {
  const store = await JsonStore.open(null);
  const artifacts = await JsonArtifactStore.open(null);
  const requests = [];
  const bigTool = {
    async describe() {
      return {
        def: { name: 'big', kind: 'read', description: 'big', args: [] },
        metered: false,
        requiresApproval: false,
      };
    },
    async execute() {
      return { ok: true, result: { payload: 'x'.repeat(20_000) }, resultHash: 'h'.repeat(64), resultTokens: 5_000, artifactRef: null };
    },
  };
  const model = {
    async call(request) {
      requests.push(request);
      if (requests.length === 1) {
        return {
          text: '',
          toolCalls: [{ id: 'call_big', name: 'big', args: {} }],
          finishReason: 'tool_calls',
          usage: { promptTokens: 100, completionTokens: 5 },
        };
      }
      return { text: 'listo', toolCalls: [], finishReason: 'stop', usage: { promptTokens: 120, completionTokens: 2 } };
    },
    capabilities() {
      return {
        nativeTools: true, parallelTools: false, strictToolSchemas: false, jsonSchemaResponse: false,
        toolResultRole: 'tool', maxContextTokens: 8_000, supportsStreaming: false, supportsPromptCache: false,
      };
    },
  };
  const events = await drain(runTurn(command({ tools: ['big'] }), { store, model, tools: bigTool, artifacts }));
  assert.equal(completed(events).text, 'listo');
  const toolMessage = requests[1].messages.find((message) => message.role === 'tool');
  assert.match(toolMessage.content, /artifactRef/);
  assert.match(toolMessage.content, /art_/);
  const ref = JSON.parse(toolMessage.content).artifactRef;
  assert.match(await artifacts.get(ref), /x{1000}/);
});

test('P2: idempotencia persiste entre reaperturas del store', async () => {
  const { mkdtemp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const dir = await mkdtemp(path.join(tmpdir(), 'avril-idem-'));
  const file = path.join(dir, 'state.json');
  const cmd = command({ idempotencyKey: 'idem-persist' });
  const first = await drain(runTurn(cmd, { store: await JsonStore.open(file), model: new FakeModel([
    { text: 'persistido', toolCalls: [], finishReason: 'stop', usage: { promptTokens: 30, completionTokens: 2 } },
  ]), tools: fakeTool() }));
  assert.equal(completed(first).text, 'persistido');
  const second = await drain(runTurn(cmd, { store: await JsonStore.open(file), model: new FakeModel([]), tools: fakeTool() }));
  assert.equal(completed(second).text, 'persistido');
});


test('P6: al reanudar no se re-ejecuta una tool ya completada (firma tool+args)', async () => {
  const store = await JsonStore.open(null);
  const args = { text: 'mundo' };
  await store.writeCheckpoint({
    scope: SCOPE,
    checkpoint: {
      turnId: 'turn_prev',
      sequence: 1,
      status: 'paused',
      completedToolCallIds: ['call_old'],
      completedToolCalls: [{ callId: 'call_old', tool: 'echo', argsHash: sha256(args) }],
      pending: [],
      nextSteps: [],
      lastError: null,
      modelStateRef: null,
    },
  });
  const tools = fakeTool();
  const requests = [];
  const model = {
    async call(request) {
      requests.push(request);
      if (requests.length === 1) {
        return {
          text: '',
          toolCalls: [{ id: 'call_new', name: 'echo', args }],
          finishReason: 'tool_calls',
          usage: { promptTokens: 80, completionTokens: 4 },
        };
      }
      return { text: 'sin duplicar', toolCalls: [], finishReason: 'stop', usage: { promptTokens: 100, completionTokens: 2 } };
    },
    capabilities() {
      return {
        nativeTools: true, parallelTools: false, strictToolSchemas: false, jsonSchemaResponse: false,
        toolResultRole: 'tool', maxContextTokens: 8_000, supportsStreaming: false, supportsPromptCache: false,
      };
    },
  };
  const events = await drain(runTurn(command({ resume: true, tools: ['echo'] }), { store, model, tools }));
  assert.equal(completed(events).text, 'sin duplicar');
  assert.equal(tools.executed.length, 0, 'la tool ya completada no debe re-ejecutarse');
  const toolMessage = requests[1].messages.find((message) => message.role === 'tool');
  assert.match(toolMessage.content, /already_completed/);
});


test('H2: las lecciones de metacognición se inyectan como dato opcional', async () => {
  const store = await JsonStore.open(null);
  const requests = [];
  const model = {
    async call(request) {
      requests.push(request);
      return { text: 'ok', toolCalls: [], finishReason: 'stop', usage: { promptTokens: 50, completionTokens: 2 } };
    },
    capabilities() {
      return {
        nativeTools: false, parallelTools: false, strictToolSchemas: false, jsonSchemaResponse: false,
        toolResultRole: 'none', maxContextTokens: 8_000, supportsStreaming: false, supportsPromptCache: false,
      };
    },
  };
  await drain(runTurn(command(), {
    store,
    model,
    tools: fakeTool(),
    metacognition: { select: () => [{ text: 'no usar precios vencidos' }] },
  }));
  const system = requests[0].messages[0].content;
  assert.match(system, /<lecciones_metacognicion/);
  assert.match(system, /no usar precios vencidos/);
});


test('H1: reserva y liquida presupuesto de misión en el store', async () => {
  const store = await JsonStore.open(null);
  const calls = [];
  const originalReserve = store.reserveBudget.bind(store);
  const originalSettle = store.settleBudget.bind(store);
  store.reserveBudget = async (input) => {
    calls.push({ kind: 'reserve', input });
    return originalReserve(input);
  };
  store.settleBudget = async (input) => {
    calls.push({ kind: 'settle', input });
    return originalSettle(input);
  };
  const model = new FakeModel([
    { text: 'ok', toolCalls: [], finishReason: 'stop', usage: { promptTokens: 60, completionTokens: 3 } },
  ]);
  const events = await drain(runTurn(command({ missionId: 'mission_1' }), { store, model, tools: fakeTool() }));
  assert.equal(completed(events).text, 'ok');
  assert.equal(calls[0].kind, 'reserve');
  assert.equal(calls[0].input.missionId, 'mission_1');
  const settle = calls.find((call) => call.kind === 'settle');
  assert.equal(settle.input.settlement.state, 'settled');
  assert.equal(settle.input.settlement.actualTokens, 63);
});

test('H1: si la misión no autoriza, no se llama al modelo', async () => {
  const store = await JsonStore.open(null);
  store.reserveBudget = async () => ({ ok: false, reason: 'budget_exhausted', available: 0 });
  const model = new FakeModel([]);
  const events = await drain(runTurn(command({ missionId: 'mission_2' }), { store, model, tools: fakeTool() }));
  assert.equal(completed(events).stopReason, 'turn_budget');
  assert.equal(store.snapshot().messages, 0);
});


test('H1: dos turnos concurrentes con la misma clave: uno ejecuta, otro recibe TURN_IN_PROGRESS', async () => {
  const store = await JsonStore.open(null);
  let calls = 0;
  const slowModel = {
    async call() {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 25));
      return { text: 'uno', toolCalls: [], finishReason: 'stop', usage: { promptTokens: 40, completionTokens: 2 } };
    },
    capabilities() {
      return {
        nativeTools: false, parallelTools: false, strictToolSchemas: false, jsonSchemaResponse: false,
        toolResultRole: 'none', maxContextTokens: 8_000, supportsStreaming: false, supportsPromptCache: false,
      };
    },
  };
  const [first, second] = await Promise.all([
    drain(runTurn(command({ idempotencyKey: 'same-key' }), { store, model: slowModel, tools: fakeTool() })),
    drain(runTurn(command({ turnId: 'turn_2', idempotencyKey: 'same-key' }), { store, model: slowModel, tools: fakeTool() })),
  ]);
  assert.equal(calls, 1, 'solo un proceso puede inferir');
  const completedRuns = [first, second].filter((events) => events.some((event) => event.type === 'turn.completed'));
  const rejected = [first, second].filter((events) => events.some((event) => event.type === 'turn.failed'));
  assert.equal(completedRuns.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].find((event) => event.type === 'turn.failed').code, 'TURN_IN_PROGRESS');
});

test('H1: costUsd por llamada se registra con el precio del proveedor', async () => {
  const store = await JsonStore.open(null);
  const usageRows = [];
  store.recordUsage = async (input) => {
    usageRows.push(input.usage);
  };
  const model = new FakeModel([
    {
      text: 'ok', toolCalls: [], finishReason: 'stop',
      usage: { promptTokens: 1_000, completionTokens: 10, cachedTokens: 0 },
      pricing: { inputPerMillionUsd: 1, cachedInputPerMillionUsd: 0, outputPerMillionUsd: 2, source: 'scenario' },
    },
  ]);
  await drain(runTurn(command(), { store, model, tools: fakeTool() }));
  assert.equal(usageRows.length, 1);
  assert.ok(usageRows[0].costUsd > 0);
  assert.equal(usageRows[0].costUsd, 0.00102);
});


test('H2: el kernel emite context.assembled con memoria seleccionada y tokens', async () => {
  const store = await JsonStore.open(null);
  await store.appendMessage({ scope: SCOPE, role: 'user', content: 'precio vigente 35 USD del plan', createdAt: '2026-01-01T00:00:00.000Z' });
  const model = new FakeModel([
    { text: 'ok', toolCalls: [], finishReason: 'stop', usage: { promptTokens: 40, completionTokens: 2 } },
  ]);
  const events = await drain(
    runTurn(command({ historyLimit: 5, input: { kind: 'message', text: 'precio vigente' } }), {
      store,
      model,
      tools: fakeTool(),
      contextEngine: createSelectionContextEngine({ maxItems: 2 }),
      contextSelection: new FakeSelectionProvider(),
    }),
  );
  const assembled = events.find((event) => event.type === 'context.assembled');
  assert.ok(assembled);
  assert.ok(assembled.memoryItems >= 1);
  assert.ok(assembled.estimatedPromptTokens > 0);
  assert.ok(assembled.messageCount >= 2);
});

test('H1: un turno cancelado termina CANCELLED sin persistir ni inferir', async () => {
  const store = await JsonStore.open(null);
  const controller = new AbortController();
  controller.abort();
  const model = new FakeModel([]);
  const events = await drain(
    runTurn(command({ signal: controller.signal }), { store, model, tools: fakeTool() }),
  );
  const failed = events.find((event) => event.type === 'turn.failed');
  assert.equal(failed?.code, 'CANCELLED');
  // Solo se persistió el mensaje del usuario; no hay respuesta ni checkpoint.
  assert.equal(store.snapshot().messages, 1);
  assert.equal(store.snapshot().checkpoints, 0);
});


test('H2: load_tools amplía las tools disponibles en el mismo turno', async () => {
  const store = await JsonStore.open(null);
  const executed = [];
  const tools = {
    async describe(tool) {
      if (tool === 'load_tools') {
        return { def: { name: 'load_tools', kind: 'read', description: 'Carga tools', args: [] }, metered: false, requiresApproval: false };
      }
      if (tool === 'extra') {
        return { def: { name: 'extra', kind: 'read', description: 'Extra', args: [] }, metered: false, requiresApproval: false };
      }
      return null;
    },
    async execute(call) {
      executed.push(call.tool);
      if (call.tool === 'load_tools') {
        return { ok: true, result: { tools: [{ name: 'extra', description: 'Extra' }] }, resultHash: 'l'.repeat(64), resultTokens: 5 };
      }
      return { ok: true, result: { extra: true }, resultHash: 'e'.repeat(64), resultTokens: 3 };
    },
  };
  const model = new FakeModel([
    { text: '', toolCalls: [{ id: 'c1', name: 'load_tools', args: { tools: ['extra'] } }], finishReason: 'tool_calls', usage: { promptTokens: 100, completionTokens: 10 } },
    { text: '', toolCalls: [{ id: 'c2', name: 'extra', args: {} }], finishReason: 'tool_calls', usage: { promptTokens: 120, completionTokens: 10 } },
    { text: 'listo', toolCalls: [], finishReason: 'stop', usage: { promptTokens: 140, completionTokens: 5 } },
  ]);
  const events = await drain(runTurn(command({ tools: ['load_tools'] }), { store, model, tools }));
  assert.equal(completed(events).text, 'listo');
  assert.deepEqual(executed, ['load_tools', 'extra']);
});
