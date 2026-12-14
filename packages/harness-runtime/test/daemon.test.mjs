import test from 'node:test';
import assert from 'node:assert/strict';

import { FileQueue, runDaemonOnce } from '../src/daemon.ts';

const PAYLOAD = {
  turnId: 'turn_q1',
  organizationId: 'org_q',
  sessionId: 'sess_q',
  agentKey: 'agent_q',
  message: 'hola',
};

test('P4: una cola, dos workers, un solo claim', async () => {
  const queue = await FileQueue.open(null);
  const item = await queue.enqueue(PAYLOAD, 1000);
  const first = await queue.claim('worker-a', 10_000, 1000);
  const second = await queue.claim('worker-b', 10_000, 1000);
  assert.equal(first?.id, item.id);
  assert.equal(second, null);
});

test('P4: lease vencido se recupera y se reclama de nuevo', async () => {
  const queue = await FileQueue.open(null);
  const item = await queue.enqueue(PAYLOAD, 1000);
  await queue.claim('worker-a', 5_000, 1000);
  assert.equal(await queue.claim('worker-b', 5_000, 5_000), null, 'el lease sigue vigente');
  const reclaimed = await queue.reclaimExpired(7_000);
  assert.equal(reclaimed, 1);
  const again = await queue.claim('worker-b', 5_000, 7_000);
  assert.equal(again?.id, item.id);
  assert.equal(again?.attempts, 2);
  assert.equal(again?.claimedBy, 'worker-b');
});

test('P4: el daemon ejecuta, completa y registra fallos', async () => {
  const queue = await FileQueue.open(null);
  await queue.enqueue(PAYLOAD, 1000);
  const seen = [];
  const ok = await runDaemonOnce({
    queue,
    workerId: 'w1',
    handler: async (item) => seen.push(item.payload.message),
    nowMs: () => 1000,
  });
  assert.equal(ok.claimed, true);
  assert.equal(ok.ok, true);
  assert.deepEqual(seen, ['hola']);
  assert.equal((await queue.list())[0].status, 'completed');

  await queue.enqueue({ ...PAYLOAD, turnId: 'turn_q2' }, 1000);
  const failed = await runDaemonOnce({
    queue,
    workerId: 'w1',
    handler: async () => {
      throw new Error('boom');
    },
    nowMs: () => 1000,
  });
  assert.equal(failed.ok, false);
  const failedItem = (await queue.list()).find((item) => item.turnId === 'turn_q2' || item.payload.turnId === 'turn_q2');
  assert.equal(failedItem.status, 'failed');
  assert.match(failedItem.error, /boom/);
});

test('P4: la cola persiste en disco y sobrevive a reapertura', async () => {
  const { mkdtemp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const dir = await mkdtemp(path.join(tmpdir(), 'avril-daemon-'));
  const file = path.join(dir, 'queue.json');
  const queue = await FileQueue.open(file);
  await queue.enqueue(PAYLOAD, 1000);
  const reopened = await FileQueue.open(file);
  assert.equal((await reopened.list()).length, 1);
  assert.equal((await reopened.claim('w2', 1000, 1000))?.payload.message, 'hola');
});

test('P4: scheduler encola por vencimiento sin ráfagas', async () => {
  const { Scheduler } = await import('../src/daemon.ts');
  const queue = await FileQueue.open(null);
  const scheduler = await Scheduler.open(null);
  await scheduler.add(PAYLOAD, 60_000, 0);
  assert.equal(await scheduler.tick(30_000, queue), 0);
  assert.equal(await scheduler.tick(60_000, queue), 1);
  assert.equal(await scheduler.tick(60_000, queue), 0, 'no debe reencolar en el mismo instante');
  assert.equal((await queue.list()).length, 1);
  assert.equal(await scheduler.tick(120_000, queue), 1);
});


test('P4: heartbeat se escribe y se lee', async () => {
  const { mkdtemp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const { writeHeartbeat, readHeartbeat } = await import('../src/daemon.ts');
  const dir = await mkdtemp(path.join(tmpdir(), 'avril-hb-'));
  const file = path.join(dir, 'heartbeat.json');
  assert.equal(await readHeartbeat(file), null);
  await writeHeartbeat(file, {
    workerId: 'w1',
    at: '2026-12-14T00:00:00.000Z',
    queue: { queued: 1, running: 0, failed: 0, completed: 3 },
    updatedAt: 1,
  });
  const heartbeat = await readHeartbeat(file);
  assert.equal(heartbeat.workerId, 'w1');
  assert.equal(heartbeat.queue.completed, 3);
});
