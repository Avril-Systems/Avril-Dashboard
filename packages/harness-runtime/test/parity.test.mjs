import test from 'node:test';
import assert from 'node:assert/strict';

import { compareTraces, parseTraceJsonl } from '../src/parity.ts';

const TRACE = [
  { type: 'turn.started', payload: {} },
  { type: 'model.response', payload: { usage: { promptTokens: 100, completionTokens: 10 } } },
  { type: 'tool.completed', payload: { tool: 'echo', argsHash: 'a' } },
  { type: 'turn.completed', payload: { stopReason: 'final' } },
];

test('Paridad: dos trazas equivalentes son paridad OK', () => {
  const report = compareTraces(TRACE, structuredClone(TRACE));
  assert.equal(report.ok, true);
  assert.deepEqual(report.differences, []);
  assert.equal(report.summary.promptTokens.a, 100);
});

test('Paridad: detecta diferencias de tool, tokens y stopReason', () => {
  const other = [
    { type: 'model.response', payload: { usage: { promptTokens: 120, completionTokens: 5 } } },
    { type: 'tool.completed', payload: { tool: 'other', argsHash: 'b' } },
    { type: 'turn.completed', payload: { stopReason: 'turn_budget' } },
  ];
  const report = compareTraces(TRACE, other);
  assert.equal(report.ok, false);
  assert.ok(report.differences.some((item) => item.includes('tool call solo en A')));
  assert.ok(report.differences.some((item) => item.includes('prompt tokens')));
  assert.ok(report.differences.some((item) => item.includes('stopReason')));
});

test('Paridad: parsea JSONL con líneas inválidas sin romper', () => {
  const lines = parseTraceJsonl('{"type":"turn.started","payload":{}}\nno-json\n');
  assert.equal(lines.length, 2);
  assert.equal(lines[0].type, 'turn.started');
  assert.equal(lines[1].type, 'invalid');
});
