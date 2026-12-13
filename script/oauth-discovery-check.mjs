/**
 * Descubrimiento read-only y política de capacidades OAuth.
 *
 * Simulado: el MCP se inyecta y no hay red.
 */
import './oauth-ts-resolver.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OAUTH_META_TOOLS,
  buildOAuthMcpHeaders,
  detectGatewayApprovalRequired,
  discoverProviderTools,
  getOAuthAccessToken,
  selectReadOnlyTools,
} from '../src/lib/oauth/runtime.ts';
import { decodeKey, sealSecret } from '../src/lib/oauth/tokenCipher.ts';
import { setOAuthEnv } from './oauth-test-support.mjs';

const { decideExtensionInvocation, validateExtensionDefinition } = await import(
  '../convex/lib/extensionPolicy.ts'
);

const env = setOAuthEnv();
const KEY = decodeKey(env.OAUTH_TOKEN_ENCRYPTION_KEY);
const ENDPOINT = 'https://actions.do-ai.run/mcp';

function connectionRow(overrides = {}) {
  return {
    connectionId: 'oauthConnections:1',
    organizationId: 'organizations:org_a',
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

const READ_TOOL = {
  name: 'firecrawl_get_parse_formats',
  annotations: { readOnlyHint: true, destructiveHint: false },
};

test('solo conserva tools explícitamente read-only', () => {
  const tools = selectReadOnlyTools([
    READ_TOOL,
    { name: 'write_tool', annotations: { readOnlyHint: false } },
    { name: 'unknown_annotations' },
    { name: 'destructive_read', annotations: { readOnlyHint: true, destructiveHint: true } },
    { name: '   ' },
  ]);
  assert.deepEqual(tools, [{ name: 'firecrawl_get_parse_formats', permission: 'read', requiresHumanApproval: false }]);
});

test('excluye los meta-tools que pueden invocar escrituras o ejecutar código', () => {
  const tools = selectReadOnlyTools([
    { name: 'action_invoke', annotations: { readOnlyHint: true } },
    { name: 'action_code', annotations: { readOnlyHint: true } },
    { name: 'action_search', annotations: { readOnlyHint: true } },
  ]);
  assert.deepEqual(tools.map((tool) => tool.name), ['action_search']);
  assert.equal(OAUTH_META_TOOLS.has('action_invoke'), true);
  assert.equal(OAUTH_META_TOOLS.has('action_code'), true);
});

test('la política acepta una extensión OAuth read-only', () => {
  const result = validateExtensionDefinition({
    key: 'digitalocean-action-gateway',
    name: 'DigitalOcean Action Gateway',
    type: 'mcp',
    endpointUrl: ENDPOINT,
    tools: [{ name: READ_TOOL.name, permission: 'read', requiresHumanApproval: false }],
    authMode: 'oauth',
    authProvider: 'digitalocean',
  });
  assert.equal(result.ok, true, result.errors.join('; '));
});

test('la política rechaza escrituras, endpoints ajenos y proveedor ausente', () => {
  assert.equal(
    validateExtensionDefinition({
      key: 'digitalocean-action-gateway',
      name: 'DO',
      type: 'mcp',
      endpointUrl: ENDPOINT,
      tools: [{ name: 'write', permission: 'write', requiresHumanApproval: true }],
      authMode: 'oauth',
      authProvider: 'digitalocean',
    }).ok,
    false,
  );
  assert.equal(
    validateExtensionDefinition({
      key: 'digitalocean-action-gateway',
      name: 'DO',
      type: 'mcp',
      endpointUrl: 'https://evil.example/mcp',
      tools: [{ name: 'read', permission: 'read', requiresHumanApproval: false }],
      authMode: 'oauth',
      authProvider: 'digitalocean',
    }).ok,
    false,
  );
  assert.equal(
    validateExtensionDefinition({
      key: 'digitalocean-action-gateway',
      name: 'DO',
      type: 'mcp',
      endpointUrl: ENDPOINT,
      tools: [{ name: 'read', permission: 'read', requiresHumanApproval: false }],
      authMode: 'oauth',
      authProvider: 'acme',
    }).ok,
    false,
  );
});

function decide(extensionOverrides = {}, toolId = READ_TOOL.name) {
  return decideExtensionInvocation({
    context: {
      organizationId: 'organizations:org_a',
      sessionId: 'sessions:1',
      agentKey: 'prospecting',
      sessionBelongsToOrganization: true,
      agentExistsInSession: true,
    },
    extension: {
      organizationId: 'organizations:org_a',
      key: 'digitalocean-action-gateway',
      name: 'DigitalOcean Action Gateway',
      type: 'mcp',
      endpointUrl: ENDPOINT,
      tools: [
        { name: READ_TOOL.name, permission: 'read', requiresHumanApproval: false },
        { name: 'write_tool', permission: 'write', requiresHumanApproval: true },
      ],
      enabled: true,
      authMode: 'oauth',
      authProvider: 'digitalocean',
      ...extensionOverrides,
    },
    assignment: {
      organizationId: 'organizations:org_a',
      sessionId: 'sessions:1',
      agentKey: 'prospecting',
      enabled: true,
      allowedTools: [READ_TOOL.name, 'write_tool'],
    },
    toolId,
  });
}

test('la invocación read-only se permite', () => {
  const decision = decide();
  assert.equal(decision.allowed, true);
  assert.equal(decision.code, 'allowed_read');
});

test('una tool write en OAuth se deniega aunque esté asignada', () => {
  const decision = decide({}, 'write_tool');
  assert.equal(decision.allowed, false);
  assert.equal(decision.code, 'oauth_write_not_allowed');
});

test('un endpoint que no es del proveedor se deniega', () => {
  const decision = decide({ endpointUrl: 'https://evil.example/mcp' });
  assert.equal(decision.allowed, false);
  assert.equal(decision.code, 'endpoint_not_allowed');
});

test('sin authProvider la extensión OAuth se deniega', () => {
  const decision = decide({ authProvider: undefined });
  assert.equal(decision.allowed, false);
  assert.equal(decision.code, 'oauth_provider_missing');
});

test('descubrimiento: usa el bearer de la organización y filtra read-only', async () => {
  let captured = null;
  const fakeConnect = async (endpoint, timeoutMs, options) => {
    captured = { endpoint, timeoutMs, options };
    return {
      ok: true,
      data: {
        listTools: async () => ({
          ok: true,
          data: [
            READ_TOOL,
            { name: 'action_invoke', annotations: { readOnlyHint: true } },
            { name: 'write_tool', annotations: { readOnlyHint: false } },
          ],
        }),
      },
    };
  };
  const store = {
    getConnection: async () => connectionRow(),
    claimRefresh: async () => ({ claimed: true }),
    commitRefresh: async () => {},
    releaseRefresh: async () => {},
    markConnectionError: async () => {},
    upsertConnection: async () => ({ connectionId: 'x', created: true }),
    deleteConnection: async () => true,
    getConnectionForAdmin: async () => null,
  };

  const result = await discoverProviderTools(
    { organizationId: 'organizations:org_a', provider: 'digitalocean' },
    { store, connect: fakeConnect },
  );

  assert.equal(result.endpointUrl, ENDPOINT);
  assert.equal(result.total, 3);
  assert.deepEqual(result.tools.map((tool) => tool.name), [READ_TOOL.name]);
  assert.equal(captured.endpoint, ENDPOINT);
  assert.equal(captured.options.headers.Authorization, 'Bearer doo_v1_access');
});

test('descubrimiento sin conexión falla con código estable', async () => {
  const store = {
    getConnection: async () => null,
    claimRefresh: async () => ({ claimed: false, code: 'not_found' }),
    commitRefresh: async () => {},
    releaseRefresh: async () => {},
    markConnectionError: async () => {},
    upsertConnection: async () => ({ connectionId: 'x', created: true }),
    deleteConnection: async () => true,
    getConnectionForAdmin: async () => null,
  };
  await assert.rejects(
    () => discoverProviderTools({ organizationId: 'organizations:org_a', provider: 'digitalocean' }, { store }),
    (error) => error.code === 'not_connected',
  );
});

test('descubrimiento: un initialize fallido no devuelve tools', async () => {
  const store = {
    getConnection: async () => connectionRow(),
    claimRefresh: async () => ({ claimed: true }),
    commitRefresh: async () => {},
    releaseRefresh: async () => {},
    markConnectionError: async () => {},
    upsertConnection: async () => ({ connectionId: 'x', created: true }),
    deleteConnection: async () => true,
    getConnectionForAdmin: async () => null,
  };
  const fakeConnect = async () => ({ ok: false, kind: 'auth', message: 'HTTP authentication failed.' });
  await assert.rejects(
    () => discoverProviderTools({ organizationId: 'organizations:org_a', provider: 'digitalocean' }, { store, connect: fakeConnect }),
    (error) => error.code.startsWith('mcp_initialize_failed'),
  );
});

test('las cabeceras MCP son Bearer y no admiten token vacío', () => {
  assert.deepEqual(buildOAuthMcpHeaders('abc'), { Authorization: 'Bearer abc' });
  assert.throws(() => buildOAuthMcpHeaders(''), /access token/i);
});

test('detecta requires_approval del Action Gateway', () => {
  assert.equal(detectGatewayApprovalRequired({ _meta: { status: 'requires_approval' } }, null), true);
  assert.equal(detectGatewayApprovalRequired({ status: 'requires_approval' }, null), true);
  assert.equal(detectGatewayApprovalRequired(null, '{"result":{"_meta":{"status":"requires_approval"}}}'), true);
  assert.equal(detectGatewayApprovalRequired({ status: 'succeeded' }, 'ok'), false);
});

test('el token se descifra solo en el proceso servidor', async () => {
  const store = {
    getConnection: async () => connectionRow(),
    claimRefresh: async () => ({ claimed: true }),
    commitRefresh: async () => {},
    releaseRefresh: async () => {},
    markConnectionError: async () => {},
    upsertConnection: async () => ({ connectionId: 'x', created: true }),
    deleteConnection: async () => true,
    getConnectionForAdmin: async () => null,
  };
  const token = await getOAuthAccessToken(
    { organizationId: 'organizations:org_a', provider: 'digitalocean' },
    { store },
  );
  assert.equal(token.accessToken, 'doo_v1_access');
  assert.equal(token.endpointUrl, ENDPOINT);
});
