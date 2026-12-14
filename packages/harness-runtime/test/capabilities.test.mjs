import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { FakeModel } from '../../harness-core/src/index.ts';
import { MetacognitionStore, runReflectionCycle } from '../src/metacognition.ts';
import { JsonProvenanceStore } from '../src/provenanceStore.ts';
import { JsonAuditStore } from '../src/auditStore.ts';

const SCOPE = { organizationId: 'org_cap', sessionId: 's', agentKey: 'a' };

function unit(id) {
  return {
    id,
    contractsVersion: '1.0.0',
    kind: 'tool_result',
    label: id,
    contentHash: 'a'.repeat(64),
    epistemic: {
      type: 'observation',
      trust: 'confirmed',
      verification: { status: 'unverified', method: 'none', verifiedBy: null, verifiedAt: null },
    },
    origin: { type: 'tool', ref: `t:${id}` },
    authorship: { actorId: 'agent:test' },
    temporality: { recordedAt: '2026-01-01T00:00:00.000Z' },
    evidence: [{ kind: 'tool_call', ref: `c:${id}` }],
    derivations: [],
    scope: { organizationId: 'org_cap' },
  };
}

test('Metacognición: ciclo válido persiste lecciones y selecciona por léxico', async () => {
  const store = await MetacognitionStore.open(null);
  const model = new FakeModel([
    {
      text: '```json\n{"lessons":[{"text":"El precio vigente debe citarse del addendum","confidence":"observed"},{"text":"No reutilizar presupuestos vencidos","confidence":"tentative"}]}\n```',
      toolCalls: [],
      finishReason: 'stop',
      usage: { promptTokens: 100, completionTokens: 40 },
    },
  ]);
  const result = await runReflectionCycle({
    model,
    store,
    scope: SCOPE,
    experience: 'El turno usó un precio derogado y repitió una tool.',
    source: 'process:p1',
    now: '2026-12-14T00:00:00.000Z',
  });
  assert.equal(result.ok, true);
  assert.equal(result.lessons.length, 2);
  const selected = store.select(SCOPE, '¿cuál es el precio vigente del addendum?');
  assert.equal(selected.length, 1);
  assert.match(selected[0].text, /addendum/);
});

test('Metacognición: JSON inválido no persiste nada', async () => {
  const store = await MetacognitionStore.open(null);
  const model = new FakeModel([
    { text: 'no soy json', toolCalls: [], finishReason: 'stop', usage: { promptTokens: 10, completionTokens: 2 } },
  ]);
  const result = await runReflectionCycle({ model, store, scope: SCOPE, experience: 'x', source: 's' });
  assert.equal(result.ok, false);
  assert.equal(store.list(SCOPE).length, 0);
});

test('Provenance persistente: registra, enlaza y reabre', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'avril-prov-'));
  const file = path.join(dir, 'provenance.json');
  const store = await JsonProvenanceStore.open(file);
  await store.record(unit('ku_1'));
  await store.record(unit('ku_2'));
  await store.link('ku_1', 'ku_2', 'derived_from');
  const reopened = await JsonProvenanceStore.open(file);
  const target = await reopened.get('ku_2');
  assert.equal(target.derivations.length, 1);
  assert.equal(target.derivations[0].from, 'ku_1');
  assert.equal((await reopened.neighborhood('ku_2', 2)).length, 2);
});


test('H2: auditoría persistente conserva la cadena al reabrir', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'avril-audit-'));
  const file = path.join(dir, 'audit.json');
  const store = await JsonAuditStore.open(file);
  const base = {
    version: '1.0.0',
    at: '2026-01-01T00:00:00.000Z',
    turnId: 'turn_a',
    action: 'tool.completed',
    actor: 'agent:test',
    target: 'echo',
    argsHash: 'a',
    resultHash: 'r',
    payloadHash: 'p',
  };
  await store.append({ ...base, seq: 0 });
  await store.append({ ...base, seq: 1 });
  const reopened = await JsonAuditStore.open(file);
  const chain = await reopened.chain('turn_a');
  assert.equal(chain.recordCount, 2);
  assert.equal(chain.records[1].prevHash, chain.records[0].hash);
  assert.equal((await reopened.anchor('turn_a')).anchored, false);
});
