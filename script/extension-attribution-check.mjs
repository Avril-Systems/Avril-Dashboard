import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveExtensionHarnessType } from '../convex/lib/extensionAttribution.ts';

test('extension_invoke del orquestador se atribuye al orquestador', () => {
  assert.equal(resolveExtensionHarnessType(undefined, 'orchestrator'), 'orchestrator');
  assert.equal(resolveExtensionHarnessType(null, 'orchestrator'), 'orchestrator');
});

test('extension_invoke de un arnés conserva el arnés solicitado o su rol', () => {
  assert.equal(resolveExtensionHarnessType('marketing', 'marketing'), 'marketing');
  assert.equal(resolveExtensionHarnessType(undefined, 'prospecting'), 'prospecting');
});

test('solo cae en support si no hay rol reconocible', () => {
  assert.equal(resolveExtensionHarnessType(undefined, undefined), 'support');
  assert.equal(resolveExtensionHarnessType('crm', 'viewer'), 'support');
});
