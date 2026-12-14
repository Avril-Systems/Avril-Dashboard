import test from 'node:test';
import assert from 'node:assert/strict';

import { canonical, sha256 } from '../lib/canonical.mjs';
import { buildTrace, verifyTrace, GENESIS } from '../lib/trace.mjs';
import { buildAudit, verifyAuditChain, anchorRoot } from '../lib/audit.mjs';
import { makeUnit, validateUnits, isValidAt } from '../lib/provenance.mjs';
import { reconcile, sumBreakdown } from '../lib/breakdown.mjs';
import { runAll, runScenario } from '../lib/replay.mjs';
import { SCENARIOS, getScenario } from '../scenarios/index.mjs';

const SCOPE = { organizationId: 'org_test', sessionId: 'sess_test' };
const UNIT = {
  id: 'ku_test',
  kind: 'fact',
  label: 'dato',
  content: 'precio 29',
  origin: { type: 'human', ref: 'msg:1' },
  authorship: { actorId: 'user:test' },
  evidence: [{ kind: 'message', ref: 'messages:1' }],
  derivations: [],
  trust: 'confirmed',
  scope: SCOPE,
  temporality: { recordedAt: '2026-01-01T00:00:00.000Z' },
};

test('canonical: orden de claves estable e independiente del orden de inserción', () => {
  assert.equal(canonical({ b: 1, a: 2 }), canonical({ a: 2, b: 1 }));
  assert.equal(sha256({ a: 1 }), sha256({ a: 1 }));
  assert.notEqual(sha256({ a: 1 }), sha256({ a: 2 }));
});

test('trace: se construye, verifica y detecta manipulación', () => {
  const trace = buildTrace({
    turnId: 't1',
    scenarioId: 's',
    startedAt: '2026-01-01T00:00:00.000Z',
    events: [
      { type: 'turn.started', payload: { mode: 'operation' } },
      { type: 'turn.completed', payload: { stopReason: 'final' } },
    ],
  });
  assert.equal(trace.events[0].prevHash, GENESIS);
  assert.deepEqual(verifyTrace(trace), []);

  const tampered = structuredClone(trace);
  tampered.events[1].payload.stopReason = 'error';
  assert.ok(verifyTrace(tampered).length > 0);
});

test('audit: metadata-only, encadenada y con anclaje deshabilitado', () => {
  const trace = buildTrace({
    turnId: 't2',
    scenarioId: 's',
    startedAt: '2026-01-01T00:00:00.000Z',
    events: [
      { type: 'turn.started', payload: { mode: 'operation' } },
      { type: 'tool.completed', payload: { tool: 'read', argsHash: 'a', resultHash: 'r', content: 'NO DEBE APARECER' } },
      { type: 'turn.completed', payload: { stopReason: 'final' } },
    ],
  });
  const audit = buildAudit({ trace, actor: 'operator:test' });
  assert.deepEqual(verifyAuditChain(audit), []);
  const serialized = JSON.stringify(audit);
  assert.ok(!serialized.includes('NO DEBE APARECER'));
  assert.ok(!serialized.includes('content'));

  const none = anchorRoot(audit);
  assert.equal(none.anchored, false);
  assert.equal(none.rootHash, audit.rootHash);
  const celo = anchorRoot(audit, { provider: 'celo' });
  assert.equal(celo.anchored, false);
  assert.match(celo.note, /no implementado/i);
});

