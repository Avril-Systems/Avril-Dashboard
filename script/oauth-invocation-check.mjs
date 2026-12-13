/**
 * Invocación OAuth: refresh con lease, revocación y guardas de las rutas.
 *
 * Los refrescos y la revocación usan `fetch` simulado; las rutas se ejecutan
 * contra una sesión firmada real. No hay red ni deployment.
 */
import './oauth-ts-resolver.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { ACTORS, ORG_A, setOAuthEnv } from './oauth-test-support.mjs';

const env = setOAuthEnv({ DASHBOARD_SESSION_SECRET: 'test-session-secret' });

const { getOAuthAccessToken, disconnectOAuthConnection } = await import('../src/lib/oauth/runtime.ts');
const { decodeKey, openSecret, sealSecret } = await import('../src/lib/oauth/tokenCipher.ts');
const { isSameOriginRequest, oauthSession } = await import('../src/lib/oauth/http.ts');
const { createSessionToken } = await import('../src/lib/sessionAuth.ts');
const startRoute = await import('../app/api/oauth/[provider]/start/route.ts');
const callbackRoute = await import('../app/api/oauth/[provider]/callback/route.ts');
const statusRoute = await import('../app/api/oauth/[provider]/status/route.ts');
const disconnectRoute = await import('../app/api/oauth/[provider]/disconnect/route.ts');

const KEY = decodeKey(env.OAUTH_TOKEN_ENCRYPTION_KEY);
const ENDPOINT = 'https://actions.do-ai.run/mcp';

function row(overrides = {}) {
  return {
    connectionId: 'oauthConnections:1',
    organizationId: ORG_A,
    provider: 'digitalocean',
    status: 'active',
    endpointUrl: ENDPOINT,
    scope: 'action_gateway:execute',
    expiresAt: Date.now() + 3_600_000,
    accessToken: sealSecret('doo_v1_access', KEY),
    refreshToken: sealSecret('dor_v1_refresh', KEY),
    refreshLeaseId: null,
    refreshLeaseExpiresAt: null,
    lastRefreshedAt: null,
    lastError: null,
    ...overrides,
  };
}

function baseStore(overrides = {}) {
  return {
    getConnection: async () => row(),
    getConnectionForAdmin: async () => row(),
    claimRefresh: async () => ({ claimed: true }),
    commitRefresh: async () => {},
    releaseRefresh: async () => {},
    markConnectionError: async () => {},
    upsertConnection: async () => ({ connectionId: 'x', created: true }),
    deleteConnection: async () => true,
    ...overrides,
  };
}

