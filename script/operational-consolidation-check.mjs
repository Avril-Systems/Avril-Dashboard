/**
 * S1–S4 — regresiones focalizadas de la consolidación operativa.
 *
 * Sin red, sin Convex y sin inferencia: fixtures locales sobre la lógica pura
 * que comparten servidor, rutas y UI. No sustituye la validación integral.
 *
 * Ejecutar: node --test script/operational-consolidation-check.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { selectScopedActivities } from '../convex/lib/activityScope.ts';
import {
  isCurrentActivity,
  pickAgentActivities,
  pickCurrentAndLastResult,
  resolveActivityAttribution,
} from '../src/lib/activityAttribution.ts';
import { humanActivityLabel, humanActivityName } from '../src/lib/activityDisplay.ts';
import { HARNESS_CATALOG, getActivityDef } from '../convex/lib/harnessActivities.ts';

const T = (s) => new Date(Date.parse('2026-12-07T00:00:00.000Z') + s * 1000).toISOString();

function activity(overrides = {}) {
  return {
    activityId: 'act_1',
    harnessType: 'marketing',
    activity: 'site_audit',
    title: 'Auditar sitio',
    status: 'queued',
    createdBy: 'swarm-strategy',
    createdAt: T(1),
    updatedAt: T(1),
    ...overrides,
  };
}

const AGENTS = [
  { agentKey: 'swarm-strategy', name: 'Avril', role: 'orchestrator' },
  { agentKey: 'marketing', name: 'Marketing', role: 'marketing' },
  { agentKey: 'marketing-2', name: 'Marketing 2', role: 'marketing' },
  { agentKey: 'analista', name: 'Analista', role: 'generic' },
];

// ── S1 · scope antes del límite ─────────────────────────────────────────────

test('S1: dos sesiones intercaladas y tenant con volumen ajeno muestran lo propio', () => {
  const rows = [
    activity({ activityId: 'ajena-1', organizationId: 'org-a', sessionId: 's2', createdAt: T(9) }),
    activity({ activityId: 'ajena-2', organizationId: 'org-a', sessionId: 's2', createdAt: T(8) }),
    activity({ activityId: 'propia-1', organizationId: 'org-a', sessionId: 's1', createdAt: T(2) }),
    activity({ activityId: 'ajena-3', organizationId: 'org-a', sessionId: 's2', createdAt: T(7) }),
    activity({ activityId: 'propia-2', organizationId: 'org-a', sessionId: 's1', createdAt: T(1) }),
  ];
  const scoped = selectScopedActivities(
    rows,
    { organizationId: 'org-a', sessionId: 's1' },
    2,
  );
  assert.deepEqual(scoped.map((row) => row.activityId), ['propia-1', 'propia-2']);
});

test('S1: no hay fuga cross-org aunque la sesión coincida en nombre', () => {
  const rows = [
    activity({ activityId: 'a', organizationId: 'org-a', sessionId: 's1', createdAt: T(2) }),
    activity({ activityId: 'b', organizationId: 'org-b', sessionId: 's1', createdAt: T(3) }),
    activity({ activityId: 'c', organizationId: 'org-b', sessionId: 's1', createdAt: T(4) }),
  ];
  const scoped = selectScopedActivities(rows, { organizationId: 'org-a', sessionId: 's1' }, 10);
  assert.deepEqual(scoped.map((row) => row.activityId), ['a']);
});

test('S1: el scope filtra antes del límite y ordena por fecha descendente', () => {
  const rows = [
    activity({ activityId: 'old', sessionId: 's1', createdAt: T(1) }),
    activity({ activityId: 'other', sessionId: 's2', createdAt: T(4) }),
    activity({ activityId: 'new', sessionId: 's1', createdAt: T(3) }),
    activity({ activityId: 'mid', sessionId: 's1', createdAt: T(2) }),
  ];
  const scoped = selectScopedActivities(rows, { sessionId: 's1' }, 2);
  assert.deepEqual(scoped.map((row) => row.activityId), ['new', 'mid']);
});

test('S1: paginación por before no repite ni mezcla filas', () => {
  const rows = [
    activity({ activityId: 't3', sessionId: 's1', createdAt: T(3) }),
    activity({ activityId: 't2', sessionId: 's1', createdAt: T(2) }),
    activity({ activityId: 't1', sessionId: 's1', createdAt: T(1) }),
  ];
  const scoped = selectScopedActivities(rows, { sessionId: 's1', before: T(2) }, 10);
  assert.deepEqual(scoped.map((row) => row.activityId), ['t1']);
});

// ── S1 · atribución ─────────────────────────────────────────────────────────

test('S1: agentKey explícito gana; createdBy no se usa como ejecutor', () => {
  const attribution = resolveActivityAttribution(
    activity({ agentKey: 'marketing', createdBy: 'swarm-strategy' }),
    AGENTS,
  );
  assert.equal(attribution.agentKey, 'marketing');
  assert.equal(attribution.source, 'agent');
  assert.equal(attribution.ambiguous, false);
});

test('S1: dos agentes del mismo arnés no se atribuyen por carril', () => {
  const attribution = resolveActivityAttribution(
    activity({ harnessType: 'marketing', executionHarnessType: 'marketing' }),
    AGENTS.filter((agent) => agent.agentKey !== 'swarm-strategy'),
  );
  assert.equal(attribution.agentKey, null);
  assert.equal(attribution.source, 'none');
  assert.equal(attribution.ambiguous, true);
});

test('S1: fallback por carril sólo con un agente inequívoco y queda marcado', () => {
  const attribution = resolveActivityAttribution(
    activity({ harnessType: 'marketing', executionHarnessType: 'marketing' }),
    [AGENTS[0], AGENTS[1], AGENTS[3]],
  );
  assert.equal(attribution.agentKey, 'marketing');
  assert.equal(attribution.source, 'lane');
});

test('S1: agente genérico no hereda trabajo de un especialista', () => {
  const rows = [
    activity({ activityId: 'marketing-1', agentKey: 'marketing' }),
    activity({ activityId: 'propia', agentKey: 'analista' }),
  ];
  const own = pickAgentActivities(rows, 'analista', AGENTS);
  assert.deepEqual(own.map((row) => row.activityId), ['propia']);
});

test('S1: completed no es trabajo actual; queued/running sí', () => {
  const rows = [
    activity({ activityId: 'done', agentKey: 'marketing', status: 'completed', updatedAt: T(3) }),
    activity({ activityId: 'queued', agentKey: 'marketing', status: 'queued', updatedAt: T(2) }),
  ];
  assert.equal(isCurrentActivity(rows[0].status), false);
  assert.equal(isCurrentActivity(rows[1].status), true);
  const { current, lastResult } = pickCurrentAndLastResult(rows);
  assert.equal(current.activityId, 'queued');
  assert.equal(lastResult.activityId, 'done');
});

// ── S2 · nombres humanos ────────────────────────────────────────────────────

test('S2: la UI usa la etiqueta del catálogo, no la clave interna', () => {
  const item = activity({ harnessType: 'marketing', activity: 'site_audit' });
  const def = HARNESS_CATALOG.marketing.activities.find((entry) => entry.key === 'site_audit') ?? getActivityDef('marketing');
  assert.equal(humanActivityName(item), def.label);
  assert.equal(humanActivityLabel(item), `${HARNESS_CATALOG.marketing.label} · ${def.label}`);
  assert.notEqual(humanActivityName(item), 'invoke_extension');
});
