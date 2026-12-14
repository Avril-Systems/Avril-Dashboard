import test from 'node:test';
import assert from 'node:assert/strict';

import { resolveProfile } from '../src/profiles.ts';

test('P8: perfiles local, server y seat', () => {
  const local = resolveProfile({});
  assert.equal(local.name, 'local');
  assert.equal(local.storage, 'file');
  assert.equal(local.api.host, '127.0.0.1');

  const server = resolveProfile({ AVRIL_PROFILE: 'server', AVRIL_API_PORT: '9000' });
  assert.equal(server.name, 'server');
  assert.equal(server.storage, 'convex');
  assert.equal(server.api.host, '0.0.0.0');
  assert.equal(server.api.port, 9000);

  const seat = resolveProfile({ AVRIL_PROFILE: 'seat', AVRIL_DAEMON_INTERVAL_MS: '2500' });
  assert.equal(seat.name, 'seat');
  assert.equal(seat.daemon.intervalMs, 2500);

  const invalid = resolveProfile({ AVRIL_PROFILE: 'nope' });
  assert.equal(invalid.name, 'local');
});

test('P8: overrides de RootRouter e inferencia', () => {
  const off = resolveProfile({ AVRIL_ROOTROUTER: '0', AVRIL_FAKE: '1' });
  assert.equal(off.rootrouter, false);
  assert.equal(off.inference, 'fake');
});
