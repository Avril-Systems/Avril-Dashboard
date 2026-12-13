/**
 * Gateway en Extensions: target autorizado por organización, cuota y resolver.
 *
 * Ejecuta los handlers reales de `convex/extensions.ts` contra una base
 * simulada (sin deployment).
 */
import './ts-resolver.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTORS,
  ORG_A,
  ORG_B,
  createFakeDb,
  expectRejection,
  seedOrganization,
  setOAuthEnv,
} from './oauth-test-support.mjs';

const env = setOAuthEnv();
const SERVER = env.CONVEX_SERVER_SECRET;
const ENDPOINT = 'https://actions.do-ai.run/mcp/endpoint/2393f6ed-6664-41e2-af58-029a74bdcfa7';
const ACTOR = 'avril.systems';

const {
  upsertGatewayTargetServer,
  upsertExtensionServer,
  assignExtensionToAgentServer,
  resolveExtensionInvocationServer,
  enqueueExtensionInvocationServer,
  assertExtensionAdminServer,
} = await import('../convex/extensions.ts');

function seed() {
  const db = createFakeDb(seedOrganization());
  db.tables.orchestrationSessions = [{ _id: 'orchestrationSessions:s1', organizationId: ORG_A }];
  db.tables.orchestrationAgents = [
    { _id: 'orchestrationAgents:a1', sessionId: 'orchestrationSessions:s1', agentKey: 'prospecting', role: 'prospecting' },
  ];
  db.tables.users.push({ _id: 'users:admin_b', walletAddress: '0xadmin_b' });
  db.tables.memberships.push({ _id: 'memberships:b1', organizationId: ORG_B, userId: 'users:admin_b', role: 'admin' });
  return db;
}

function targetArgs(overrides = {}) {
  return {
    serverSecret: SERVER,
    actorAddress: ACTORS.admin,
    organizationId: ORG_A,
    provider: 'digitalocean',
    endpointUrl: ENDPOINT,
    actorId: ACTOR,
    enabled: true,
    ...overrides,
  };
}

function extensionArgs(overrides = {}) {
  return {
    serverSecret: SERVER,
    actorAddress: ACTORS.admin,
    organizationId: ORG_A,
    key: 'digitalocean-action-gateway',
    name: 'DigitalOcean Action Gateway',
    type: 'mcp',
    endpointUrl: ENDPOINT,
    config: { dailyQuota: 2 },
    tools: [{ name: 'gmail_list_labels', permission: 'read', requiresHumanApproval: false }],
    authMode: 'gateway',
    authProvider: 'digitalocean',
    authActorId: ACTOR,
    enabled: true,
    actor: ACTORS.admin,
    ...overrides,
  };
}

async function setup() {
  const db = seed();
  const target = await upsertGatewayTargetServer._handler({ db }, targetArgs());
  const ext = await upsertExtensionServer._handler({ db }, extensionArgs());
  await assignExtensionToAgentServer._handler(
    { db },
    {
      serverSecret: SERVER,
      actorAddress: ACTORS.admin,
      organizationId: ORG_A,
      sessionId: 'orchestrationSessions:s1',
      agentKey: 'prospecting',
      extensionId: ext.extensionId,
      enabled: true,
      allowedTools: ['gmail_list_labels'],
      actor: ACTORS.admin,
    },
  );
  return { db, target, ext };
}

test('el admin fija target y registra la extensión gateway', async () => {
  const { db, target, ext } = await setup();
  assert.equal(target.created, true);
  assert.equal(ext.created, true);
  const row = db.tables.extensions.find((e) => e._id === ext.extensionId);
  assert.equal(row.authMode, 'gateway');
  assert.equal(row.authActorId, ACTOR);
});

test('un operator no puede fijar el target ni registrar la extensión', async () => {
  const db = seed();
  await expectRejection(
    upsertGatewayTargetServer._handler({ db }, targetArgs({ actorAddress: ACTORS.operator })),
    /forbidden|Rol insuficiente/,
  );
  await expectRejection(
    upsertExtensionServer._handler({ db }, extensionArgs({ actorAddress: ACTORS.operator })),
    /forbidden|Rol insuficiente/,
  );
});

