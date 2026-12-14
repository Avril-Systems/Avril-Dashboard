import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { runCli } from '../src/cli.ts';

function capture() {
  const stdout = [];
  const stderr = [];
  return {
    stdout: (text) => stdout.push(text),
    stderr: (text) => stderr.push(text),
    text: () => stdout.join('\n'),
    errors: () => stderr.join('\n'),
  };
}

async function withServer(handler, fn) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  try {
    return await fn(port);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function sseResponse(res) {
  res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
  const events = [
    { type: 'context.assembled', estimatedPromptTokens: 321, memoryItems: 2, messageCount: 3, toolCount: 1 },
    { type: 'model.request', callId: 'step_1', step: 1, estimatedPromptTokens: 321, provider: 'nvidia', model: 'test-model' },
    { type: 'model.response', callId: 'step_1', promptTokens: 10, completionTokens: 5, toolCalls: 0 },
    { type: 'tool.completed', callId: 'c1', tool: 'get_company_blueprint', ok: true },
  ];
  for (const event of events) res.write(`data: ${JSON.stringify(event)}\n\n`);
  res.write(`data: ${JSON.stringify({
    type: 'outcome',
    outcome: {
      ok: true,
      turnId: 'turn_remote',
      agentKey: 'swarm-strategy',
      result: {
        turnId: 'turn_remote', text: 'listo desde Dashboard', stopReason: 'final',
        steps: 2, inputTokens: 10, outputTokens: 5, costUsd: 0,
      },
      events: [],
    },
  })}\n\n`);
  res.end();
}

test('CLI conectado: turno remoto por SSE con actividad y resultado', async () => {
  const home = await mkdtemp(path.join(tmpdir(), 'avril-connected-'));
  const io = capture();
  await withServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      assert.equal(req.headers['x-dashboard-token'], 'token-test');
      const parsed = JSON.parse(body);
      assert.equal(parsed.organizationId, 'org_a');
      assert.equal(parsed.sessionId, 'sess_1');
      sseResponse(res);
    });
  }, async (port) => {
    const code = await runCli(
      [
        'run', '--backend', 'convex', '--message', 'consulta el blueprint', '--api-url', `http://127.0.0.1:${port}`,
        '--token', 'token-test', '--wallet', '0x' + '1'.repeat(40), '--org', 'org_a', '--session', 'sess_1',
      ],
      { env: { AVRIL_HOME: home }, stdout: io.stdout, stderr: io.stderr },
    );
    assert.equal(code, 0, io.errors());
  });
  assert.match(io.text(), /listo desde Dashboard/);
  assert.match(io.text(), /turno turn_remote: final · 2 paso\(s\)/);
  assert.match(io.errors(), /contexto: 2 recuerdo\(s\) seleccionado\(s\)/);
  assert.match(io.errors(), /esperando inferencia: nvidia\/test-model/);
  assert.match(io.errors(), /tool get_company_blueprint: ok/);
  assert.match(io.errors(), /resultado persistido/);
});

test('CLI conectado: organization_forbidden del Dashboard se reporta', async () => {
  const home = await mkdtemp(path.join(tmpdir(), 'avril-connected-err-'));
  const io = capture();
  await withServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.writeHead(403, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'organization_forbidden', message: 'La organización no está autorizada.' }));
    });
  }, async (port) => {
    const code = await runCli(
      [
        'run', '--backend', 'convex', '--message', 'hola', '--api-url', `http://127.0.0.1:${port}`,
        '--token', 'token-test', '--wallet', '0x' + '1'.repeat(40), '--org', 'org_b', '--session', 'sess_1',
      ],
      { env: { AVRIL_HOME: home }, stdout: io.stdout, stderr: io.stderr },
    );
    assert.equal(code, 1);
  });
  assert.match(io.errors(), /organization_forbidden/);
});
