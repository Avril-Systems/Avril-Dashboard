/**
 * Cliente de control plane del gateway: endpoints, conexiones y catálogo.
 * Todo simulado con `fetch` inyectado; sin red ni recursos.
 */
import './ts-resolver.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GatewayControlPlaneError,
  buildGatewayPolicy,
  createConnection,
  createEndpoint,
  getConnection,
  listConnections,
  listEndpoints,
  listProviderCredentials,
  listProviders,
  listReadOnlyCatalogTools,
  providerAvailability,
  reconnectConnection,
  refreshConnectionStatus,
} from '../src/lib/gateway/digitalOceanControlPlane.ts';

const TOKEN = 'test-token';

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

test('crea endpoint con actor, tools, precarga y política', async () => {
  let captured = null;
  const fetchImpl = async (url, init) => {
    captured = { url, method: init.method, body: JSON.parse(init.body), auth: init.headers.Authorization };
    return jsonResponse({
      endpoint: { id: 'ep-1', name: 'avril-org-a', mcp_url: 'https://actions.do-ai.run/mcp/endpoint/ep-1', actor_id: 'org-a' },
    }, 201);
  };
  const endpoint = await createEndpoint({
    name: 'avril-org-a',
    actorId: 'org-a',
    tools: ['gmail_list_labels'],
    preloadTools: ['gmail_list_labels'],
    policy: buildGatewayPolicy(['gmail_list_labels']),
    token: TOKEN,
    fetchImpl,
  });
  assert.equal(captured.url, 'https://api.digitalocean.com/v2/action-gateway/endpoints');
  assert.equal(captured.method, 'POST');
  assert.equal(captured.auth, `Bearer ${TOKEN}`);
  assert.equal(captured.body.name, 'avril-org-a');
  assert.equal(captured.body.version.actor_id, 'org-a');
  assert.deepEqual(captured.body.version.tools, ['gmail_list_labels']);
  assert.deepEqual(captured.body.version.config.preloadTools, ['gmail_list_labels']);
  assert.equal(captured.body.version.policy.defaultAction, 'deny');
  assert.equal(endpoint.mcpUrl, 'https://actions.do-ai.run/mcp/endpoint/ep-1');
});

test('lista endpoints y se detiene al terminar la página', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return jsonResponse({ endpoints: [{ id: `ep-${calls}`, name: `n-${calls}`, mcp_url: `https://actions.do-ai.run/mcp/endpoint/ep-${calls}` }] });
  };
  const endpoints = await listEndpoints({ token: TOKEN, fetchImpl });
  assert.equal(endpoints.length, 1);
  assert.equal(calls, 1);
});

test('filtra conexiones por actor', async () => {
  const fetchImpl = async () =>
    jsonResponse({
      connections: [
        { id: 'c1', provider: 'gmail', user_id: 'org-a', status: 'active' },
        { id: 'c2', provider: 'gmail', user_id: 'org-b', status: 'pending' },
      ],
    });
  const own = await listConnections({ actorId: 'org-a', token: TOKEN, fetchImpl });
  assert.deepEqual(own.map((c) => c.id), ['c1']);
});

test('crea conexión con user_id y devuelve enlace/código', async () => {
  let body = null;
  const fetchImpl = async (_url, init) => {
    body = JSON.parse(init.body);
    return jsonResponse(
      {
        connection: { id: 'c1', provider: 'gmail', user_id: 'org-a', status: 'pending' },
        authorization: { connect_url: 'https://cloud.digitalocean.com/connect/abc', verification_code: '123456' },
      },
      201,
    );
  };
  const result = await createConnection({
    provider: 'gmail',
    actorId: 'org-a',
    scopes: ['gmail.readonly'],
    token: TOKEN,
    fetchImpl,
  });
  assert.equal(body.provider, 'gmail');
  assert.equal(body.user_id, 'org-a');
  assert.deepEqual(body.scopes, ['gmail.readonly']);
  assert.equal(result.connection.status, 'pending');
  assert.equal(result.authorization.connectUrl, 'https://cloud.digitalocean.com/connect/abc');
  assert.equal(result.authorization.verificationCode, '123456');
});

