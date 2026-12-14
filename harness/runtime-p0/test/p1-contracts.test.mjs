import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CONTRACTS_VERSION,
  EPISTEMIC_TYPES,
  PROVENANCE_VERSION,
  validateKnowledgeUnit,
  validateKnowledgeGraph,
  isVerified,
  isValidAt,
  validateContextSelectionRequest,
  validateContextSelectionResponse,
  CONTEXT_SELECTION_PROVIDER_VERSION,
} from '../../../packages/harness-contracts/src/index.ts';
import {
  computeFamilyBudget,
  FakeModel,
  FakeSelectionProvider,
  FakeToolExecutor,
  InMemoryAudit,
  InMemoryProvenance,
  InMemoryStore,
  InMemoryTelemetry,
  NullSelectionProvider,
} from '../../../packages/harness-core/src/index.ts';
import { TurnBudget as TurnBudgetFromShim } from '../../../src/modules/memory/budget.ts';
import { TurnBudget as TurnBudgetFromCore } from '../../../packages/harness-core/src/budget/turnBudget.ts';
import { readMemoryConfig as configFromShim } from '../../../src/modules/memory/config.ts';
import { readMemoryConfig as configFromCore } from '../../../packages/harness-core/src/budget/config.ts';
import { runScenario } from '../lib/replay.mjs';
import { getScenario } from '../scenarios/index.mjs';

const SCOPE = { organizationId: 'org_test', sessionId: 'sess_test' };

function unit(overrides = {}) {
  return {
    id: 'ku_1',
    contractsVersion: PROVENANCE_VERSION,
    kind: 'tool_result',
    label: 'observación',
    contentHash: 'a'.repeat(64),
    epistemic: {
      type: 'observation',
      trust: 'confirmed',
      verification: {
        status: 'unverified',
        method: 'none',
        verifiedBy: null,
        verifiedAt: null,
        note: null,
      },
    },
    origin: { type: 'tool', ref: 'tool:1' },
    authorship: { actorId: 'agent:test' },
    temporality: { recordedAt: '2026-01-01T00:00:00.000Z' },
    evidence: [{ kind: 'tool_call', ref: 'call:1' }],
    derivations: [],
    scope: SCOPE,
    ...overrides,
  };
}

test('contratos: versión y cinco tipos epistémicos', () => {
  assert.equal(CONTRACTS_VERSION, '1.0.0');
  assert.deepEqual([...EPISTEMIC_TYPES], ['evidence', 'observation', 'claim', 'interpretation', 'derived']);
});

test('provenance: el hash prueba integridad, no veracidad', () => {
  const candidate = unit();
  assert.deepEqual(validateKnowledgeUnit(candidate), []);
  assert.equal(isVerified(candidate), false, 'un hash válido no verifica la unidad');

  const verified = unit({
    epistemic: {
      type: 'observation',
      trust: 'confirmed',
      verification: {
        status: 'verified',
        method: 'execution',
        verifiedBy: { id: 'system:tool-runtime', kind: 'system' },
        verifiedAt: '2026-01-01T00:00:00.000Z',
      },
    },
  });
  assert.deepEqual(validateKnowledgeUnit(verified), []);
  assert.equal(isVerified(verified), true);
});

test('provenance: una verificación sin actor es inválida', () => {
  const broken = unit({
    epistemic: {
      type: 'claim',
      trust: 'confirmed',
      verification: { status: 'verified', method: 'human_attestation', verifiedBy: null, verifiedAt: null },
    },
  });
  const errors = validateKnowledgeUnit(broken);
  assert.ok(errors.some((error) => /verifiedBy/.test(error)));
  assert.ok(errors.some((error) => /verifiedAt/.test(error)));
});

test('provenance: sin epistemic no se acepta', () => {
  const broken = unit({ epistemic: undefined });
  assert.ok(validateKnowledgeUnit(broken).some((error) => /epistemic/.test(error)));
});

