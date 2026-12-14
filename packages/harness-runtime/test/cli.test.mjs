import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { runCli, resolveModel, turnTimeoutMs } from '../src/cli.ts';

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

test('P3: CLI run --fake responde y persiste estado local', async () => {
  const home = await mkdtemp(path.join(tmpdir(), 'avril-cli-'));
  const io = capture();
  const code = await runCli(['run', '--fake', '--message', 'hola', '--org', 'org', '--session', 's1', '--agent', 'a'], {
    env: { AVRIL_HOME: home, USER: 'tester' },
    stdout: io.stdout,
    stderr: io.stderr,
  });
  assert.equal(code, 0, io.errors());
  assert.match(io.text(), /\[fake\] hola/);
  const state = JSON.parse(await readFile(path.join(home, 'state.json'), 'utf8'));
  const messages = Object.values(state.messages).flat();
  assert.equal(messages.length, 2);
  assert.equal(messages[0].content, 'hola');
});

test('P3: CLI doctor y help no requieren modelo', async () => {
  const home = await mkdtemp(path.join(tmpdir(), 'avril-cli-'));
  const doctor = capture();
  assert.equal(await runCli(['doctor'], { env: { AVRIL_HOME: home }, stdout: doctor.stdout, stderr: doctor.stderr }), 0);
  assert.match(doctor.text(), /store:/);
  const help = capture();
  assert.equal(await runCli(['help'], { env: { AVRIL_HOME: home }, stdout: help.stdout, stderr: help.stderr }), 0);
  assert.match(help.text(), /avril/);
});

test('P3: CLI sin modelo ni --fake falla con mensaje claro', async () => {
  const home = await mkdtemp(path.join(tmpdir(), 'avril-cli-'));
  const io = capture();
  const code = await runCli(['run', '--message', 'hola'], {
    env: { AVRIL_HOME: home },
    stdout: io.stdout,
    stderr: io.stderr,
  });
  assert.equal(code, 1);
  assert.match(io.errors(), /Modelo no configurado/);
});


test('P3: CLI chat procesa líneas y termina con salir', async () => {
  const home = await mkdtemp(path.join(tmpdir(), 'avril-chat-'));
  const io = capture();
  async function* input() {
    yield 'hola';
    yield 'salir';
  }
  const code = await runCli(['chat', '--fake', '--session', 's1'], {
    env: { AVRIL_HOME: home, USER: 'tester' },
    stdout: io.stdout,
    stderr: io.stderr,
    input: input(),
  });
  assert.equal(code, 0, io.errors());
  assert.match(io.text(), /avril chat/);
  assert.match(io.text(), /\[fake\] hola/);
});

test('P3: CLI replay resume un trace JSONL', async () => {
  const { writeFile } = await import('node:fs/promises');
  const home = await mkdtemp(path.join(tmpdir(), 'avril-replay-'));
  const file = path.join(home, 'trace.jsonl');
  const lines = [
    { type: 'turn.started', payload: {} },
    { type: 'model.response', payload: { usage: { promptTokens: 120, completionTokens: 5 } } },
    { type: 'tool.completed', payload: { tool: 'echo' } },
    { type: 'turn.completed', payload: { stopReason: 'final' } },
  ];
  await writeFile(file, lines.map((line) => JSON.stringify(line)).join('\n'), 'utf8');
  const io = capture();
  const code = await runCli(['replay', '--trace', file], { env: { AVRIL_HOME: home }, stdout: io.stdout, stderr: io.stderr });
  assert.equal(code, 0, io.errors());
  assert.match(io.text(), /4 evento\(s\), 1 tool\(s\), 120 tok/);
});


