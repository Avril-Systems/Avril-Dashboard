/**
 * G3 — validación pura de aprobaciones de escritura de Extensions.
 *
 * No toca Convex ni red: comprueba el binding operación/argumentos/org/sesión/
 * agente, la expiración y el uso único.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EXTENSION_WRITE_PROPOSAL_TOOL,
  canonicalJson,
  validateExtensionApproval,
} from '../convex/lib/extensionApproval.ts';

const now = 1_800_000_000_000;

function proposal(overrides = {}) {
  return {
    status: 'executing',
    organizationId: 'org-1',
    sessionId: 'session-1',
    agentKey: 'marketing',
    tool: EXTENSION_WRITE_PROPOSAL_TOOL,
    args: {
      extensionKey: 'venice',
      toolId: 'venice_generate_image',
      args: { model: 'venice-sd35', width: 1024, height: 1024 },
    },
    expiresAt: now + 60_000,
    approvalActivityId: null,
    ...overrides,
  };
}

function context(overrides = {}) {
  return {
    organizationId: 'org-1',
    sessionId: 'session-1',
    agentKey: 'marketing',
    extensionKey: 'venice',
    toolId: 'venice_generate_image',
    args: { height: 1024, width: 1024, model: 'venice-sd35' },
    now,
    ...overrides,
  };
}

test('canonicalJson: orden de claves y undefined no cambian la firma', () => {
  assert.equal(canonicalJson({ b: 2, a: 1 }), canonicalJson({ a: 1, b: 2 }));
  assert.equal(canonicalJson({ a: 1, b: undefined }), canonicalJson({ a: 1 }));
  assert.equal(canonicalJson([1, { b: 2, a: 1 }]), canonicalJson([1, { a: 1, b: 2 }]));
  assert.notEqual(canonicalJson({ a: 1 }), canonicalJson({ a: 2 }));
});

test('aprobación válida queda atada a operación y argumentos', () => {
  assert.equal(validateExtensionApproval({ proposal: proposal(), context: context() }).ok, true);
});

test('aprobación: rechaza otra organización, sesión o agente', () => {
  for (const override of [
    { organizationId: 'org-2' },
    { sessionId: 'session-2' },
    { agentKey: 'support' },
  ]) {
    const decision = validateExtensionApproval({
      proposal: proposal(),
      context: context(override),
    });
    assert.equal(decision.ok, false);
    assert.equal(decision.code, 'approval_scope_mismatch');
  }
});

test('aprobación: rechaza otra herramienta, otra capacidad o args distintos', () => {
  assert.equal(
    validateExtensionApproval({ proposal: proposal(), context: context({ toolId: 'otra' }) }).code,
    'approval_args_mismatch',
  );
  assert.equal(
    validateExtensionApproval({ proposal: proposal(), context: context({ extensionKey: 'otra' }) }).code,
    'approval_args_mismatch',
  );
  assert.equal(
    validateExtensionApproval({
      proposal: proposal(),
      context: context({ args: { model: 'otro', width: 1024, height: 1024 } }),
    }).code,
    'approval_args_mismatch',
  );
});

test('aprobación: expirada, usada o no reclamada no autoriza', () => {
  assert.equal(
    validateExtensionApproval({ proposal: proposal({ expiresAt: now }), context: context() }).code,
    'approval_expired',
  );
  assert.equal(
    validateExtensionApproval({ proposal: proposal({ approvalActivityId: 'act_1' }), context: context() }).code,
    'approval_used',
  );
  assert.equal(
    validateExtensionApproval({ proposal: proposal({ status: 'pending' }), context: context() }).code,
    'approval_not_executing',
  );
  assert.equal(
    validateExtensionApproval({ proposal: proposal({ status: 'executed' }), context: context() }).code,
    'approval_not_executing',
  );
});

test('aprobación: no cubre otras tools del agente', () => {
  const decision = validateExtensionApproval({
    proposal: proposal({ tool: 'assign_activity' }),
    context: context(),
  });
  assert.equal(decision.ok, false);
  assert.equal(decision.code, 'approval_tool_mismatch');
});
