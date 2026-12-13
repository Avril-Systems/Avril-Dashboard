/**
 * Regresión del contador de estados del worker.
 *
 * Bug original: `finish()` hacía `stats.completed += 1` sin mirar el estado, así
 * que una actividad `blocked` aparecía como `completed` en el resumen final
 * (`blocked: 0, completed: 1`). Lo reportó Kevin en la revalidación E2E del
 * 2026-12-11 y quedó confirmado en `script/harness-worker.mjs`.
 *
 * El worker no se importa aquí a propósito: su módulo tiene efectos de arranque
 * (Convex, WebSocket, timers). La lógica vive en `harness-worker-stats.mjs`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FINISH_STATUSES,
  createWorkerStats,
  recordFinishedStatus,
} from './harness-worker-stats.mjs';

test('el resumen arranca en cero y con todos los contadores presentes', () => {
  const stats = createWorkerStats();
  for (const key of ['claims', 'claimHits', 'heartbeats', 'notifications', 'reconciles', 'requeues', 'completed', 'failed', 'blocked', 'errors']) {
    assert.equal(stats[key], 0, `${key} debe empezar en 0`);
  }
});

test('completed solo incrementa completed', () => {
  const stats = recordFinishedStatus(createWorkerStats(), 'completed');
  assert.equal(stats.completed, 1);
  assert.equal(stats.failed, 0);
  assert.equal(stats.blocked, 0);
  assert.equal(stats.errors, 0);
});

test('regresión: blocked incrementa blocked y NO completed', () => {
  const stats = recordFinishedStatus(createWorkerStats(), 'blocked');
  assert.equal(stats.blocked, 1);
  assert.equal(stats.completed, 0, 'una actividad blocked no puede contarse como completed');
  assert.equal(stats.failed, 0);
});

test('failed incrementa failed y NO completed', () => {
  const stats = recordFinishedStatus(createWorkerStats(), 'failed');
  assert.equal(stats.failed, 1);
  assert.equal(stats.completed, 0);
  assert.equal(stats.blocked, 0);
});

test('un estado desconocido cuenta como error de observabilidad, no como completed', () => {
  const stats = recordFinishedStatus(createWorkerStats(), 'deferred');
  assert.equal(stats.errors, 1);
  assert.equal(stats.completed, 0);
  assert.equal(stats.failed, 0);
  assert.equal(stats.blocked, 0);
});

test('secuencia del E2E de Kevin: una blocked y una completed se reportan por separado', () => {
  const stats = createWorkerStats();
  recordFinishedStatus(stats, 'blocked');
  recordFinishedStatus(stats, 'completed');
  assert.deepEqual(
    { completed: stats.completed, failed: stats.failed, blocked: stats.blocked },
    { completed: 1, failed: 0, blocked: 1 },
  );
});

test('no toca contadores ajenos al desenlace', () => {
  const stats = createWorkerStats();
  stats.claims = 7;
  stats.requeues = 3;
  recordFinishedStatus(stats, 'blocked');
  assert.equal(stats.claims, 7);
  assert.equal(stats.requeues, 3);
});

test('FINISH_STATUSES cubre exactamente los tres estados de cierre', () => {
  assert.deepEqual([...FINISH_STATUSES].sort(), ['blocked', 'completed', 'failed']);
});
