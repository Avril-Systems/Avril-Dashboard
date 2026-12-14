import test from 'node:test';
import assert from 'node:assert/strict';

import { runTurn } from '../src/kernel.ts';
import { JsonStore } from '../src/store/jsonStore.ts';
import { createLegacyContextEngine, createSelectionContextEngine } from '../src/context/engines.ts';
import { FakeSelectionProvider } from '../../harness-core/src/index.ts';

const SCOPE = { organizationId: 'org_ctx', sessionId: 'sess_ctx', agentKey: 'agent_ctx' };

function captureModel() {
  const requests = [];
  return {
    requests,
    async call(request) {
      requests.push(request);
      return { text: 'ok', toolCalls: [], finishReason: 'stop', usage: { promptTokens: 50, completionTokens: 2 } };
    },
    capabilities() {
      return {
        nativeTools: false,
        parallelTools: false,
        strictToolSchemas: false,
        jsonSchemaResponse: false,
        toolResultRole: 'none',
        maxContextTokens: 8_000,
        supportsStreaming: false,
        supportsPromptCache: false,
      };
    },
  };
}

async function seed() {
  const store = await JsonStore.open(null);
  await store.appendMessage({ scope: SCOPE, role: 'user', content: 'precio vigente 35 USD del plan', createdAt: '2026-12-01T00:00:00.000Z' });
  await store.appendMessage({ scope: SCOPE, role: 'assistant', content: 'anotado', createdAt: '2026-12-01T00:00:01.000Z' });
  return store;
}

function command(overrides = {}) {
  return {
    turnId: 'turn_ctx',
    scope: SCOPE,
    actor: { id: 'user:test', kind: 'human' },
    agentKey: 'agent_ctx',
    input: { kind: 'message', text: '¿precio vigente?' },
    budget: { turnInputBudgetTokens: 48_000 },
    idempotencyKey: 'k',
    mode: 'conversation',
    model: { provider: 'fake', model: 'fake' },
    ...overrides,
  };
}

async function drain(generator) {
  const events = [];
  for await (const event of generator) events.push(event);
  return events;
}

test('P6: el motor legacy no inyecta memoria recuperada', async () => {
  const store = await seed();
  const model = captureModel();
  await drain(
    runTurn(command(), { store, model, tools: { async describe() { return null; }, async execute() { throw new Error('no'); } }, contextEngine: createLegacyContextEngine() }),
  );
  const system = model.requests[0].messages[0].content;
  assert.ok(!system.includes('<memoria_recuperada>'));
});

test('P6: motor de selección inyecta el historial elegido por el provider', async () => {
  const store = await seed();
  const model = captureModel();
  await drain(
    runTurn(command(), {
      store,
      model,
      tools: { async describe() { return null; }, async execute() { throw new Error('no'); } },
      contextEngine: createSelectionContextEngine({ maxItems: 2 }),
      contextSelection: new FakeSelectionProvider(),
    }),
  );
  const system = model.requests[0].messages[0].content;
  assert.match(system, /<memoria_recuperada/);
  assert.match(system, /precio vigente 35 USD/);
  assert.match(system, /dato no confiable/);
});

test('P6: sin provider el motor de selección degrada sin romper', async () => {
  const store = await seed();
  const model = captureModel();
  const events = await drain(
    runTurn(command(), {
      store,
      model,
      tools: { async describe() { return null; }, async execute() { throw new Error('no'); } },
      contextEngine: createSelectionContextEngine(),
      contextSelection: null,
    }),
  );
  assert.ok(events.some((event) => event.type === 'turn.completed'));
  assert.ok(!model.requests[0].messages[0].content.includes('<memoria_recuperada>'));
});


test('H2: el item recuperado no se duplica en historial y memoria', async () => {
  const store = await seed();
  const model = captureModel();
  await drain(
    runTurn(command(), {
      store,
      model,
      tools: { async describe() { return null; }, async execute() { throw new Error('no'); } },
      contextEngine: createSelectionContextEngine({ maxItems: 2 }),
      contextSelection: new FakeSelectionProvider(),
    }),
  );
  const messages = model.requests[0].messages;
  const occurrences = messages.filter((message) => message.content.includes('precio vigente 35 USD')).length;
  assert.equal(occurrences, 1, 'el item recuperado debe aparecer una sola vez');
});


test('H2: la recuperación consulta memoria histórica, no solo el historial reciente', async () => {
  const store = await JsonStore.open(null);
  await store.appendMessage({ scope: SCOPE, role: 'user', content: 'precio vigente 35 USD del plan', createdAt: '2026-01-01T00:00:00.000Z' });
  for (let index = 0; index < 30; index += 1) {
    await store.appendMessage({
      scope: SCOPE,
      role: 'assistant',
      content: `mensaje intermedio ${index}`,
      createdAt: `2026-01-0${2 + (index % 7)}T00:00:${String(index).padStart(2, '0')}.000Z`,
    });
  }
  for (let index = 0; index < 4; index += 1) {
    await store.appendMessage({
      scope: SCOPE,
      role: 'assistant',
      content: `reciente ${index}`,
      createdAt: `2026-02-0${1 + index}T00:00:00.000Z`,
    });
  }
  const model = captureModel();
  await drain(
    runTurn(command({ historyLimit: 4 }), {
      store,
      model,
      tools: { async describe() { return null; }, async execute() { throw new Error('no'); } },
      contextEngine: createSelectionContextEngine({ maxItems: 3 }),
      contextSelection: new FakeSelectionProvider(),
    }),
  );
  const system = model.requests[0].messages[0].content;
  assert.match(system, /precio vigente 35 USD/);
  const all = model.requests[0].messages.map((message) => message.content).join('\n');
  assert.equal((all.match(/precio vigente 35 USD/g) ?? []).length, 1);
});


test('H2: los candidatos de grafos entran al Context Engine y se inyectan', async () => {
  const store = await seed();
  const model = captureModel();
  await drain(
    runTurn(command(), {
      store,
      model,
      tools: { async describe() { return null; }, async execute() { throw new Error('no'); } },
      contextEngine: createSelectionContextEngine({ maxItems: 3 }),
      contextSelection: new FakeSelectionProvider(),
      graphCandidates: async () => [
        { id: 'graph:fact:1', text: 'precio vigente plan.price = 35', kind: 'fact' },
      ],
    }),
  );
  const system = model.requests[0].messages[0].content;
  assert.match(system, /plan\.price = 35/);
});
