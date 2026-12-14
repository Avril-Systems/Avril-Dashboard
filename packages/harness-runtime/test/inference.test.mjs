import test from 'node:test';
import assert from 'node:assert/strict';

import { createOpenAICompatibleModel } from '../src/models/openaiCompatible.ts';

const OK_BODY = {
  choices: [{ message: { content: 'hola' } }],
  usage: { prompt_tokens: 12, completion_tokens: 3 },
};

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const request = { provider: 'test', model: 'm', messages: [{ role: 'user', content: 'hola' }] };

test('Inferencia: reintenta errores transitorios (503) de forma acotada', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    if (calls < 3) return new Response('overloaded', { status: 503 });
    return jsonResponse(200, OK_BODY);
  };
  const model = createOpenAICompatibleModel({
    baseUrl: 'https://example.test/v1',
    apiKey: 'k',
    fetchImpl,
    maxAttempts: 3,
    retryBaseMs: 1,
  });
  const response = await model.call(request, new AbortController().signal);
  assert.equal(calls, 3);
  assert.equal(response.text, 'hola');
});

test('Inferencia: agota los reintentos y reporta el estado HTTP', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return new Response('rate limited', { status: 429 });
  };
  const model = createOpenAICompatibleModel({
    baseUrl: 'https://example.test/v1',
    apiKey: 'k',
    fetchImpl,
    maxAttempts: 3,
    retryBaseMs: 1,
  });
  await assert.rejects(() => model.call(request, new AbortController().signal), /inference HTTP 429/);
  assert.equal(calls, 3);
});

test('Inferencia: un 400 no se reintenta', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return new Response('bad request', { status: 400 });
  };
  const model = createOpenAICompatibleModel({
    baseUrl: 'https://example.test/v1',
    apiKey: 'k',
    fetchImpl,
    maxAttempts: 3,
    retryBaseMs: 1,
  });
  await assert.rejects(() => model.call(request, new AbortController().signal), /inference HTTP 400/);
  assert.equal(calls, 1);
});
