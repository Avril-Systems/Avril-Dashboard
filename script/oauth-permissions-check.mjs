/**
 * Permisos, aislamiento entre organizaciones y ciclo de los states OAuth.
 *
 * Ejecuta los `_handler` reales de `convex/oauth.ts` contra una base simulada.
 * No hay deployment ni red.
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

const {
  upsertOAuthConnectionServer,
  getOAuthConnectionServer,
  getOAuthConnectionForAdminServer,
  listOAuthConnectionsServer,
  deleteOAuthConnectionServer,
  registerOAuthStateServer,
  consumeOAuthStateServer,
  claimOAuthRefreshServer,
  commitOAuthRefreshServer,
  markOAuthConnectionErrorServer,
  assertOAuthAdminServer,
} = await import('../convex/oauth.ts');

const CIPHER = { ciphertext: 'Y2lwaGVy', iv: 'aXZpdml2aXY', tag: 'dGFndGFndGFn' };
const ENDPOINT = 'https://actions.do-ai.run/mcp/endpoint/00a14fb0-0fff-4511-8621-03b29e8f9748';

function seed() {
  return createFakeDb(
    seedOrganization({
      users: [
        ...seedOrganization().users,
        { _id: 'users:admin_b', walletAddress: '0xadmin_b' },
      ],
      memberships: [
        ...seedOrganization().memberships,
        { _id: 'memberships:b1', organizationId: ORG_B, userId: 'users:admin_b', role: 'admin' },
      ],
    }),
  );
}

function connectionArgs(overrides = {}) {
  return {
    serverSecret: SERVER,
    organizationId: ORG_A,
    provider: 'digitalocean',
    actorAddress: ACTORS.admin,
    ownerAddress: ACTORS.admin,
    endpointUrl: ENDPOINT,
    scope: 'action_gateway:execute',
    expiresAt: Date.now() + 3_600_000,
    accessToken: CIPHER,
    refreshToken: CIPHER,
    externalAccountId: 'user-1',
    externalTeamId: 'team-1',
    accountLabel: 'Team One',
    ...overrides,
  };
}

async function insertConnection(db, overrides = {}) {
  return upsertOAuthConnectionServer._handler({ db }, connectionArgs(overrides));
}

test('un admin crea la conexión y se guarda solo ciphertext', async () => {
  const db = seed();
  const result = await insertConnection(db);
  assert.equal(result.created, true);
  const row = db.tables.oauthConnections[0];
  assert.equal(row.organizationId, ORG_A);
  assert.equal(row.status, 'active');
  assert.equal(row.accessTokenCiphertext, CIPHER.ciphertext);
  assert.equal('accessToken' in row, false);
  assert.equal('refreshToken' in row, false);
});

test('un operator no puede conectar (solo admin)', async () => {
  const db = seed();
  await expectRejection(insertConnection(db, { actorAddress: ACTORS.operator }), /forbidden|Rol insuficiente/);
  assert.equal(db.tables.oauthConnections?.length ?? 0, 0);
});

test('un usuario sin membresía no puede conectar', async () => {
  const db = seed();
  await expectRejection(insertConnection(db, { actorAddress: ACTORS.outsider }), /forbidden|no pertenece/);
});

test('rechaza endpoints fuera del proveedor o inseguros', async () => {
  const db = seed();
  await expectRejection(insertConnection(db, { endpointUrl: 'https://evil.example/mcp' }), /endpoint|HTTPS|proveedor/i);
  await expectRejection(insertConnection(db, { endpointUrl: 'http://actions.do-ai.run/mcp' }), /endpoint|HTTPS/i);
  await expectRejection(insertConnection(db, { endpointUrl: `${ENDPOINT}?x=1` }), /endpoint|HTTPS/i);
});

test('rechaza proveedores desconocidos y expiración pasada', async () => {
  const db = seed();
  await expectRejection(insertConnection(db, { provider: 'acme' }), /unsupported|no soportado/i);
  await expectRejection(insertConnection(db, { expiresAt: Date.now() - 1000 }), /expiresAt|futuro/i);
});

test('la conexión está aislada por organización', async () => {
  const db = seed();
  await insertConnection(db);

  const fromA = await getOAuthConnectionServer._handler(
    { db },
    { serverSecret: SERVER, organizationId: ORG_A, provider: 'digitalocean' },
  );
  const fromB = await getOAuthConnectionServer._handler(
    { db },
    { serverSecret: SERVER, organizationId: ORG_B, provider: 'digitalocean' },
  );
  assert.ok(fromA);
  assert.equal(fromB, null);

  const listedA = await listOAuthConnectionsServer._handler(
    { db },
    { serverSecret: SERVER, organizationId: ORG_A, actorAddress: ACTORS.operator },
  );
  const listedB = await listOAuthConnectionsServer._handler(
    { db },
    { serverSecret: SERVER, organizationId: ORG_B, actorAddress: '0xadmin_b' },
  );
  assert.equal(listedA.length, 1);
  assert.equal(listedB.length, 0);
});

test('el listado no expone ciphertext', async () => {
  const db = seed();
  await insertConnection(db);
  const [row] = await listOAuthConnectionsServer._handler(
    { db },
    { serverSecret: SERVER, organizationId: ORG_A, actorAddress: ACTORS.operator },
  );
  assert.equal('accessToken' in row, false);
  assert.equal('refreshToken' in row, false);
  assert.equal(JSON.stringify(row).includes(CIPHER.ciphertext), false);
});

test('viewer no puede leer el listado; operator sí', async () => {
  const db = seed();
  await insertConnection(db);
  await expectRejection(
    listOAuthConnectionsServer._handler(
      { db },
      { serverSecret: SERVER, organizationId: ORG_A, actorAddress: ACTORS.viewer },
    ),
    /forbidden|Rol insuficiente/,
  );
});

test('solo un admin de la organización puede desconectar', async () => {
  const db = seed();
  await insertConnection(db);

  await expectRejection(
    deleteOAuthConnectionServer._handler(
      { db },
      { serverSecret: SERVER, organizationId: ORG_A, provider: 'digitalocean', actorAddress: ACTORS.operator },
    ),
    /forbidden|Rol insuficiente/,
  );
  const foreign = await deleteOAuthConnectionServer._handler(
    { db },
    { serverSecret: SERVER, organizationId: ORG_B, provider: 'digitalocean', actorAddress: '0xadmin_b' },
  );
  assert.equal(foreign.deleted, false);
  assert.equal(db.tables.oauthConnections.length, 1);

  const own = await deleteOAuthConnectionServer._handler(
    { db },
    { serverSecret: SERVER, organizationId: ORG_A, provider: 'digitalocean', actorAddress: ACTORS.admin },
  );
  assert.equal(own.deleted, true);
  assert.equal(db.tables.oauthConnections.length, 0);
});

test('servir el ciphertext al worker exige el secreto de servidor', async () => {
  const db = seed();
  await insertConnection(db);
  await expectRejection(
    getOAuthConnectionServer._handler(
      { db },
      { serverSecret: 'otro', organizationId: ORG_A, provider: 'digitalocean' },
    ),
    /Unauthorized|server secret/i,
  );
});

test('la lectura con rol exige admin y respeta la organización', async () => {
  const db = seed();
  await insertConnection(db);
  await expectRejection(
    getOAuthConnectionForAdminServer._handler(
      { db },
      { serverSecret: SERVER, organizationId: ORG_A, provider: 'digitalocean', actorAddress: ACTORS.operator },
    ),
    /forbidden|Rol insuficiente/,
  );
  const ok = await getOAuthConnectionForAdminServer._handler(
    { db },
    { serverSecret: SERVER, organizationId: ORG_A, provider: 'digitalocean', actorAddress: ACTORS.admin },
  );
  assert.equal(ok.accessToken.ciphertext, CIPHER.ciphertext);
});

test('assertOAuthAdminServer distingue admin de operator', async () => {
  const db = seed();
  await expectRejection(
    assertOAuthAdminServer._handler({ db }, { serverSecret: SERVER, organizationId: ORG_A, actorAddress: ACTORS.operator }),
    /forbidden|Rol insuficiente/,
  );
  const ok = await assertOAuthAdminServer._handler(
    { db },
    { serverSecret: SERVER, organizationId: ORG_A, actorAddress: ACTORS.admin },
  );
  assert.deepEqual(ok, { ok: true, role: 'admin' });
});

test('state: registro, un solo uso y aislamiento', async () => {
  const db = seed();
  const stateHash = 'a'.repeat(64);
  await registerOAuthStateServer._handler(
    { db },
    {
      serverSecret: SERVER,
      stateHash,
      organizationId: ORG_A,
      provider: 'digitalocean',
      actorAddress: ACTORS.admin,
      redirectUri: 'https://app.example/api/oauth/digitalocean/callback',
      expiresAt: Date.now() + 300_000,
    },
  );
  assert.equal(db.tables.oauthStates.length, 1);

  const first = await consumeOAuthStateServer._handler({ db }, { serverSecret: SERVER, stateHash });
  assert.equal(first.ok, true);
  assert.equal(first.organizationId, ORG_A);

  const second = await consumeOAuthStateServer._handler({ db }, { serverSecret: SERVER, stateHash });
  assert.deepEqual(second, { ok: false, code: 'state_not_found' });
});

test('state: solo admin, hash válido y expiración acotada', async () => {
  const db = seed();
  const base = {
    serverSecret: SERVER,
    stateHash: 'b'.repeat(64),
    organizationId: ORG_A,
    provider: 'digitalocean',
    redirectUri: 'https://app.example/cb',
    expiresAt: Date.now() + 300_000,
  };
  await expectRejection(
    registerOAuthStateServer._handler({ db }, { ...base, actorAddress: ACTORS.operator }),
    /forbidden|Rol insuficiente/,
  );
  await expectRejection(
    registerOAuthStateServer._handler({ db }, { ...base, actorAddress: ACTORS.admin, stateHash: 'no-hex' }),
    /stateHash|sha256/i,
  );
  await expectRejection(
    registerOAuthStateServer._handler({ db }, { ...base, actorAddress: ACTORS.admin, expiresAt: Date.now() + 3_600_000 }),
    /expira|15 minutos/i,
  );
});

test('state expirado se consume como error, no como válido', async () => {
  const db = seed();
  const stateHash = 'c'.repeat(64);
  await registerOAuthStateServer._handler(
    { db },
    {
      serverSecret: SERVER,
      stateHash,
      organizationId: ORG_A,
      provider: 'digitalocean',
      actorAddress: ACTORS.admin,
      redirectUri: 'https://app.example/cb',
      expiresAt: Date.now() + 300_000,
    },
  );
  db.tables.oauthStates[0].expiresAt = Date.now() - 1;
  const result = await consumeOAuthStateServer._handler({ db }, { serverSecret: SERVER, stateHash });
  assert.deepEqual(result, { ok: false, code: 'state_expired' });
  assert.equal(db.tables.oauthStates.length, 0);
});

test('refresh: un solo lease a la vez y commit validado', async () => {
  const db = seed();
  const { connectionId } = await insertConnection(db);

  const first = await claimOAuthRefreshServer._handler(
    { db },
    { serverSecret: SERVER, connectionId, leaseId: 'lease-1' },
  );
  assert.equal(first.claimed, true);

  const second = await claimOAuthRefreshServer._handler(
    { db },
    { serverSecret: SERVER, connectionId, leaseId: 'lease-2' },
  );
  assert.equal(second.claimed, false);
  assert.equal(second.code, 'refresh_in_progress');

  await expectRejection(
    commitOAuthRefreshServer._handler(
      { db },
      {
        serverSecret: SERVER,
        connectionId,
        leaseId: 'lease-2',
        accessToken: CIPHER,
        expiresAt: Date.now() + 3_600_000,
      },
    ),
    /lease/i,
  );

  const newExpiry = Date.now() + 7_200_000;
  await commitOAuthRefreshServer._handler(
    { db },
    {
      serverSecret: SERVER,
      connectionId,
      leaseId: 'lease-1',
      accessToken: { ciphertext: 'nuevo', iv: 'iv', tag: 'tag' },
      expiresAt: newExpiry,
    },
  );
  const row = db.tables.oauthConnections[0];
  assert.equal(row.accessTokenCiphertext, 'nuevo');
  assert.equal(row.expiresAt, newExpiry);
  assert.equal(row.refreshLeaseId, undefined);
});

test('una conexión revocada no se refresca; markError deja estado y limpia lease', async () => {
  const db = seed();
  const { connectionId } = await insertConnection(db);
  db.tables.oauthConnections[0].status = 'revoked';
  const claim = await claimOAuthRefreshServer._handler(
    { db },
    { serverSecret: SERVER, connectionId, leaseId: 'lease-1' },
  );
  assert.equal(claim.claimed, false);
  assert.equal(claim.code, 'revoked');

  db.tables.oauthConnections[0].status = 'active';
  await markOAuthConnectionErrorServer._handler(
    { db },
    { serverSecret: SERVER, connectionId, error: 'invalid_grant' },
  );
  assert.equal(db.tables.oauthConnections[0].status, 'reauth_required');
  assert.equal(db.tables.oauthConnections[0].lastError, 'invalid_grant');

  await markOAuthConnectionErrorServer._handler(
    { db },
    { serverSecret: SERVER, connectionId, error: 'network_error' },
  );
  assert.equal(db.tables.oauthConnections[0].status, 'error');
});

const { resolveExtensionInvocationServer } = await import('../convex/extensions.ts');

function seedInvocation() {
  const db = seed();
  db.tables.orchestrationSessions = [
    { _id: 'orchestrationSessions:session_a', organizationId: ORG_A },
  ];
  db.tables.orchestrationAgents = [
    { _id: 'orchestrationAgents:agent_a', sessionId: 'orchestrationSessions:session_a', agentKey: 'prospecting', role: 'prospecting' },
  ];
  db.tables.extensions = [
    {
      _id: 'extensions:do',
      organizationId: ORG_A,
      key: 'digitalocean-action-gateway',
      name: 'DigitalOcean Action Gateway',
      type: 'mcp',
      endpointUrl: ENDPOINT,
      authMode: 'oauth',
      authProvider: 'digitalocean',
      enabled: true,
      tools: [
        { name: 'firecrawl_get_parse_formats', permission: 'read', requiresHumanApproval: false },
        { name: 'write_tool', permission: 'write', requiresHumanApproval: true },
      ],
    },
  ];
  db.tables.agentExtensionAssignments = [
    {
      _id: 'agentExtensionAssignments:1',
      organizationId: ORG_A,
      sessionId: 'orchestrationSessions:session_a',
      agentKey: 'prospecting',
      extensionId: 'extensions:do',
      enabled: true,
      allowedTools: ['firecrawl_get_parse_formats', 'write_tool'],
    },
  ];
  return db;
}

test('el resolver de extensiones devuelve el modo y proveedor OAuth', async () => {
  const db = seedInvocation();
  const plan = await resolveExtensionInvocationServer._handler(
    { db },
    {
      serverSecret: SERVER,
      organizationId: ORG_A,
      sessionId: 'orchestrationSessions:session_a',
      agentKey: 'prospecting',
      extensionId: 'extensions:do',
      toolId: 'firecrawl_get_parse_formats',
    },
  );
  assert.equal(plan.allowed, true);
  assert.equal(plan.authMode, 'oauth');
  assert.equal(plan.authProvider, 'digitalocean');
  assert.equal(plan.endpointUrl, ENDPOINT);
  assert.equal(plan.permission, 'read');
});

test('el resolver deniega una tool write aunque esté asignada', async () => {
  const db = seedInvocation();
  const plan = await resolveExtensionInvocationServer._handler(
    { db },
    {
      serverSecret: SERVER,
      organizationId: ORG_A,
      sessionId: 'orchestrationSessions:session_a',
      agentKey: 'prospecting',
      extensionId: 'extensions:do',
      toolId: 'write_tool',
    },
  );
  assert.equal(plan.allowed, false);
  assert.equal(plan.code, 'oauth_write_not_allowed');
});

test('el resolver no cruza organizaciones', async () => {
  const db = seedInvocation();
  db.tables.orchestrationSessions[0].organizationId = ORG_B;
  const plan = await resolveExtensionInvocationServer._handler(
    { db },
    {
      serverSecret: SERVER,
      organizationId: ORG_A,
      sessionId: 'orchestrationSessions:session_a',
      agentKey: 'prospecting',
      extensionId: 'extensions:do',
      toolId: 'firecrawl_get_parse_formats',
    },
  );
  assert.equal(plan.allowed, false);
  assert.equal(plan.code, 'session_org_mismatch');
});
