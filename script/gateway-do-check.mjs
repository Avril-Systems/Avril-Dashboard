/**
 * Gateway gestionado por Avril (DigitalOcean Action Gateway).
 *
 * Cubre validación de endpoint/actor, cabeceras, filtro read-only y política.
 * Sin red por defecto; con `DOAG_LIVE=1` hace un `tools/list` real (gratis).
 */
import './ts-resolver.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GATEWAY_ACTOR_PATTERN,
  isGatewayActorId,
  isGatewayEndpoint,
  isGatewayProviderId,
  normalizeGatewayEndpoint,
} from '../convex/lib/gatewayProviders.ts';
import {
  GATEWAY_META_TOOLS,
  GatewayConfigError,
  buildGatewayHeaders,
  discoverGatewayTools,
  getGatewayServiceToken,
  selectGatewayReadOnlyTools,
} from '../src/lib/gateway/digitalOceanGateway.ts';

const { decideExtensionInvocation, validateExtensionDefinition } = await import(
  '../convex/lib/extensionPolicy.ts'
);

const ENDPOINT = 'https://actions.do-ai.run/mcp/endpoint/2393f6ed-6664-41e2-af58-029a74bdcfa7';
const ACTOR = 'avril.systems';
const READ_TOOL = {
  name: 'gmail_list_labels',
  annotations: { readOnlyHint: true, destructiveHint: false },
};

test('el endpoint del gateway exige HTTPS, host del proveedor y ruta /mcp', () => {
  assert.equal(isGatewayProviderId('digitalocean'), true);
  assert.equal(isGatewayProviderId('acme'), false);
  assert.equal(isGatewayEndpoint('digitalocean', ENDPOINT), true);
  assert.equal(isGatewayEndpoint('digitalocean', 'http://actions.do-ai.run/mcp'), false);
  assert.equal(isGatewayEndpoint('digitalocean', 'https://evil.example/mcp'), false);
  assert.equal(isGatewayEndpoint('digitalocean', 'https://actions.do-ai.run/v2/tools'), false);
  assert.equal(isGatewayEndpoint('digitalocean', `${ENDPOINT}?x=1`), false);
  assert.equal(isGatewayEndpoint('digitalocean', 'https://user:pass@actions.do-ai.run/mcp'), false);
  assert.equal(normalizeGatewayEndpoint('digitalocean', `${ENDPOINT}/`), ENDPOINT);
});

test('el actor acepta solo el charset de DigitalOcean', () => {
  assert.equal(GATEWAY_ACTOR_PATTERN.test(ACTOR), true);
  assert.equal(isGatewayActorId('org-abc.123_x'), true);
  assert.equal(isGatewayActorId('org:abc'), false);
  assert.equal(isGatewayActorId('con espacio'), false);
  assert.equal(isGatewayActorId(''), false);
});

test('las cabeceras usan Bearer y X-Actor-Id', () => {
  assert.deepEqual(buildGatewayHeaders({ token: '  tok  ', actorId: ACTOR }), {
    Authorization: 'Bearer tok',
    'X-Actor-Id': ACTOR,
  });
  assert.throws(() => buildGatewayHeaders({ token: '', actorId: ACTOR }), (e) => e.code === 'missing_service_token');
  assert.throws(() => buildGatewayHeaders({ token: 'tok', actorId: 'org:bad' }), (e) => e.code === 'invalid_actor_id');
});

test('el token de servicio se exige en el entorno', () => {
  assert.throws(() => getGatewayServiceToken({}), (e) => e instanceof GatewayConfigError && e.code === 'missing_service_token');
  assert.equal(getGatewayServiceToken({ DIGITALOCEAN_ACTION_GATEWAY_TOKEN: 'tok' }), 'tok');
});

test('el filtro solo conserva tools read-only y excluye meta-tools', () => {
  const tools = selectGatewayReadOnlyTools([
    READ_TOOL,
    { name: 'action_invoke', annotations: { readOnlyHint: true } },
    { name: 'action_code', annotations: { readOnlyHint: true } },
    { name: 'write_tool', annotations: { readOnlyHint: false } },
    { name: 'no_annotations' },
    { name: 'destructive', annotations: { readOnlyHint: true, destructiveHint: true } },
    { name: '  ' },
  ]);
  assert.deepEqual(tools, [{ name: 'gmail_list_labels', permission: 'read', requiresHumanApproval: false }]);
  assert.equal(GATEWAY_META_TOOLS.has('action_invoke'), true);
});

function gatewayExtension(overrides = {}) {
  return {
    organizationId: 'organizations:org_a',
    key: 'digitalocean-action-gateway',
    name: 'DigitalOcean Action Gateway',
    type: 'mcp',
    endpointUrl: ENDPOINT,
    tools: [
      { name: 'gmail_list_labels', permission: 'read', requiresHumanApproval: false },
      { name: 'gmail_send', permission: 'write', requiresHumanApproval: true },
    ],
    authMode: 'gateway',
    authProvider: 'digitalocean',
    authActorId: ACTOR,
    enabled: true,
    ...overrides,
  };
}

