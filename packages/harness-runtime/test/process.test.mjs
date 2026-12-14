import test from 'node:test';
import assert from 'node:assert/strict';

import { ProcessStore } from '../src/process.ts';

const FACT = { entity: 'plan', attribute: 'price', source: 'message:1', authority: 'user', confidence: 'confirmed' };

test('P7: bitemporalidad — vigencia y tiempo de transacción', async () => {
  const store = await ProcessStore.open(null);
  await store.create({ id: 'p1', organizationId: 'org', objective: 'renovar', owner: 'user:1', createdAt: '2026-01-01T00:00:00.000Z' });
  const f1 = await store.recordFact('p1', { ...FACT, value: 29, validFrom: '2026-01-01T00:00:00.000Z', recordedAt: '2026-01-01T00:00:00.000Z' });
  const f2 = await store.recordFact('p1', { ...FACT, value: 35, validFrom: '2026-02-01T00:00:00.000Z', recordedAt: '2026-02-01T00:00:00.000Z' });

  assert.equal(f2.supersedes, f1.id);
  assert.equal(store.get('p1').facts.find((fact) => fact.id === f1.id).validTo, null, 'los hechos no se mutan');

  assert.equal(store.factsAsOf('p1', '2026-01-15T00:00:00.000Z')[0].value, 29);
  assert.equal(store.factsAsOf('p1', '2026-03-01T00:00:00.000Z')[0].value, 35);
  // Eje de transacción: en enero solo existía lo registrado en enero.
  assert.equal(store.factsAsOf('p1', '2026-01-15T00:00:00.000Z', '2026-01-20T00:00:00.000Z')[0].value, 29);
  assert.equal(store.factsAsOf('p1', '2026-01-15T00:00:00.000Z', '2025-12-31T00:00:00.000Z').length, 0);
  // Marzo visto desde enero: el sistema aún creía 29 (no conocía el cambio).
  assert.equal(store.factsAsOf('p1', '2026-03-01T00:00:00.000Z', '2026-01-20T00:00:00.000Z')[0].value, 29);
});

test('P7: obligaciones vencidas en tick y cierre', async () => {
  const store = await ProcessStore.open(null);
  await store.create({ id: 'p2', organizationId: 'org', objective: 'onboarding', owner: 'user:1', createdAt: '2026-01-01T00:00:00.000Z' });
  const obligation = await store.addObligation('p2', { title: 'KYC', dueAt: '2026-01-10T00:00:00.000Z' });
  assert.equal(store.tick('p2', Date.parse('2026-01-05T00:00:00.000Z')).overdue.length, 0);
  assert.equal(store.tick('p2', Date.parse('2026-01-11T00:00:00.000Z')).overdue.length, 1);
  await store.completeObligation('p2', obligation.id, '2026-01-09T00:00:00.000Z');
  assert.equal(store.tick('p2', Date.parse('2026-01-11T00:00:00.000Z')).overdue.length, 0);
  const closed = await store.close('p2', '2026-01-20T00:00:00.000Z');
  assert.equal(closed.status, 'closed');
  assert.equal(closed.closedAt, '2026-01-20T00:00:00.000Z');
});


test('H2: la resolución bitemporal prioriza autoridad sobre registro', async () => {
  const store = await ProcessStore.open(null);
  await store.create({ id: 'p3', organizationId: 'org', objective: 'x', owner: 'u', createdAt: '2026-01-01T00:00:00.000Z' });
  // Contrato anterior vs instrucción de usuario posterior: gana el contrato.
  await store.recordFact('p3', { entity: 'plan', attribute: 'price', value: 35, validFrom: '2026-01-01T00:00:00.000Z', recordedAt: '2026-01-01T00:00:00.000Z', source: 'contract', authority: 'contract', confidence: 'confirmed' });
  await store.recordFact('p3', { entity: 'plan', attribute: 'price', value: 29, validFrom: '2026-01-01T00:00:00.000Z', recordedAt: '2026-02-01T00:00:00.000Z', source: 'chat', authority: 'user', confidence: 'confirmed' });
  const facts = store.factsAsOf('p3', '2026-03-01T00:00:00.000Z');
  assert.equal(facts.length, 1);
  assert.equal(facts[0].value, 35);
  assert.equal(facts[0].authority, 'contract');
});