test('P7: CLI process crea, registra hecho y consulta as-of', async () => {
  const home = await mkdtemp(path.join(tmpdir(), 'avril-proc-'));
  const created = capture();
  const code = await runCli(['process', 'create', 'renovar contrato', '--org', 'org'], {
    env: { AVRIL_HOME: home, USER: 'tester' },
    stdout: created.stdout,
    stderr: created.stderr,
  });
  assert.equal(code, 0, created.errors());
  const record = JSON.parse(created.text().trim());
  const fact = capture();
  assert.equal(
    await runCli(['process', 'fact', record.id, '--entity', 'plan', '--attribute', 'price', '--value', '35', '--valid-from', '2026-02-01T00:00:00.000Z'], {
      env: { AVRIL_HOME: home },
      stdout: fact.stdout,
      stderr: fact.stderr,
    }),
    0,
  );
  const asof = capture();
  assert.equal(
    await runCli(['process', 'asof', record.id, '--at', '2026-03-01T00:00:00.000Z'], {
      env: { AVRIL_HOME: home },
      stdout: asof.stdout,
      stderr: asof.stderr,
    }),
    0,
  );
  const payload = JSON.parse(asof.text().trim());
  assert.equal(payload.facts[0].value, 35);
});


test('H3: resolveModel devuelve el id real del modelo, no la etiqueta', () => {
  const fake = resolveModel(['--fake'], {});
  assert.equal(fake.modelId, 'fake');
  const configured = resolveModel([], {
    AVRIL_MODEL_BASE_URL: 'https://example.test/v1',
    AVRIL_MODEL_API_KEY: 'k',
    AVRIL_MODEL: 'deepseek-v4',
  });
  assert.equal(configured.modelId, 'deepseek-v4');
  assert.match(configured.label, /deepseek-v4 @/);
});


test('H3: doctor --fake reporta el modelo fake disponible', async () => {
  const home = await mkdtemp(path.join(tmpdir(), 'avril-doctor-'));
  const io = capture();
  const code = await runCli(['doctor', '--fake'], { env: { AVRIL_HOME: home }, stdout: io.stdout, stderr: io.stderr });
  assert.equal(code, 0, io.errors());
  assert.match(io.text(), /model: fake/);
});


test('CLI run emite indicadores de actividad y totales', async () => {
  const home = await mkdtemp(path.join(tmpdir(), 'avril-activity-'));
  const io = capture();
  const code = await runCli(['run', '--fake', '--message', 'hola', '--session', 's-ind'], {
    env: { AVRIL_HOME: home, USER: 'tester' },
    stdout: io.stdout,
    stderr: io.stderr,
  });
  assert.equal(code, 0, io.errors());
  assert.match(io.errors(), /contexto: .* tok ensamblados/);
  assert.match(io.errors(), /esperando inferencia: fake\/fake/);
  assert.match(io.errors(), /inferencia .* tok in/);
  assert.match(io.errors(), /resultado persistido/);
  assert.match(io.errors(), /total .* paso\(s\)/);
});

test('CLI chat emite indicadores de actividad por turno', async () => {
  const home = await mkdtemp(path.join(tmpdir(), 'avril-chat-ind-'));
  const io = capture();
  async function* input() {
    yield 'hola';
    yield 'salir';
  }
  const code = await runCli(['chat', '--fake', '--session', 's-ind'], {
    env: { AVRIL_HOME: home, USER: 'tester' },
    stdout: io.stdout,
    stderr: io.stderr,
    input: input(),
  });
  assert.equal(code, 0, io.errors());
  assert.match(io.errors(), /esperando inferencia: fake\/fake/);
  assert.match(io.errors(), /resultado persistido/);
  assert.match(io.errors(), /total /);
});

test('CLI timeout: bandera y valor por defecto', () => {
  assert.equal(turnTimeoutMs([], {}), 120_000);
  assert.equal(turnTimeoutMs(['--timeout-ms', '5000'], {}), 5000);
  assert.equal(turnTimeoutMs([], { AVRIL_TURN_TIMEOUT_MS: '30000' }), 30_000);
  assert.equal(turnTimeoutMs(['--timeout-ms', '10'], {}), 120_000);
});