test('provenance: grafo exige validTo al superseder y referencias existentes', () => {
  const old = unit({ id: 'ku_old', kind: 'decision' });
  const next = unit({
    id: 'ku_new',
    kind: 'decision',
    temporality: {
      recordedAt: '2026-02-01T00:00:00.000Z',
      validFrom: '2026-02-01T00:00:00.000Z',
      validTo: null,
      supersedes: 'ku_old',
    },
    derivations: [{ from: 'ku_old', relation: 'supersedes' }],
  });
  assert.ok(validateKnowledgeGraph([old, next]).some((error) => /validTo/.test(error)));

  const withValidTo = { ...old, temporality: { ...old.temporality, validTo: '2026-02-01T00:00:00.000Z' } };
  assert.deepEqual(validateKnowledgeGraph([withValidTo, next]), []);
  assert.equal(isValidAt(withValidTo, '2026-01-15T00:00:00.000Z'), true);
  assert.equal(isValidAt(withValidTo, '2026-03-01T00:00:00.000Z'), false);

  const broken = unit({ id: 'ku_broken', derivations: [{ from: 'ku_missing', relation: 'derived_from' }] });
  assert.ok(validateKnowledgeGraph([broken]).some((error) => /inexistente/.test(error)));
});

test('context selection: interfaz versionada rechaza versiones distintas', () => {
  const request = {
    providerVersion: CONTEXT_SELECTION_PROVIDER_VERSION,
    scope: SCOPE,
    query: 'precio vigente',
    candidates: [
      { id: 'c1', text: 'precio 29', kind: 'message' },
      { id: 'c2', text: 'precio 35 addendum', kind: 'message' },
    ],
    tokenBudget: 1_200,
    maxItems: 2,
  };
  assert.deepEqual(validateContextSelectionRequest(request), []);

  const wrongVersion = { ...request, providerVersion: '0.9.0' };
  assert.ok(validateContextSelectionRequest(wrongVersion).some((error) => /incompatible/.test(error)));

  const outOfSet = {
    providerVersion: CONTEXT_SELECTION_PROVIDER_VERSION,
    selected: [{ id: 'c9', score: 0.9 }],
    provider: { name: 'x', version: '1.0.0' },
    degraded: false,
  };
  assert.ok(validateContextSelectionResponse(request, outOfSet).some((error) => /fuera del conjunto/.test(error)));
});

test('context selection: fake determinista y null degrada sin romper', async () => {
  const request = {
    providerVersion: CONTEXT_SELECTION_PROVIDER_VERSION,
    scope: SCOPE,
    query: 'precio vigente addendum',
    candidates: [
      { id: 'c1', text: 'precio 29', kind: 'message' },
      { id: 'c2', text: 'precio 35 addendum', kind: 'message' },
      { id: 'c3', text: 'sin relación', kind: 'message' },
    ],
    tokenBudget: 1_200,
    maxItems: 2,
  };
  const fake = new FakeSelectionProvider();
  const first = await fake.select(request);
  const second = await fake.select(request);
  assert.deepEqual(first, second);
  assert.equal(first.selected[0].id, 'c2');
  assert.deepEqual(validateContextSelectionResponse(request, first), []);

  const nullProvider = new NullSelectionProvider();
  const degraded = await nullProvider.select();
  assert.deepEqual(degraded.selected, []);
  assert.equal(degraded.degraded, true);
});

