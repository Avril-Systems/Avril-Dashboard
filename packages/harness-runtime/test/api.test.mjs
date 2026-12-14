import test from 'node:test';
import assert from 'node:assert/strict';

import { createHarnessServer } from '../src/server.ts';
import { JsonStore } from '../src/store/jsonStore.ts';
import { FakeModel, FakeToolExecutor } from '../../harness-core/src/index.ts';

async function withServer(deps, fn) {
  const server = createHarnessServer(deps);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const base = `http://127.0.0.1:${address.port}`;
  try {
    await fn(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('P5: POST /v1/turns + polling de estado', async () => {
  const store = await JsonStore.open(null);
  const model = new FakeModel([
    { text: 'respuesta api', toolCalls: [], finishReason: 'stop', usage: { promptTokens: 40, completionTokens: 4 } },
  ]);
  await withServer({ store, model, tools: new FakeToolExecutor(), token: 'secret' }, async (base) => {
    const health = await fetch(`${base}/health`);
    assert.equal(health.status, 200);

    const unauthorized = await fetch(`${base}/v1/capabilities`);
    assert.equal(unauthorized.status, 401);

    const created = await fetch(`${base}/v1/turns`, {
      method: 'POST',
      headers: { authorization: 'Bearer secret', 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'hola' }),
    });
    assert.equal(created.status, 202);
    const { turnId } = await created.json();
    assert.ok(turnId);

    let final = null;
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const response = await fetch(`${base}/v1/turns/${turnId}`, {
        headers: { authorization: 'Bearer secret' },
      });
      const payload = await response.json();
      if (payload.status === 'completed') {
        final = payload;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.ok(final, 'el turno debe completarse');
    assert.equal(final.result.text, 'respuesta api');
  });
});

test('P5: SSE entrega eventos del turno', async () => {
  const store = await JsonStore.open(null);
  const model = new FakeModel([
    { text: 'sse ok', toolCalls: [], finishReason: 'stop', usage: { promptTokens: 30, completionTokens: 3 } },
  ]);
  await withServer({ store, model, tools: new FakeToolExecutor() }, async (base) => {
    const created = await fetch(`${base}/v1/turns`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'hola' }),
    });
    const { turnId } = await created.json();
    const stream = await fetch(`${base}/v1/turns/${turnId}/events`);
    assert.equal(stream.status, 200);
    const text = await stream.text();
    assert.match(text, /turn\.completed/);
    assert.match(text, /sse ok/);
  });
});


test('P5: POST /v1/proposals/:id/decide confirma una propuesta una sola vez', async () => {
  const store = await JsonStore.open(null);
  const tools = new FakeToolExecutor();
  const created = await store.createProposal({
    scope: { organizationId: 'org_a', sessionId: 's', agentKey: 'a' },
    actor: { id: 'operator:1', kind: 'human' },
    tool: 'write_note',
    args: { text: 'x' },
    argsHash: 'h',
    summary: 's',
  });
  await withServer({ store, model: new FakeModel([]), tools }, async (base) => {
    const first = await fetch(`${base}/v1/proposals/${created.proposalId}/decide`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ approve: true, org: 'org_a', session: 's', agent: 'a' }),
    });
    assert.equal(first.status, 200);
    const second = await fetch(`${base}/v1/proposals/${created.proposalId}/decide`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ approve: true, org: 'org_a', session: 's', agent: 'a' }),
    });
    assert.equal(second.status, 409);
  });
});


test('P5: /openapi.json publica el contrato', async () => {
  const store = await JsonStore.open(null);
  await withServer({ store, model: new FakeModel([]), tools: new FakeToolExecutor() }, async (base) => {
    const response = await fetch(`${base}/openapi.json`);
    assert.equal(response.status, 200);
    const spec = await response.json();
    assert.equal(spec.openapi, '3.1.0');
    assert.ok(spec.paths['/v1/turns']);
    assert.ok(spec.paths['/v1/proposals/{id}/decide']);
  });
});

test('P7: API de procesos crea, registra hechos y consulta as-of', async () => {
  const { ProcessStore } = await import('../src/process.ts');
  const store = await JsonStore.open(null);
  const processes = await ProcessStore.open(null);
  await withServer({ store, model: new FakeModel([]), tools: new FakeToolExecutor(), processes }, async (base) => {
    const created = await fetch(`${base}/v1/processes`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ objective: 'renovar', owner: 'user:1', org: 'org' }),
    });
    assert.equal(created.status, 201);
    const record = await created.json();

    const fact = await fetch(`${base}/v1/processes/${record.id}/facts`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        entity: 'plan', attribute: 'price', value: 35,
        validFrom: '2026-02-01T00:00:00.000Z', source: 'api', authority: 'contract', confidence: 'confirmed',
      }),
    });
    assert.equal(fact.status, 201);

    const query = await fetch(`${base}/v1/processes/${record.id}/facts?validAt=2026-03-01T00:00:00.000Z`);
    assert.equal(query.status, 200);
    const payload = await query.json();
    assert.equal(payload.facts[0].value, 35);
  });
});


test('H1: la API con orgScope rechaza otra organización', async () => {
  const store = await JsonStore.open(null);
  const model = new FakeModel([
    { text: 'ok', toolCalls: [], finishReason: 'stop', usage: { promptTokens: 30, completionTokens: 2 } },
  ]);
  await withServer({ store, model, tools: new FakeToolExecutor(), token: 'secret', orgScope: 'org_a' }, async (base) => {
    const forbidden = await fetch(`${base}/v1/turns`, {
      method: 'POST',
      headers: { authorization: 'Bearer secret', 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'hola', org: 'org_b' }),
    });
    assert.equal(forbidden.status, 403);
    const allowed = await fetch(`${base}/v1/turns`, {
      method: 'POST',
      headers: { authorization: 'Bearer secret', 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'hola', org: 'org_a' }),
    });
    assert.equal(allowed.status, 202);
  });
});
