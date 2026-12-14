import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { JsonlTelemetry } from '../src/telemetryStore.ts';

test('H2: telemetría persiste spans y métricas en JSONL', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'avril-tel-'));
  const file = path.join(dir, 'telemetry.jsonl');
  const telemetry = await JsonlTelemetry.open(file);
  const span = telemetry.span('model.call', { step: 1 });
  span.setAttribute('tokens', 42);
  span.end();
  telemetry.record('tool.count', 1);
  const lines = (await readFile(file, 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(lines[0].kind, 'span.start');
  assert.equal(lines[1].kind, 'span.end');
  assert.equal(lines[1].attributes.tokens, 42);
  assert.equal(lines[2].kind, 'metric');
});