test('provenance: exige origen, autoría, temporalidad y evidencia', () => {
  const unit = makeUnit(UNIT);
  assert.deepEqual(validateUnits([unit]), []);

  const withoutEvidence = makeUnit({ ...UNIT, id: 'ku_sin_evidencia', evidence: [] });
  assert.ok(validateUnits([withoutEvidence]).some((error) => /evidencia/.test(error)));

  const broken = makeUnit({
    ...UNIT,
    id: 'ku_broken',
    derivations: [{ from: 'ku_inexistente', relation: 'derived_from' }],
  });
  assert.ok(validateUnits([unit, broken]).some((error) => /inexistente/.test(error)));

  const old = makeUnit({ ...UNIT, id: 'ku_old', temporality: { recordedAt: UNIT.temporality.recordedAt, validFrom: '2026-01-01T00:00:00.000Z', validTo: '2026-02-01T00:00:00.000Z' } });
  const next = makeUnit({
    ...UNIT,
    id: 'ku_new',
    temporality: { recordedAt: '2026-02-01T00:00:00.000Z', validFrom: '2026-02-01T00:00:00.000Z', supersedes: 'ku_old' },
    derivations: [{ from: 'ku_old', relation: 'supersedes' }],
  });
  assert.deepEqual(validateUnits([old, next]), []);
  assert.equal(isValidAt(old, '2026-01-15T00:00:00.000Z'), true);
  assert.equal(isValidAt(old, '2026-03-01T00:00:00.000Z'), false);
  assert.equal(isValidAt(next, '2026-03-01T00:00:00.000Z'), true);
});

test('breakdown: suma, reconciliación y ratio', () => {
  const components = {
    systemStatic: 100,
    toolSet: 50,
    workspaceState: 0,
    checkpoint: 0,
    memorySummary: 25,
    history: 75,
    observations: 0,
    userMessage: 10,
    overhead: 40,
  };
  assert.equal(sumBreakdown(components), 300);
  const reconciliation = reconcile(components, 330);
  assert.equal(reconciliation.delta, 30);
  assert.equal(reconciliation.ratio, 1.1);
});

test('replay: determinista y sin errores de integridad', () => {
  const first = runAll(SCENARIOS);
  const second = runAll(SCENARIOS);
  assert.equal(first.digest, second.digest);
  for (const scenario of first.scenarios) {
    for (const variant of scenario.runs) {
      assert.deepEqual(variant.integrity.traceErrors, []);
      assert.deepEqual(variant.integrity.auditErrors, []);
      assert.deepEqual(variant.integrity.provenanceErrors, []);
      assert.equal(variant.reproduced, true, `${scenario.scenarioId}/${variant.variantId}`);
    }
  }
});

test('S3: la acción sobre una decisión derogada se mide como obsoleta', () => {
  const run = runScenario(getScenario('s3-stale-decision'));
  const metrics = run.runs[0].metrics;
  assert.equal(metrics.staleness.decisionActions, 1);
  assert.equal(metrics.staleness.staleActions, 1);
  assert.equal(metrics.staleness.staleRate, 1);
  assert.equal(metrics.objectives.completionRate, 0);
});

test('S5: menos tokens no implica éxito', () => {
  const run = runScenario(getScenario('s5-capability-discovery'));
  const textual = run.runs.find((variant) => variant.variantId === 'catalog-textual').metrics;
  const native = run.runs.find((variant) => variant.variantId === 'native-tools').metrics;
  assert.ok(textual.cost.inputTokens < native.cost.inputTokens);
  assert.equal(textual.objectives.completionRate, 0);
  assert.equal(native.objectives.completionRate, 1);
});

test('S2: checkpoint evita re-ejecución y preserva la decisión', () => {
  const run = runScenario(getScenario('s2-interruption-continuity'));
  const missed = run.runs.find((variant) => variant.variantId === 'checkpoint-missed').metrics;
  const ok = run.runs.find((variant) => variant.variantId === 'checkpoint-ok').metrics;
  assert.equal(missed.continuity.reexecutedToolCalls, 1);
  assert.equal(missed.continuity.knowledgePreserved, 0);
  assert.equal(ok.continuity.reexecutedToolCalls, 0);
  assert.equal(ok.continuity.knowledgePreserved, 1);
});

test('S4: el gasto del hijo no se imputa al presupuesto del padre', () => {
  const run = runScenario(getScenario('s4-delegation-budget'));
  const metrics = run.runs[0].metrics;
  assert.equal(metrics.cost.inputTokens, 30_000);
  assert.equal(metrics.delegation.delegatedInputTokens, 30_000);
  assert.equal(metrics.delegation.familyInputTokens, 60_000);
  assert.equal(metrics.context.exhaustionEvents, 0);
  assert.equal(metrics.delegation.depthViolations, 1);
});