test('presupuesto de familia: reproduce S4 y no activa enforcement', () => {
  const snapshot = computeFamilyBudget({
    missionId: 'mission_s4',
    authorizedTokens: 48_000,
    parentConsumedTokens: 30_000,
    reservedTokens: 0,
    globalAuthorizedTokens: 96_000,
    delegations: [
      { delegationId: 'd1', childAgentKey: 'prospecting', status: 'completed', inputTokens: 30_000, outputTokens: 1_200 },
      { delegationId: 'd2', childAgentKey: 'b2b', status: 'cancelled', inputTokens: 99_999, outputTokens: 0 },
      { delegationId: 'd3', childAgentKey: 'support', status: 'queued', inputTokens: 5_000, outputTokens: 0 },
    ],
  });
  assert.equal(snapshot.delegatedInputTokens, 30_000);
  assert.equal(snapshot.delegatedOutputTokens, 1_200);
  assert.equal(snapshot.familyConsumedTokens, 61_200);
  assert.equal(snapshot.overParentBudget, true);
  assert.equal(snapshot.overGlobalBudget, false);
  assert.equal(snapshot.globalRemainingTokens, 34_800);
  assert.equal(snapshot.enforcement, 'none');
});

test('puertos: los fakes componen sin red ni persistencia', async () => {
  const store = new InMemoryStore(SCOPE);
  const session = await store.getSession(SCOPE);
  assert.equal(session?.organizationId, SCOPE.organizationId);
  const reservation = await store.reserveBudget({ scope: SCOPE, estimatedTokens: 1_000, idempotencyKey: 'k1' });
  assert.equal(reservation.ok, true);

  const model = new FakeModel([
    {
      text: 'hola',
      toolCalls: [],
      finishReason: 'stop',
      usage: { promptTokens: 10, completionTokens: 2 },
    },
  ]);
  const response = await model.call({ provider: 'fake', model: 'fake', messages: [] }, new AbortController().signal);
  assert.equal(response.text, 'hola');
  assert.equal(model.capabilities('fake', 'fake').nativeTools, true);

  const tools = new FakeToolExecutor();
  const outcome = await tools.execute(
    { callId: 'c1', tool: 'read', args: {}, argsHash: 'a' },
    { scope: SCOPE, actor: { id: 'agent:test', kind: 'agent' }, turnId: 't1', signal: new AbortController().signal },
  );
  assert.equal(outcome.ok, true);
  assert.equal(tools.executed.length, 1);

  const provenance = new InMemoryProvenance();
  await provenance.record(unit({ id: 'ku_a' }));
  await provenance.record(unit({ id: 'ku_b', derivations: [{ from: 'ku_a', relation: 'derived_from' }] }));
  assert.equal((await provenance.neighborhood('ku_b', 2)).length, 2);

  const audit = new InMemoryAudit();
  await audit.append({
    version: '1.0.0',
    seq: 0,
    at: '2026-01-01T00:00:00.000Z',
    turnId: 't1',
    action: 'tool.completed',
    actor: 'agent:test',
    target: 'read',
    argsHash: 'a',
    resultHash: 'r',
    payloadHash: 'p',
  });
  const chain = await audit.chain('t1');
  assert.equal(chain?.recordCount, 1);
  assert.equal((await audit.anchor('t1')).anchored, false);

  const telemetry = new InMemoryTelemetry();
  telemetry.record('tokens', 1);
  telemetry.span('turn').setAttribute('a', 1);
  assert.equal(telemetry.metrics.length, 1);
});

test('compatibilidad: los shims y el núcleo exportan la misma implementación', () => {
  assert.equal(TurnBudgetFromShim, TurnBudgetFromCore);
  assert.equal(configFromShim, configFromCore);
  const config = configFromShim({});
  const budget = new TurnBudgetFromShim({ ...config, turnInputBudgetTokens: 48_000 });
  assert.equal(budget.reserve(17_549).ok, true);
});

test('P0 usa contratos v1: todas las unidades declaran epistemic y validan', () => {
  const run = runScenario(getScenario('s1-context-exhaustion'));
  const units = run.runs[0].turns.flatMap((turn) => turn.provenance.units);
  assert.ok(units.length > 0);
  for (const item of units) {
    assert.equal(item.contractsVersion, PROVENANCE_VERSION);
    assert.ok(EPISTEMIC_TYPES.includes(item.epistemic.type));
  }
  assert.deepEqual(validateKnowledgeGraph(units), []);
});
