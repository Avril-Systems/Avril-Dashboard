/**
 * Google Workspace: registro OAuth, multi-MCP, scopes, identidad, refresh,
 * revocación, AAD y descubrimiento read-only.
 *
 * No hay red real: fetch/connect/store se inyectan. El contrato contra los
 * endpoints reales de Google se valida en `google-workspace-contract-check.mjs`.
 */
import './ts-resolver.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createFakeDb, seedOrganization, setOAuthEnv, ORG_A, ACTORS } from './oauth-test-support.mjs';

const env = setOAuthEnv({
  GOOGLE_OAUTH_CLIENT_ID: 'client-google',
  GOOGLE_OAUTH_CLIENT_SECRET: 'secret-google',
  GOOGLE_OAUTH_REDIRECT_URI: 'https://app.avril.life/api/oauth/google/callback',
});

const {
  GOOGLE_MCP_SERVERS,
  GOOGLE_OAUTH_SCOPES,
  GOOGLE_OAUTH_AUTHORIZATION_PARAMS,
} = await import('../convex/lib/googleWorkspace.ts');
const { getOAuthProvider, isProviderEndpoint } = await import('../convex/lib/oauthProviders.ts');
const { buildAuthorizationUrl, exchangeAuthorizationCode, refreshAccessToken } = await import('../src/lib/oauth/client.ts');
const {
  completeOAuthConnection,
  disconnectOAuthConnection,
  discoverProviderServers,
  getOAuthAccessToken,
  sealToken,
  selectReadOnlyTools,
  tokenAad,
} = await import('../src/lib/oauth/runtime.ts');
const { openSecret, sealSecret } = await import('../src/lib/oauth/tokenCipher.ts');
const { upsertOAuthConnectionServer } = await import('../convex/oauth.ts');

const key = crypto.randomBytes(32);
const ORG = 'org-google';
const CONFIG = {
  provider: 'google',
  clientId: env.GOOGLE_OAUTH_CLIENT_ID,
  clientSecret: env.GOOGLE_OAUTH_CLIENT_SECRET,
  redirectUri: env.GOOGLE_OAUTH_REDIRECT_URI,
  scopes: [...GOOGLE_OAUTH_SCOPES],
  endpointUrl: null,
};

