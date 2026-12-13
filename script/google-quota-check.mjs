/**
 * Cuota interna de Google MCP: 100 llamadas/org/servicio/día por defecto,
 * configurable por extensión y por entorno. Se valida en el encolado real de
 * Extensions (no en el worker), antes de insertar la actividad.
 */
import './ts-resolver.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_DAILY_QUOTA,
  MAX_DAILY_QUOTA,
  consumeIntegrationQuota,
  quotaDay,
  resolveDailyQuota,
} from '../convex/lib/integrationQuota.ts';
import { createFakeDb, seedOrganization, setOAuthEnv, ACTORS, ORG_A } from './oauth-test-support.mjs';

const env = setOAuthEnv();
const { enqueueExtensionInvocationServer } = await import('../convex/extensions.ts');

test('la cuota por defecto es 100 y es configurable/capeada', () => {
  assert.equal(DEFAULT_DAILY_QUOTA, 100);
  assert.equal(resolveDailyQuota(undefined, undefined), 100);
  assert.equal(resolveDailyQuota({ dailyQuota: 7 }, '200'), 7);
  assert.equal(resolveDailyQuota({}, '25'), 25);
  assert.equal(resolveDailyQuota({ dailyQuota: 0 }, undefined), 100);
  assert.equal(resolveDailyQuota({ dailyQuota: 999_999 }, undefined), MAX_DAILY_QUOTA);
});

test('consumeIntegrationQuota cuenta por org/proveedor/servicio/día', async () => {
  const db = createFakeDb();
  const day = quotaDay();
  for (let i = 0; i < 3; i += 1) {
    const decision = await consumeIntegrationQuota(
      { db },
      { organizationId: ORG_A, provider: 'google', service: 'google-gmail', limit: 3, now: Date.now() },
    );
    assert.equal(decision.allowed, true);
    assert.equal(decision.used, i + 1);
  }
  const denied = await consumeIntegrationQuota(
    { db },
    { organizationId: ORG_A, provider: 'google', service: 'google-gmail', limit: 3, now: Date.now() },
  );
  assert.equal(denied.allowed, false);
  assert.equal(denied.used, 3);
  assert.equal(denied.day, day);

  const otherService = await consumeIntegrationQuota(
    { db },
    { organizationId: ORG_A, provider: 'google', service: 'google-calendar', limit: 3, now: Date.now() },
  );
  assert.equal(otherService.allowed, true);
  assert.equal(otherService.used, 1);

  const otherOrg = await consumeIntegrationQuota(
    { db },
    { organizationId: 'org-otra', provider: 'google', service: 'google-gmail', limit: 3, now: Date.now() },
  );
  assert.equal(otherOrg.allowed, true);
  assert.equal(otherOrg.used, 1);
});

function seedGoogleExtension(dailyQuota = 2) {
  const db = createFakeDb(seedOrganization());
  db.tables.orchestrationSessions = [
    { _id: 'orchestrationSessions:session_a', organizationId: ORG_A },
  ];
  db.tables.orchestrationAgents = [
    {
      _id: 'orchestrationAgents:agent_a',
      sessionId: 'orchestrationSessions:session_a',
      agentKey: 'research',
      role: 'research',
    },
  ];
  db.tables.extensions = [
    {
      _id: 'extensions:google-gmail',
      organizationId: ORG_A,
      key: 'google-gmail',
      name: 'Google Workspace · Gmail',
      type: 'mcp',
      endpointUrl: 'https://gmailmcp.googleapis.com/mcp/v1self',
      authMode: 'oauth',
      authProvider: 'google',
      config: { provider: 'google', service: 'gmail', dailyQuota },
      enabled: true,
      tools: [{ name: 'search_threads', permission: 'read', requiresHumanApproval: false }],
    },
  ];
  db.tables.agentExtensionAssignments = [
    {
      _id: 'agentExtensionAssignments:1',
      organizationId: ORG_A,
      sessionId: 'orchestrationSessions:session_a',
      agentKey: 'research',
      extensionId: 'extensions:google-gmail',
      enabled: true,
      allowedTools: ['search_threads'],
    },
  ];
  return db;
}

async function enqueue(db, args) {
  return enqueueExtensionInvocationServer._handler(
    { db },
    {
      serverSecret: env.CONVEX_SERVER_SECRET,
      actorAddress: ACTORS.admin,
      tenantId: 'tenant-test',
      workspaceId: 'ws-test',
      sessionId: 'orchestrationSessions:session_a',
      agentKey: 'research',
      extensionId: 'extensions:google-gmail',
      toolId: 'search_threads',
      args,
      harnessType: 'research',
      forceNew: true,
    },
  );
}

test('el encolado real corta al superar la cuota diaria de Google', async () => {
  const db = seedGoogleExtension(2);
  const first = await enqueue(db, { query: 'uno' });
  assert.equal(first.status, 'queued');
  const second = await enqueue(db, { query: 'dos' });
  assert.equal(second.status, 'queued');
  await assert.rejects(() => enqueue(db, { query: 'tres' }), /cuota|quota/i);
  assert.equal(db.tables.integrationUsage.length, 1);
  assert.equal(db.tables.integrationUsage[0].count, 2);
  assert.equal(db.tables.integrationUsage[0].service, 'google-gmail');
});

test('la cuota no aplica a proveedores que no son Google', async () => {
  const db = seedGoogleExtension(1);
  db.tables.extensions[0].authProvider = 'digitalocean';
  db.tables.extensions[0].endpointUrl = 'https://actions.do-ai.run/mcp';
  db.tables.extensions[0].config = { dailyQuota: 1 };
  await enqueue(db, { query: 'uno' });
  const second = await enqueue(db, { query: 'dos' });
  assert.equal(second.status, 'queued');
  assert.equal(db.tables.integrationUsage?.length ?? 0, 0);
});
