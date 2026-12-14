import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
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
