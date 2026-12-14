import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createConvexAuditPort,
  createConvexProvenancePort,
  createConvexTelemetryPort,
} from '../../../src/lib/harness/convexPorts.ts';

function fakeEvents() {
  const events = [];
  const deps = {
    listEvents: async () => events.slice(),
    appendEvent: async ({ type, payload }) => {
      events.push({ type, payload });
      return events.length;
    },
  };
  return { events, deps };
}

const unit = (id, derivations = []) => ({
  id,
  contractsVersion: '1.0.0',
  kind: 'fact',
  label: id,
  contentHash: 'a'.repeat(64),
  epistemic: { type: 'evidence', trust: 'confirmed', verification: { status: 'unverified', method: 'none', verifiedBy: null, verifiedAt: null } },
  origin: { type: 'tool', ref: `t:${id}` },
  authorship: { actorId: 'a' },
  temporality: { recordedAt: '2026-01-01T00:00:00.000Z' },
  evidence: [{ kind: 'tool_call', ref: `c:${id}` }],
  derivations,
  scope: { organizationId: 'org', sessionId: 'sess' },
});

test('Auditoría Convex: cadena persistida por turno sobre eventos', async () => {
  const { events, deps } = fakeEvents();
  const audit = createConvexAuditPort('sess', deps);
  const base = {
    version: '1.0.0', seq: 0, at: '2026-01-01T00:00:00.000Z', turnId: 't1',
    action: 'tool.completed', actor: 'user:1', target: 'echo', argsHash: null, resultHash: null, payloadHash: 'p',
  };
  const first = await audit.append(base);
  assert.equal(first.prevHash, '0'.repeat(64));
  const second = await audit.append({ ...base, seq: 1 });
  assert.equal(second.prevHash, first.hash);
  const chain = await audit.chain('t1');
  assert.equal(chain.recordCount, 2);
  assert.equal(chain.rootHash, second.hash);
  assert.equal(events.filter((event) => event.type === 'harness.audit').length, 2);
});

test('Provenance Convex: registra, enlaza y recupera vecindad', async () => {
  const { deps } = fakeEvents();
  const provenance = createConvexProvenancePort('sess', deps);
  await provenance.record(unit('ku_1'));
  await provenance.record(unit('ku_2'));
  await provenance.link('ku_2', 'ku_1', 'derived_from');
  const stored = await provenance.get('ku_2');
  assert.ok(stored.derivations.some((d) => d.from === 'ku_1' && d.relation === 'derived_from'));
  const neighborhood = await provenance.neighborhood('ku_2', 1);
  assert.deepEqual(neighborhood.map((item) => item.id).sort(), ['ku_1', 'ku_2']);
});

test('Telemetría Convex: spans y métricas se envían con flush', async () => {
  const { events, deps } = fakeEvents();
  const telemetry = createConvexTelemetryPort('sess', deps);
  const span = telemetry.span('model.call', { step: 1 });
  span.setAttribute('tokens', 42);
  span.end();
  telemetry.record('tool.count', 1);
  await telemetry.flush();
  assert.ok(events.some((event) => event.type === 'harness.telemetry' && event.payload.kind === 'span.start'));
  assert.ok(events.some((event) => event.type === 'harness.telemetry' && event.payload.kind === 'metric'));
});
