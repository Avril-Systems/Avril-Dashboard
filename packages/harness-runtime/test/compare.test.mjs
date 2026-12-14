import test from 'node:test';
import assert from 'node:assert/strict';

import { createLegacyContextEngine, createSelectionContextEngine } from '../src/context/engines.ts';
import { compareContextEngines } from '../src/context/compare.ts';
import { FakeSelectionProvider } from '../../harness-core/src/index.ts';

const SCOPE = { organizationId: 'org_ab', sessionId: 's', agentKey: 'a' };

test('P6: A/B de contexto mide evidencia recuperada y coste estimado', async () => {
  const request = {
    system: 'sistema',
    history: [
      { id: 'm1', role: 'user', content: 'precio vigente 35 USD', createdAt: '2026-01-01T00:00:00.000Z' },
      { id: 'm2', role: 'assistant', content: 'anotado', createdAt: '2026-01-01T00:00:01.000Z' },
    ],
    userText: '¿precio vigente?',
    scope: SCOPE,
    provider: new FakeSelectionProvider(),
  };
  const comparison = await compareContextEngines({
    legacy: createLegacyContextEngine(),
    candidate: createSelectionContextEngine(),
    request,
  });
  assert.deepEqual(comparison.legacy.selectedIds, []);
  assert.ok(comparison.candidate.selectedIds.includes('m1'));
  assert.ok(comparison.selectedIdsOnlyInCandidate.includes('m1'));
  assert.ok(comparison.estimatedTokens.delta > 0, 'la memoria recuperada añade tokens');
  assert.match(comparison.candidate.messages[0].content, /<memoria_recuperada/);
});