test('la política acepta una capacidad gateway read-only', () => {
  const result = validateExtensionDefinition({
    key: 'digitalocean-action-gateway',
    name: 'DigitalOcean Action Gateway',
    type: 'mcp',
    endpointUrl: ENDPOINT,
    tools: [{ name: 'gmail_list_labels', permission: 'read', requiresHumanApproval: false }],
    authMode: 'gateway',
    authProvider: 'digitalocean',
    authActorId: ACTOR,
  });
  assert.equal(result.ok, true, result.errors.join('; '));
});

test('la política rechaza escrituras, endpoint ajeno y actor inválido', () => {
  const base = {
    key: 'digitalocean-action-gateway',
    name: 'DOAG',
    type: 'mcp',
    endpointUrl: ENDPOINT,
    tools: [{ name: 'gmail_list_labels', permission: 'read', requiresHumanApproval: false }],
    authMode: 'gateway',
    authProvider: 'digitalocean',
    authActorId: ACTOR,
  };
  assert.equal(validateExtensionDefinition({ ...base, tools: [{ name: 'gmail_send', permission: 'write', requiresHumanApproval: true }] }).ok, false);
  assert.equal(validateExtensionDefinition({ ...base, endpointUrl: 'https://evil.example/mcp' }).ok, false);
  assert.equal(validateExtensionDefinition({ ...base, authActorId: 'org:bad' }).ok, false);
  assert.equal(validateExtensionDefinition({ ...base, authProvider: 'acme' }).ok, false);
});

function decide(extensionOverrides = {}, toolId = 'gmail_list_labels') {
  return decideExtensionInvocation({
    context: {
      organizationId: 'organizations:org_a',
      sessionId: 'sessions:1',
      agentKey: 'prospecting',
      sessionBelongsToOrganization: true,
      agentExistsInSession: true,
    },
    extension: gatewayExtension(extensionOverrides),
    assignment: {
      organizationId: 'organizations:org_a',
      sessionId: 'sessions:1',
      agentKey: 'prospecting',
      enabled: true,
      allowedTools: ['gmail_list_labels', 'gmail_send'],
    },
    toolId,
  });
}

test('la invocación gateway read-only se permite', () => {
  const decision = decide();
  assert.equal(decision.allowed, true);
  assert.equal(decision.code, 'allowed_read');
});

test('la invocación gateway deniega escrituras, endpoints ajenos y actor ausente', () => {
  assert.equal(decide({}, 'gmail_send').code, 'gateway_write_not_allowed');
  assert.equal(decide({ endpointUrl: 'https://evil.example/mcp' }).code, 'endpoint_not_allowed');
  assert.equal(decide({ authProvider: undefined }).code, 'gateway_provider_missing');
  assert.equal(decide({ authActorId: undefined }).code, 'gateway_actor_missing');
});

test('descubrimiento: usa el token de servicio, el actor y filtra read-only', async () => {
  let captured = null;
  const fakeConnect = async (endpoint, timeoutMs, options) => {
    captured = { endpoint, timeoutMs, options };
    return {
      ok: true,
      data: {
        listTools: async () => ({
          ok: true,
          data: [READ_TOOL, { name: 'action_code', annotations: { readOnlyHint: true } }, { name: 'write_tool' }],
        }),
      },
    };
  };
  const result = await discoverGatewayTools({
    provider: 'digitalocean',
    endpointUrl: ENDPOINT,
    actorId: ACTOR,
    token: 'tok',
    connect: fakeConnect,
  });
  assert.equal(captured.endpoint, ENDPOINT);
  assert.equal(captured.options.headers.Authorization, 'Bearer tok');
  assert.equal(captured.options.headers['X-Actor-Id'], ACTOR);
  assert.deepEqual(result.tools.map((t) => t.name), ['gmail_list_labels']);
  assert.equal(result.total, 3);
});

test('descubrimiento: rechaza configuración inválida antes de conectar', async () => {
  let connects = 0;
  const connect = async () => {
    connects += 1;
    throw new Error('no debería conectar');
  };
  await assert.rejects(
    () => discoverGatewayTools({ provider: 'digitalocean', endpointUrl: 'https://evil.example/mcp', actorId: ACTOR, token: 't', connect }),
    (e) => e.code === 'endpoint_not_allowed',
  );
  await assert.rejects(
    () => discoverGatewayTools({ provider: 'digitalocean', endpointUrl: ENDPOINT, actorId: 'org:bad', token: 't', connect }),
    (e) => e.code === 'invalid_actor_id',
  );
  assert.equal(connects, 0);
});

test('live (opcional): tools/list real del gateway', async (t) => {
  if (process.env.DOAG_LIVE !== '1') {
    t.skip('DOAG_LIVE!=1');
    return;
  }
  const endpointUrl = process.env.DOAG_ENDPOINT ?? ENDPOINT;
  const actorId = process.env.DOAG_ACTOR ?? ACTOR;
  const token = getGatewayServiceToken();
  const result = await discoverGatewayTools({ provider: 'digitalocean', endpointUrl, actorId, token });
  assert.ok(result.total >= 1, 'el gateway debe exponer al menos una tool');
  assert.ok(result.tools.every((tool) => tool.permission === 'read'));
});