function jwt(claims) {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${header}.${payload}.signature`;
}

function tokenResponse(overrides = {}) {
  return {
    access_token: 'access-google-1',
    refresh_token: 'refresh-google-1',
    expires_in: 3600,
    scope: GOOGLE_OAUTH_SCOPES.join(' '),
    token_type: 'Bearer',
    id_token: jwt({
      iss: 'https://accounts.google.com',
      aud: env.GOOGLE_OAUTH_CLIENT_ID,
      sub: 'google-sub-1',
      email: 'ops@cliente.com',
      email_verified: true,
      hd: 'cliente.com',
    }),
    ...overrides,
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function makeStore(connection = null) {
  const calls = { upsert: [], commit: [], mark: [], delete: [] };
  return {
    calls,
    store: {
      getConnection: async () => connection,
      getConnectionForAdmin: async () => connection,
      upsertConnection: async (input) => {
        calls.upsert.push(input);
        return { connectionId: 'conn-google', created: true };
      },
      deleteConnection: async () => {
        calls.delete.push(true);
        return true;
      },
      claimRefresh: async () => ({ claimed: true }),
      commitRefresh: async (input) => {
        calls.commit.push(input);
      },
      releaseRefresh: async () => {},
      markConnectionError: async (_id, code) => {
        calls.mark.push(code);
      },
    },
  };
}

test('el registro Google expone seis MCP servers /mcp/v1self y scopes read-only', () => {
  const provider = getOAuthProvider('google');
  assert.equal(provider.label, 'Google Workspace');
  assert.equal(provider.mcpServers.length, 6);
  assert.equal(provider.accountKind, 'google');
  assert.equal(provider.revokeRefreshToken, true);
  for (const server of GOOGLE_MCP_SERVERS) {
    assert.match(server.endpointUrl, /^https:\/\/[a-z]+mcp\.googleapis\.com\/mcp\/v1self$/);
    assert.ok(server.readOnlyTools.length > 0);
    assert.ok(server.readOnlyTools.length <= 6);
    assert.ok(server.scopes.every((scope) => GOOGLE_OAUTH_SCOPES.includes(scope)));
  }
  assert.ok(!GOOGLE_OAUTH_SCOPES.some((scope) => /\.(compose|modify|send|file|events|tasks|documents|spreadsheets)$/.test(scope)));
});

test('el endpoint Google es exacto: acepta los seis y rechaza otros hosts/path', () => {
  for (const server of GOOGLE_MCP_SERVERS) {
    assert.equal(isProviderEndpoint('google', server.endpointUrl), true);
  }
  assert.equal(isProviderEndpoint('google', 'https://gmailmcp.googleapis.com/mcp/v1'), false);
  assert.equal(isProviderEndpoint('google', 'https://evil.example/mcp/v1self'), false);
  assert.equal(isProviderEndpoint('google', 'http://gmailmcp.googleapis.com/mcp/v1self'), false);
  assert.equal(isProviderEndpoint('google', 'https://gmailmcp.googleapis.com/mcp/v1self?x=1'), false);
});

test('la URL de autorización incluye offline/consent y no envía client_secret', () => {
  const url = new URL(
    buildAuthorizationUrl(CONFIG, {
      redirectUri: CONFIG.redirectUri,
      state: 'state-1',
      codeChallenge: 'challenge-1',
    }),
  );
  assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(url.searchParams.get('access_type'), 'offline');
  assert.equal(url.searchParams.get('prompt'), 'consent');
  assert.equal(url.searchParams.get('include_granted_scopes'), 'true');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('client_secret'), null);
  assert.equal(url.searchParams.get('redirect_uri'), CONFIG.redirectUri);
  assert.deepEqual(GOOGLE_OAUTH_AUTHORIZATION_PARAMS, {
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
  });
});

test('el canje de código extrae sub/email/hd del id_token', async () => {
  const tokens = await exchangeAuthorizationCode(
    CONFIG,
    { code: 'code-1', codeVerifier: 'verifier-1', redirectUri: CONFIG.redirectUri },
    async () => jsonResponse(tokenResponse()),
  );
  assert.equal(tokens.accessToken, 'access-google-1');
  assert.equal(tokens.refreshToken, 'refresh-google-1');
  assert.equal(tokens.account.id, 'google-sub-1');
  assert.equal(tokens.account.email, 'ops@cliente.com');
  assert.equal(tokens.account.hostedDomain, 'cliente.com');
});

test('un id_token con audience/issuer ajenos no se usa como identidad', async () => {
  const tokens = await exchangeAuthorizationCode(
    CONFIG,
    { code: 'code-1', codeVerifier: 'verifier-1', redirectUri: CONFIG.redirectUri },
    async () =>
      jsonResponse(
        tokenResponse({
          id_token: jwt({
            iss: 'https://evil.example',
            aud: 'otro-client',
            sub: 'evil',
            email: 'evil@example.com',
          }),
        }),
      ),
  );
  assert.equal(tokens.account.id, undefined);
  assert.equal(tokens.account.email, undefined);
});

test('completeOAuthConnection cifra con AAD de organización y guarda email/sub', async () => {
  const { store, calls } = makeStore();
  const saved = await completeOAuthConnection(
    {
      provider: 'google',
      code: 'code-1',
      codeVerifier: 'verifier-1',
      redirectUri: CONFIG.redirectUri,
      organizationId: ORG,
      actorAddress: ACTORS.admin,
      config: CONFIG,
    },
    { store, key, fetchImpl: async () => jsonResponse(tokenResponse()) },
  );
  assert.equal(saved.accountLabel, 'ops@cliente.com');
  assert.equal(calls.upsert.length, 1);
  const upsert = calls.upsert[0];
  assert.equal(upsert.externalAccountId, 'google-sub-1');
  assert.equal(upsert.externalTeamId, 'cliente.com');
  assert.equal(upsert.accountLabel, 'ops@cliente.com');
  assert.equal(upsert.endpointUrl, GOOGLE_MCP_SERVERS[0].endpointUrl);
  assert.equal(
    openSecret(upsert.accessToken, key, tokenAad('google', ORG, 'access')),
    'access-google-1',
  );
  assert.equal(
    openSecret(upsert.refreshToken, key, tokenAad('google', ORG, 'refresh')),
    'refresh-google-1',
  );
  assert.throws(() => openSecret(upsert.accessToken, key, tokenAad('google', 'otra-org', 'access')));
});

test('getOAuthAccessToken abre AAD correcto y rechaza un cipher de otra org', async () => {
  const access = sealToken('access-1', key, tokenAad('google', ORG, 'access'));
  const refresh = sealToken('refresh-1', key, tokenAad('google', ORG, 'refresh'));
  const connection = {
    connectionId: 'conn-1',
    organizationId: ORG,
    provider: 'google',
    status: 'active',
    endpointUrl: GOOGLE_MCP_SERVERS[0].endpointUrl,
    scope: GOOGLE_OAUTH_SCOPES.join(' '),
    expiresAt: Date.now() + 3_600_000,
    accessToken: access,
    refreshToken: refresh,
    refreshLeaseId: null,
    refreshLeaseExpiresAt: null,
    lastRefreshedAt: null,
    lastError: null,
  };
  const { store } = makeStore(connection);
  const result = await getOAuthAccessToken({ organizationId: ORG, provider: 'google' }, { store, key });
  assert.equal(result.accessToken, 'access-1');

  const wrong = { ...connection, accessToken: sealToken('access-x', key, tokenAad('google', 'otra-org', 'access')) };
  const other = makeStore(wrong);
  await assert.rejects(
    () => getOAuthAccessToken({ organizationId: ORG, provider: 'google' }, { store: other.store, key }),
    /decrypt|descifrar/i,
  );
});

test('refresh Google descifra, renueva y no borra el refresh si no viene uno nuevo', async () => {
  const connection = {
    connectionId: 'conn-1',
    organizationId: ORG,
    provider: 'google',
    status: 'active',
    endpointUrl: GOOGLE_MCP_SERVERS[0].endpointUrl,
    scope: GOOGLE_OAUTH_SCOPES.join(' '),
    expiresAt: Date.now() - 1000,
    accessToken: sealToken('expired', key, tokenAad('google', ORG, 'access')),
    refreshToken: sealToken('refresh-1', key, tokenAad('google', ORG, 'refresh')),
    refreshLeaseId: null,
    refreshLeaseExpiresAt: null,
    lastRefreshedAt: null,
    lastError: null,
  };
  const { store, calls } = makeStore(connection);
  const result = await getOAuthAccessToken(
    { organizationId: ORG, provider: 'google' },
    {
      store,
      key,
      fetchImpl: async () =>
        jsonResponse({ access_token: 'access-2', expires_in: 3600, scope: GOOGLE_OAUTH_SCOPES.join(' ') }),
    },
  );
  assert.equal(result.accessToken, 'access-2');
  assert.equal(calls.commit.length, 1);
  assert.equal(calls.commit[0].refreshToken, undefined);
  assert.equal(
    openSecret(calls.commit[0].accessToken, key, tokenAad('google', ORG, 'access')),
    'access-2',
  );
});

test('invalid_grant marca reauth y reauth_required no se refresca', async () => {
  const connection = {
    connectionId: 'conn-1',
    organizationId: ORG,
    provider: 'google',
    status: 'active',
    endpointUrl: GOOGLE_MCP_SERVERS[0].endpointUrl,
    scope: GOOGLE_OAUTH_SCOPES.join(' '),
    expiresAt: Date.now() - 1000,
    accessToken: sealToken('expired', key, tokenAad('google', ORG, 'access')),
    refreshToken: sealToken('refresh-1', key, tokenAad('google', ORG, 'refresh')),
    refreshLeaseId: null,
    refreshLeaseExpiresAt: null,
    lastRefreshedAt: null,
    lastError: null,
  };
  const { store, calls } = makeStore(connection);
  await assert.rejects(
    () =>
      getOAuthAccessToken(
        { organizationId: ORG, provider: 'google' },
        {
          store,
          key,
          fetchImpl: async () => jsonResponse({ error: 'invalid_grant' }, 400),
        },
      ),
    /refresh_failed|renovar/i,
  );
  assert.deepEqual(calls.mark, ['invalid_grant']);

  const reauth = makeStore({ ...connection, status: 'reauth_required' });
  await assert.rejects(
    () => getOAuthAccessToken({ organizationId: ORG, provider: 'google' }, { store: reauth.store, key }),
    (error) => error.code === 'reauth_required',
  );
});

test('disconnect Google revoca el refresh token, no solo el access token', async () => {
  const connection = {
    connectionId: 'conn-1',
    organizationId: ORG,
    provider: 'google',
    status: 'active',
    endpointUrl: GOOGLE_MCP_SERVERS[0].endpointUrl,
    accessToken: sealToken('access-1', key, tokenAad('google', ORG, 'access')),
    refreshToken: sealToken('refresh-1', key, tokenAad('google', ORG, 'refresh')),
  };
  const { store } = makeStore(connection);
  let posted = '';
  const result = await disconnectOAuthConnection(
    { organizationId: ORG, provider: 'google', actorAddress: ACTORS.admin },
    {
      store,
      key,
      fetchImpl: async (_url, init) => {
        posted = String(init.body ?? '');
        return new Response('{}', { status: 200 });
      },
    },
  );
  assert.equal(result.deleted, true);
  assert.equal(result.remoteRevoked, true);
  assert.match(posted, /token=refresh-1/);
  assert.doesNotMatch(posted, /token=access-1/);
});

function toolsFor(server) {
  return [
    ...server.readOnlyTools.map((name) => ({
      name,
      annotations: { readOnlyHint: true, destructiveHint: false },
    })),
    { name: 'write_tool_for_test', annotations: { readOnlyHint: false, destructiveHint: true } },
    { name: 'download_file_content', annotations: { readOnlyHint: true, destructiveHint: false } },
  ];
}

test('descubrimiento Google registra solo la allowlist read-only de los seis packs', async () => {
  const connection = {
    connectionId: 'conn-1',
    organizationId: ORG,
    provider: 'google',
    status: 'active',
    endpointUrl: GOOGLE_MCP_SERVERS[0].endpointUrl,
    scope: GOOGLE_OAUTH_SCOPES.join(' '),
    expiresAt: Date.now() + 3_600_000,
    accessToken: sealToken('access-1', key, tokenAad('google', ORG, 'access')),
    refreshToken: sealToken('refresh-1', key, tokenAad('google', ORG, 'refresh')),
    refreshLeaseId: null,
    refreshLeaseExpiresAt: null,
    lastRefreshedAt: null,
    lastError: null,
  };
  const { store } = makeStore(connection);
  const byEndpoint = new Map(GOOGLE_MCP_SERVERS.map((server) => [server.endpointUrl, server]));
  const discovery = await discoverProviderServers(
    { organizationId: ORG, provider: 'google' },
    {
      store,
      key,
      connect: async (endpoint) => {
        const server = byEndpoint.get(endpoint);
        assert.ok(server, `endpoint inesperado ${endpoint}`);
        return {
          ok: true,
          data: {
            listTools: async () => ({ ok: true, data: toolsFor(server) }),
          },
        };
      },
    },
  );
  assert.equal(discovery.servers.length, 6);
  assert.equal(discovery.servers.reduce((sum, server) => sum + server.tools.length, 0), 23);
  for (const server of discovery.servers) {
    assert.equal(server.tools.some((tool) => tool.name === 'write_tool_for_test'), false);
    assert.equal(server.tools.some((tool) => tool.name === 'download_file_content'), false);
    assert.ok(server.tools.every((tool) => tool.permission === 'read'));
  }
});

test('descubrimiento omite packs sin scopes y no tumba el resto si un server falla', async () => {
  const connection = {
    connectionId: 'conn-1',
    organizationId: ORG,
    provider: 'google',
    status: 'active',
    endpointUrl: GOOGLE_MCP_SERVERS[0].endpointUrl,
    scope: GOOGLE_MCP_SERVERS[0].scopes.join(' '),
    expiresAt: Date.now() + 3_600_000,
    accessToken: sealToken('access-1', key, tokenAad('google', ORG, 'access')),
    refreshToken: sealToken('refresh-1', key, tokenAad('google', ORG, 'refresh')),
    refreshLeaseId: null,
    refreshLeaseExpiresAt: null,
    lastRefreshedAt: null,
    lastError: null,
  };
  const { store } = makeStore(connection);
  const discovery = await discoverProviderServers(
    { organizationId: ORG, provider: 'google' },
    {
      store,
      key,
      connect: async (endpoint) => {
        if (endpoint.includes('gmail')) {
          return {
            ok: true,
            data: { listTools: async () => ({ ok: true, data: toolsFor(GOOGLE_MCP_SERVERS[0]) }) },
          };
        }
        return { ok: false, kind: 'auth' };
      },
    },
  );
  const gmail = discovery.servers.find((server) => server.serverId === 'gmail');
  assert.equal(gmail.tools.length, 6);
  const drive = discovery.servers.find((server) => server.serverId === 'drive');
  assert.equal(drive.skipped, 'missing_scopes');
});

test('selectReadOnlyTools respeta allowlist y anotaciones', () => {
  const tools = [
    { name: 'search_threads', annotations: { readOnlyHint: true, destructiveHint: false } },
    { name: 'send_message', annotations: { readOnlyHint: false, destructiveHint: false } },
    { name: 'download_file_content', annotations: { readOnlyHint: true, destructiveHint: false } },
  ];
  assert.deepEqual(
    selectReadOnlyTools(tools, ['search_threads']).map((tool) => tool.name),
    ['search_threads'],
  );
  assert.deepEqual(
    selectReadOnlyTools(tools).map((tool) => tool.name),
    ['search_threads', 'download_file_content'],
  );
});

test('Convex conserva el refresh token de Google si la reconexión no devuelve uno nuevo', async () => {
  const db = createFakeDb(seedOrganization());
  const endpoint = GOOGLE_MCP_SERVERS[0].endpointUrl;
  const cipher = { ciphertext: 'Y2lwaGVy', iv: 'aXZpdml2aXY', tag: 'dGFndGFndGFn' };
  const base = {
    serverSecret: env.CONVEX_SERVER_SECRET,
    organizationId: ORG_A,
    provider: 'google',
    actorAddress: ACTORS.admin,
    ownerAddress: ACTORS.admin,
    endpointUrl: endpoint,
    scope: GOOGLE_OAUTH_SCOPES.join(' '),
    expiresAt: Date.now() + 3_600_000,
    accessToken: cipher,
    refreshToken: cipher,
    externalAccountId: 'google-sub-1',
    externalTeamId: 'cliente.com',
    accountLabel: 'ops@cliente.com',
  };
  await upsertOAuthConnectionServer._handler({ db }, base);
  await upsertOAuthConnectionServer._handler({ db }, { ...base, refreshToken: undefined });
  const row = db.tables.oauthConnections[0];
  assert.equal(row.refreshTokenCiphertext, cipher.ciphertext);
  assert.equal(row.externalAccountId, 'google-sub-1');
  assert.equal(row.status, 'active');
});