function tokenResponse(access = 'doo_v1_new', refresh = 'dor_v1_new') {
  return new Response(
    JSON.stringify({ access_token: access, refresh_token: refresh, expires_in: 3600, scope: 'action_gateway:execute' }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

test('refresh: renueva, cifra y confirma el lease', async () => {
  let committed = null;
  let sentBody = null;
  const store = baseStore({
    getConnection: async () => row({ expiresAt: Date.now() - 1000 }),
    commitRefresh: async (input) => {
      committed = input;
    },
  });
  const fakeFetch = async (_url, init) => {
    sentBody = new URLSearchParams(String(init.body));
    return tokenResponse();
  };

  const token = await getOAuthAccessToken(
    { organizationId: ORG_A, provider: 'digitalocean' },
    { store, fetchImpl: fakeFetch, sleep: async () => {} },
  );

  assert.equal(token.accessToken, 'doo_v1_new');
  assert.equal(sentBody.get('grant_type'), 'refresh_token');
  assert.equal(sentBody.get('refresh_token'), 'dor_v1_refresh');
  assert.equal(committed.leaseId.length > 0, true);
  assert.equal(openSecret(committed.accessToken, KEY), 'doo_v1_new');
  assert.equal(openSecret(committed.refreshToken, KEY), 'dor_v1_new');
  assert.ok(committed.expiresAt > Date.now());
});

test('refresh rechazado: libera lease, marca error y no devuelve token', async () => {
  const calls = { released: null, marked: null };
  const store = baseStore({
    getConnection: async () => row({ expiresAt: Date.now() - 1000 }),
    releaseRefresh: async (_id, _lease, error) => {
      calls.released = error;
    },
    markConnectionError: async (_id, error) => {
      calls.marked = error;
    },
  });
  const fakeFetch = async () =>
    new Response(JSON.stringify({ error: 'invalid_grant' }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    });

  await assert.rejects(
    () =>
      getOAuthAccessToken(
        { organizationId: ORG_A, provider: 'digitalocean' },
        { store, fetchImpl: fakeFetch, sleep: async () => {} },
      ),
    (error) => error.code === 'refresh_failed',
  );
  assert.equal(calls.released, 'invalid_grant');
  assert.equal(calls.marked, 'invalid_grant');
});

test('refresh concurrente: espera el lease y usa el token renovado por el otro proceso', async () => {
  let reads = 0;
  const store = baseStore({
    getConnection: async () => {
      reads += 1;
      return reads === 1 ? row({ expiresAt: Date.now() - 1000 }) : row({ expiresAt: Date.now() + 3_600_000 });
    },
    claimRefresh: async () => ({ claimed: false, code: 'refresh_in_progress' }),
  });
  const token = await getOAuthAccessToken(
    { organizationId: ORG_A, provider: 'digitalocean' },
    { store, sleep: async () => {} },
  );
  assert.equal(token.accessToken, 'doo_v1_access');
  assert.ok(reads >= 2);
});

test('refresh concurrente sin resultado: falla con refresh_in_progress', async () => {
  const store = baseStore({
    getConnection: async () => row({ expiresAt: Date.now() - 1000 }),
    claimRefresh: async () => ({ claimed: false, code: 'refresh_in_progress' }),
  });
  await assert.rejects(
    () =>
      getOAuthAccessToken(
        { organizationId: ORG_A, provider: 'digitalocean' },
        { store, sleep: async () => {} },
      ),
    (error) => error.code === 'refresh_in_progress',
  );
});

test('sin conexión no hay token', async () => {
  const store = baseStore({ getConnection: async () => null });
  await assert.rejects(
    () => getOAuthAccessToken({ organizationId: ORG_A, provider: 'digitalocean' }, { store }),
    (error) => error.code === 'not_connected',
  );
});

test('un endpoint manipulado no recibe el token', async () => {
  const store = baseStore({ getConnection: async () => row({ endpointUrl: 'https://evil.example/mcp' }) });
  await assert.rejects(
    () => getOAuthAccessToken({ organizationId: ORG_A, provider: 'digitalocean' }, { store }),
    (error) => error.code === 'endpoint_not_allowed',
  );
});

test('desconexión: revoca con el bearer y borra la fila', async () => {
  let revokedWith = null;
  const store = baseStore({
    deleteConnection: async () => true,
  });
  const result = await disconnectOAuthConnection(
    { organizationId: ORG_A, provider: 'digitalocean', actorAddress: ACTORS.admin },
    {
      store,
      fetchImpl: async (_url, init) => {
        revokedWith = init.headers.Authorization;
        return new Response('{}', { status: 200 });
      },
    },
  );
  assert.equal(revokedWith, 'Bearer doo_v1_access');
  assert.deepEqual(result, { deleted: true, remoteRevoked: true });
});

test('desconexión: si el proveedor falla, borra igual e informa remoteGrantRevoked=false', async () => {
  const store = baseStore({ deleteConnection: async () => true });
  const result = await disconnectOAuthConnection(
    { organizationId: ORG_A, provider: 'digitalocean', actorAddress: ACTORS.admin },
    { store, fetchImpl: async () => new Response('{}', { status: 401 }) },
  );
  assert.deepEqual(result, { deleted: true, remoteRevoked: false });
});

test('desconexión: sin rol admin no se intenta revocar', async () => {
  let fetchCalls = 0;
  const store = baseStore({
    getConnectionForAdmin: async () => {
      throw new Error('forbidden');
    },
  });
  await assert.rejects(
    () =>
      disconnectOAuthConnection(
        { organizationId: ORG_A, provider: 'digitalocean', actorAddress: ACTORS.operator },
        { store, fetchImpl: async () => { fetchCalls += 1; return new Response('{}', { status: 200 }); } },
      ),
    /forbidden/,
  );
  assert.equal(fetchCalls, 0);
});

test('mismo origen: acepta same-origin y rechaza cross-site', () => {
  const same = new Request('https://app.example/api/oauth/digitalocean/start', {
    headers: { origin: 'https://app.example', 'sec-fetch-site': 'same-origin' },
  });
  assert.equal(isSameOriginRequest(same), true);

  const cross = new Request('https://app.example/api/oauth/digitalocean/start', {
    headers: { origin: 'https://evil.example', 'sec-fetch-site': 'same-origin' },
  });
  assert.equal(isSameOriginRequest(cross), false);

  const fetchSiteCross = new Request('https://app.example/api/oauth/digitalocean/start', {
    headers: { origin: 'https://app.example', 'sec-fetch-site': 'cross-site' },
  });
  assert.equal(isSameOriginRequest(fetchSiteCross), false);
});

test('sesión: sin cookie no hay contexto; con cookie firmada sí', () => {
  const anonymous = new Request('https://app.example/api/oauth/digitalocean/status');
  assert.equal(oauthSession(anonymous), null);

  const token = createSessionToken('0xAbC', { organizationId: ORG_A });
  assert.ok(token);
  const authenticated = new Request('https://app.example/api/oauth/digitalocean/status', {
    headers: { cookie: `ad_session=${token}` },
  });
  assert.deepEqual(oauthSession(authenticated), { address: '0xabc', organizationId: ORG_A });
});

test('start: sin sesión 401, cross-site 403, proveedor no soportado 404', async () => {
  const noSession = await startRoute.GET(
    new Request('https://app.example/api/oauth/digitalocean/start', { headers: { origin: 'https://app.example' } }),
    { params: { provider: 'digitalocean' } },
  );
  assert.equal(noSession.status, 401);

  const token = createSessionToken('0xadmin', { organizationId: ORG_A });
  const crossSite = await startRoute.GET(
    new Request('https://app.example/api/oauth/digitalocean/start', {
      headers: { origin: 'https://evil.example', cookie: `ad_session=${token}` },
    }),
    { params: { provider: 'digitalocean' } },
  );
  assert.equal(crossSite.status, 403);

  const unsupported = await startRoute.GET(
    new Request('https://app.example/api/oauth/acme/start', {
      headers: { origin: 'https://app.example', cookie: `ad_session=${token}` },
    }),
    { params: { provider: 'acme' } },
  );
  assert.equal(unsupported.status, 404);
});

test('callback: sin cookie vuelve al Dashboard con error estable', async () => {
  const response = await callbackRoute.GET(
    new Request('https://app.example/api/oauth/digitalocean/callback?code=x&state=y'),
    { params: { provider: 'digitalocean' } },
  );
  assert.equal(response.status, 302);
  const location = response.headers.get('location') ?? '';
  assert.match(location, /oauth=error/);
  assert.match(location, /reason=state_invalid/);
  assert.match(response.headers.get('set-cookie') ?? '', /Max-Age=0/);
});

test('status y disconnect exigen sesión', async () => {
  const status = await statusRoute.GET(
    new Request('https://app.example/api/oauth/digitalocean/status'),
    { params: { provider: 'digitalocean' } },
  );
  assert.equal(status.status, 401);

  const disconnect = await disconnectRoute.POST(
    new Request('https://app.example/api/oauth/digitalocean/disconnect', { method: 'POST' }),
    { params: { provider: 'digitalocean' } },
  );
  assert.equal(disconnect.status, 401);
});