test('mapea errores del control plane sin filtrar el cuerpo', async () => {
  const fetchImpl = async () =>
    jsonResponse({ id: 'endpoint_limit_exceeded', message: 'endpoint limit 50 reached' }, 429);
  await assert.rejects(
    () => createEndpoint({
      name: 'x',
      actorId: 'org-x',
      tools: ['gmail_list_labels'],
      preloadTools: [],
      policy: buildGatewayPolicy(['gmail_list_labels']),
      token: TOKEN,
      fetchImpl,
    }),
    (error) => {
      assert.ok(error instanceof GatewayControlPlaneError);
      assert.equal(error.status, 429);
      assert.equal(error.code, 'endpoint_limit_exceeded');
      return true;
    },
  );
});

test('el catálogo solo devuelve tools read-only de los packs', async () => {
  const seenToolkit = [];
  const fetchImpl = async (url) => {
    const parsed = new URL(url);
    const toolkit = parsed.searchParams.get('toolkit_id');
    seenToolkit.push(toolkit);
    if (toolkit === 'gmail') {
      return jsonResponse({
        definitions: [
          { name: 'gmail_list_labels', annotations: { readOnlyHint: true, destructiveHint: false }, auth: { provider: 'gmail' } },
          { name: 'gmail_send', annotations: { readOnlyHint: false }, auth: { provider: 'gmail' } },
          { name: 'gmail_delete', annotations: { readOnlyHint: true, destructiveHint: true }, auth: { provider: 'gmail' } },
        ],
      });
    }
    return jsonResponse({ definitions: [] });
  };
  const tools = await listReadOnlyCatalogTools({ providers: ['gmail'], token: TOKEN, fetchImpl });
  assert.deepEqual(tools, [{ name: 'gmail_list_labels', provider: 'gmail' }]);
  assert.deepEqual(seenToolkit, ['gmail']);
});

test('la política permite solo las tools dadas y la búsqueda', () => {
  const policy = buildGatewayPolicy(['gmail_list_labels']);
  assert.equal(policy.defaultAction, 'deny');
  assert.deepEqual(
    policy.rules.map((rule) => `${rule.tool}:${rule.action}`),
    ['action_search:allow', 'gmail_list_labels:allow', 'action_invoke:deny', 'action_code:deny'],
  );
});

test('lista credenciales del equipo sin secretos', async () => {
  const fetchImpl = async () =>
    jsonResponse({
      credentials: [
        { id: 'cred-1', provider: 'gmail', status: 'PROVIDER_CREDENTIAL_STATUS_ACTIVE', secret: 'no-debe-salir' },
      ],
    });
  const credentials = await listProviderCredentials({ token: TOKEN, fetchImpl });
  assert.deepEqual(credentials, [{ id: 'cred-1', provider: 'gmail', status: 'PROVIDER_CREDENTIAL_STATUS_ACTIVE' }]);
});

test('lista proveedores y calcula disponibilidad', async () => {
  const fetchImpl = async () =>
    jsonResponse({
      providers: [
        { name: 'gmail', display_name: 'Gmail', auth_types: ['user_oauth_app'], oauth_client_setup_url: 'https://console.cloud.google.com/auth/clients' },
        { name: 'github', display_name: 'GitHub', auth_types: ['oauth', 'user_oauth_app'] },
        { name: 'slack', display_name: 'Slack', auth_types: ['user_token'] },
      ],
    });
  const providers = await listProviders({ token: TOKEN, fetchImpl });
  assert.equal(providers.length, 3);
  assert.equal(providers[0].displayName, 'Gmail');
  assert.deepEqual(providerAvailability(providers[0], new Set()), { connectable: false, reason: 'requires_team_oauth_client' });
  assert.deepEqual(providerAvailability(providers[0], new Set(['gmail'])), { connectable: true, reason: '' });
  assert.deepEqual(providerAvailability(providers[1], new Set()), { connectable: true, reason: '' });
  assert.deepEqual(providerAvailability(providers[2], new Set()), { connectable: false, reason: 'requires_user_token' });
});

