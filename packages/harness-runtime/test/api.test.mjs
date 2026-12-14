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