test('la extensión no puede usar un endpoint/actor distintos del target', async () => {
  const db = seed();
  await upsertGatewayTargetServer._handler({ db }, targetArgs());
  await expectRejection(
    upsertExtensionServer._handler({ db }, extensionArgs({ authActorId: 'otro.actor' })),
    /gateway_target_mismatch/,
  );
  await expectRejection(
    upsertExtensionServer._handler(
      { db },
      extensionArgs({ endpointUrl: 'https://actions.do-ai.run/mcp/endpoint/otro-endpoint' }),
    ),
    /gateway_target_mismatch/,
  );
});

test('sin target, la extensión gateway se rechaza', async () => {
  const db = seed();
  await expectRejection(
    upsertExtensionServer._handler({ db }, extensionArgs()),
    /gateway_target_not_configured/,
  );
});

test('otra organización no puede reutilizar el target de A', async () => {
  const db = seed();
  await upsertGatewayTargetServer._handler({ db }, targetArgs());
  await expectRejection(
    upsertExtensionServer._handler(
      { db },
      extensionArgs({ actorAddress: '0xadmin_b', organizationId: ORG_B, actor: '0xadmin_b' }),
    ),
    /gateway_target_not_configured/,
  );
});

test('el resolver devuelve modo gateway y actor autorizado', async () => {
  const { db, ext } = await setup();
  const plan = await resolveExtensionInvocationServer._handler(
    { db },
    {
      serverSecret: SERVER,
      organizationId: ORG_A,
      sessionId: 'orchestrationSessions:s1',
      agentKey: 'prospecting',
      extensionId: ext.extensionId,
      toolId: 'gmail_list_labels',
    },
  );
  assert.equal(plan.allowed, true);
  assert.equal(plan.authMode, 'gateway');
  assert.equal(plan.authActorId, ACTOR);
  assert.equal(plan.endpointUrl, ENDPOINT);
});

test('si el target se deshabilita, el resolver deniega', async () => {
  const { db, ext } = await setup();
  await upsertGatewayTargetServer._handler({ db }, targetArgs({ enabled: false }));
  const plan = await resolveExtensionInvocationServer._handler(
    { db },
    {
      serverSecret: SERVER,
      organizationId: ORG_A,
      sessionId: 'orchestrationSessions:s1',
      agentKey: 'prospecting',
      extensionId: ext.extensionId,
      toolId: 'gmail_list_labels',
    },
  );
  assert.equal(plan.allowed, false);
  assert.equal(plan.code, 'gateway_target_mismatch');
});

test('la cuota diaria se consume antes de encolar y bloquea al superar el límite', async () => {
  const { db, ext } = await setup();
  const enqueue = () =>
    enqueueExtensionInvocationServer._handler(
      { db },
      {
        serverSecret: SERVER,
        actorAddress: ACTORS.admin,
        tenantId: 'tenant_a',
        workspaceId: 'ws_a',
        organizationId: ORG_A,
        sessionId: 'orchestrationSessions:s1',
        agentKey: 'prospecting',
        extensionId: ext.extensionId,
        toolId: 'gmail_list_labels',
        args: {},
        forceNew: true,
      },
    );

  await enqueue();
  await enqueue();
  await expectRejection(enqueue(), /quota_exceeded|Cuota diaria agotada/);

  const usage = db.tables.integrationUsage;
  assert.equal(usage.length, 1);
  assert.equal(usage[0].count, 2);
  assert.equal(usage[0].provider, 'digitalocean');
});

test('assertExtensionAdminServer distingue admin de operator', async () => {
  const db = seed();
  await expectRejection(
    assertExtensionAdminServer._handler(
      { db },
      { serverSecret: SERVER, organizationId: ORG_A, actorAddress: ACTORS.operator },
    ),
    /forbidden|Rol insuficiente/,
  );
  const ok = await assertExtensionAdminServer._handler(
    { db },
    { serverSecret: SERVER, organizationId: ORG_A, actorAddress: ACTORS.admin },
  );
  assert.deepEqual(ok, { ok: true, role: 'admin' });
});