test('la conexión usa la credencial del equipo cuando existe', async () => {
  let body = null;
  const fetchImpl = async (_url, init) => {
    body = JSON.parse(init.body);
    return jsonResponse(
      {
        connection: { id: 'c1', provider: 'gmail', user_id: 'org-a', status: 'pending' },
        authorization: { connect_url: 'https://cloud.digitalocean.com/connect/abc', verification_code: '123456' },
      },
      201,
    );
  };
  await createConnection({
    provider: 'gmail',
    actorId: 'org-a',
    credentialId: 'cred-1',
    token: TOKEN,
    fetchImpl,
  });
  assert.deepEqual(body.credential, { team_credential: { credential_id: 'cred-1' } });
});

test('getConnection devuelve la autorización pendiente para reanudar', async () => {
  const fetchImpl = async () =>
    jsonResponse({
      connection: { id: 'c1', provider: 'gmail', user_id: 'org-a', status: 'pending' },
      authorization: { connect_url: 'https://cloud.digitalocean.com/connect/abc', verification_code: '123456' },
    });
  const detail = await getConnection('c1', { token: TOKEN, fetchImpl });
  assert.equal(detail.status, 'pending');
  assert.equal(detail.authorization.connectUrl, 'https://cloud.digitalocean.com/connect/abc');
  assert.equal(detail.authorization.verificationCode, '123456');
});


test('reconecta una conexión expirada con POST /reconnect y devuelve un enlace nuevo', async () => {
  let captured = null;
  const fetchImpl = async (url, init) => {
    captured = { url, method: init.method, body: JSON.parse(init.body), auth: init.headers.Authorization };
    return jsonResponse({
      connection: { id: 'c1', provider: 'notion', user_id: 'org-a', status: 'pending' },
      authorization: { connect_url: 'https://cloud.digitalocean.com/connect/xyz', verification_code: '654321' },
    });
  };
  const resumed = await reconnectConnection('c1', { token: TOKEN, fetchImpl });
  assert.equal(captured.url, 'https://api.digitalocean.com/v2/action-gateway/connections/c1/reconnect');
  assert.equal(captured.method, 'POST');
  assert.deepEqual(captured.body, {});
  assert.equal(captured.auth, `Bearer ${TOKEN}`);
  assert.equal(resumed.connection.status, 'pending');
  assert.equal(resumed.authorization.connectUrl, 'https://cloud.digitalocean.com/connect/xyz');
  assert.equal(resumed.authorization.verificationCode, '654321');
});

test('getConnection conserva los campos white-label (authorization_url y state)', async () => {
  const fetchImpl = async () =>
    jsonResponse({
      connection: { id: 'c1', provider: 'notion', user_id: 'org-a', status: 'pending' },
      authorization: {
        status: 'requires_authorization',
        connect_url: 'https://cloud.digitalocean.com/connect/abc',
        authorization_url: 'https://api.notion.com/v1/oauth/authorize?client_id=x',
        state: 'signed-state',
        expires_at: '2026-12-22T06:13:02Z',
      },
    });
  const detail = await getConnection('c1', { token: TOKEN, fetchImpl });
  assert.equal(detail.authorization.authorizationUrl, 'https://api.notion.com/v1/oauth/authorize?client_id=x');
  assert.equal(detail.authorization.state, 'signed-state');
  assert.equal(detail.authorization.expiresAt, '2026-12-22T06:13:02Z');
});


test('refreshConnectionStatus consulta el detalle cuando el listado va con retraso', async () => {
  let calls = 0;
  const fetchImpl = async (url) => {
    calls += 1;
    assert.equal(url, 'https://api.digitalocean.com/v2/action-gateway/connections/c1');
    return jsonResponse({
      connection: { id: 'c1', provider: 'discord', user_id: 'org-a', status: 'active' },
    });
  };
  const fresh = await refreshConnectionStatus(
    { id: 'c1', provider: 'discord', userId: 'org-a', status: 'pending' },
    { token: TOKEN, fetchImpl },
  );
  assert.equal(calls, 1);
  assert.equal(fresh.status, 'active');
});

test('refreshConnectionStatus no consulta el detalle si la conexión ya está active', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return jsonResponse({});
  };
  const fresh = await refreshConnectionStatus(
    { id: 'c1', provider: 'discord', userId: 'org-a', status: 'active' },
    { token: TOKEN, fetchImpl },
  );
  assert.equal(calls, 0);
  assert.equal(fresh.status, 'active');
});
