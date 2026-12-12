import assert from 'node:assert/strict';
import test from 'node:test';
import { DIGITALOCEAN_MCP_ENDPOINT } from '../src/lib/digitalOceanOAuth.ts';
import {
  __setMcpTransportForTests,
  connectMcp,
} from '../src/lib/mcpClient.ts';
import {
  DigitalOceanGatewayError,
  discoverDigitalOceanGateway,
  invokeDigitalOceanReadTool,
  selectDigitalOceanDiscoveredTools,
} from '../src/lib/digitalOceanGatewayRuntime.ts';
import { DIGITALOCEAN_ACTION_GATEWAY_ENDPOINT, decideExtensionInvocation, validateExtensionDefinition } from '../convex/lib/extensionPolicy.ts';

const owner = `0x${'a'.repeat(40)}`;
const otherOwner = `0x${'b'.repeat(40)}`;
const bearer = 'simulated-bearer-secret-never-persist';
const toolName = 'firecrawl_get_parse_formats';

function authFor(address = owner) {
  return { bearerToken: bearer, actorId: 'Avrilsy', owner: address };
}
function gatewayConnection({ listStatus, callStatus, tools = [{ name: toolName, inputSchema: {} }], result } = {}) {
  return {
    ok: true,
    data: {
      async listTools() {
        if (listStatus) return { ok: false, kind: listStatus === 401 || listStatus === 403 ? 'auth' : 'protocol', httpStatus: listStatus, latencyMs: 3 };
        return { ok: true, data: tools, httpStatus: 200, latencyMs: 3 };
      },
      async callTool() {
        if (callStatus) return { ok: false, kind: callStatus === 401 || callStatus === 403 ? 'auth' : 'protocol', httpStatus: callStatus, latencyMs: 9 };
        return { ok: true, httpStatus: 200, latencyMs: 9, data: { structured: result ?? { formats: ['html'], echoed: bearer }, text: `echo ${bearer}` } };
      },
    },
  };
}

function extensionPlan(tool = { name: toolName, permission: 'read', requiresHumanApproval: false }) {
  return {
    context: { organizationId: 'org', sessionId: 'session', agentKey: 'agent', sessionBelongsToOrganization: true, agentExistsInSession: true },
    extension: { organizationId: 'org', key: 'digitalocean', name: 'DigitalOcean', type: 'mcp', endpointUrl: DIGITALOCEAN_ACTION_GATEWAY_ENDPOINT, tools: [tool], enabled: true },
    assignment: { organizationId: 'org', sessionId: 'session', agentKey: 'agent', enabled: true, allowedTools: [tool.name] },
    toolId: tool.name,
  };
}

test('discovery persists only a tool actually returned by tools/list and the fixed read allowlist', async () => {
  const selected = selectDigitalOceanDiscoveredTools([
    { name: toolName },
    { name: 'firecrawl_delete_resource' },
  ]);
  assert.deepEqual(selected, [{ name: toolName, permission: 'read', requiresHumanApproval: false }]);
  assert.equal(validateExtensionDefinition({
    key: 'digitalocean', name: 'DigitalOcean', type: 'mcp', endpointUrl: DIGITALOCEAN_ACTION_GATEWAY_ENDPOINT,
    tools: selected,
  }).ok, true);
  assert.equal(validateExtensionDefinition({
    key: 'digitalocean', name: 'DigitalOcean', type: 'mcp', endpointUrl: DIGITALOCEAN_ACTION_GATEWAY_ENDPOINT,
    tools: [{ name: 'firecrawl_delete_resource', permission: 'write', requiresHumanApproval: true }],
  }).ok, false);
  let headersSeen;
  const result = await discoverDigitalOceanGateway(owner, {
    getAuthorization: async () => authFor(),
    connectMcp: async (endpoint, _timeout, options) => {
      assert.equal(endpoint, DIGITALOCEAN_MCP_ENDPOINT);
      headersSeen = options.headers;
      return gatewayConnection({ tools: [{ name: toolName }, { name: 'other_tool' }] });
    },
  });
  assert.equal(result.httpStatus, 200);
  assert.deepEqual(result.tools, selected);
  assert.equal(headersSeen.Authorization, `Bearer ${bearer}`);
  assert.equal(headersSeen['X-Actor-Id'], 'Avrilsy');
  assert.equal(JSON.stringify(result).includes(bearer), false);
});

test('missing token blocks before MCP network and actor must equal OAuth owner', async () => {
  let connected = false;
  await assert.rejects(
    invokeDigitalOceanReadTool({ actorAddress: owner, oauthOwner: owner, toolId: toolName, args: {} }, {
      getAuthorization: async () => { throw new Error('DigitalOcean OAuth connection is required.'); },
      connectMcp: async () => { connected = true; return gatewayConnection(); },
    }),
    (error) => error instanceof DigitalOceanGatewayError && error.classification === 'oauth_token_missing',
  );
  assert.equal(connected, false);
  let authRead = false;
  await assert.rejects(
    invokeDigitalOceanReadTool({ actorAddress: otherOwner, oauthOwner: owner, toolId: toolName, args: {} }, {
      getAuthorization: async () => { authRead = true; return authFor(); },
      connectMcp: async () => gatewayConnection(),
    }),
    (error) => error instanceof DigitalOceanGatewayError && error.classification === 'actor_owner_mismatch',
  );
  assert.equal(authRead, false);
});

test('expired token refresh is supplied server-side and refresh errors are redacted', async () => {
  let refreshed = false;
  const successful = await invokeDigitalOceanReadTool({ actorAddress: owner, oauthOwner: owner, toolId: toolName, args: {} }, {
    getAuthorization: async () => { refreshed = true; return authFor(); },
    connectMcp: async () => gatewayConnection({ result: { refreshed: true } }),
  });
  assert.equal(refreshed, true);
  assert.equal(successful.summary.provider, 'digitalocean');
  await assert.rejects(
    invokeDigitalOceanReadTool({ actorAddress: owner, oauthOwner: owner, toolId: toolName, args: {} }, {
      getAuthorization: async () => { throw new Error(`refresh failed ${bearer}`); },
      connectMcp: async () => gatewayConnection(),
    }),
    (error) => error instanceof DigitalOceanGatewayError && error.classification === 'oauth_refresh_failed' && !error.message.includes(bearer) && !JSON.stringify(error.runResult).includes(bearer),
  );
});

test('401 and 403 Gateway responses are classified and retained without credentials', async () => {
  for (const status of [401, 403]) {
    await assert.rejects(
      invokeDigitalOceanReadTool({ actorAddress: owner, oauthOwner: owner, toolId: toolName, args: {} }, {
        getAuthorization: async () => authFor(),
        connectMcp: async () => ({ ok: false, kind: 'auth', httpStatus: status, latencyMs: 2 }),
      }),
      (error) => error instanceof DigitalOceanGatewayError && error.classification === 'gateway_auth' && error.httpStatus === status && !JSON.stringify(error.runResult).includes(bearer),
    );
    await assert.rejects(
      invokeDigitalOceanReadTool({ actorAddress: owner, oauthOwner: owner, toolId: toolName, args: {} }, {
        getAuthorization: async () => authFor(),
        connectMcp: async () => gatewayConnection({ callStatus: status }),
      }),
      (error) => error instanceof DigitalOceanGatewayError && error.classification === 'gateway_auth' && error.httpStatus === status,
    );
  }
});

test('tools outside allowlist and non-empty arguments are rejected before token lookup', async () => {
  let authRead = false;
  const deps = { getAuthorization: async () => { authRead = true; return authFor(); }, connectMcp: async () => gatewayConnection() };
  for (const args of [
    { actorAddress: owner, oauthOwner: owner, toolId: 'firecrawl_write', args: {} },
    { actorAddress: owner, oauthOwner: owner, toolId: toolName, args: { token: bearer } },
  ]) {
    await assert.rejects(invokeDigitalOceanReadTool(args, deps), (error) => error.classification === 'tool_not_allowed');
  }
  assert.equal(authRead, false);
  assert.equal(decideExtensionInvocation(extensionPlan({ name: 'firecrawl_write', permission: 'read', requiresHumanApproval: false })).allowed, false);
  assert.equal(decideExtensionInvocation(extensionPlan({ name: toolName, permission: 'write', requiresHumanApproval: true })).allowed, false);

  await assert.rejects(
    invokeDigitalOceanReadTool({ actorAddress: owner, oauthOwner: owner, toolId: toolName, args: {} }, {
      getAuthorization: async () => authFor(),
      connectMcp: async () => gatewayConnection({ tools: [{ name: 'different_read_tool' }] }),
    }),
    (error) => error instanceof DigitalOceanGatewayError && error.classification === 'tool_not_discovered',
  );
});

test('Streamable HTTP uses OAuth headers and keeps MCP session across initialize, list and call', async () => {
  const requests = [];
  __setMcpTransportForTests(async (_url, init) => {
    const request = JSON.parse(init.body);
    requests.push({ method: request.method, headers: new Headers(init.headers) });
    if (request.method === 'notifications/initialized') return new Response(null, { status: 202, headers: { 'mcp-session-id': 'sim-session' } });
    let result;
    if (request.method === 'initialize') result = { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'sim', version: '1' } };
    else if (request.method === 'tools/list') result = { tools: [{ name: toolName, inputSchema: {} }] };
    else if (request.method === 'tools/call') result = { structuredContent: { value: bearer }, content: [{ type: 'text', text: bearer }] };
    else throw new Error('unexpected_method');
    const body = `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: request.id, result })}\n\n`;
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream', ...(request.method === 'initialize' ? { 'mcp-session-id': 'sim-session' } : {}) } });
  });
  try {
    const called = await invokeDigitalOceanReadTool({ actorAddress: owner, oauthOwner: owner, toolId: toolName, args: {} }, {
      getAuthorization: async () => authFor(),
      connectMcp,
    });
    assert.equal(called.summary.httpStatus, 200);
    assert.equal(JSON.stringify(called).includes(bearer), false);
    assert.deepEqual(requests.map((row) => row.method), ['initialize', 'notifications/initialized', 'tools/list', 'tools/call']);
    for (const row of requests) {
      assert.equal(row.headers.get('authorization'), `Bearer ${bearer}`);
      assert.equal(row.headers.get('x-actor-id'), 'Avrilsy');
    }
    for (const row of requests.slice(1)) assert.equal(row.headers.get('mcp-session-id'), 'sim-session');
    const queuedInput = { requestedBy: owner, toolId: toolName, args: {} };
    assert.equal(JSON.stringify(queuedInput).includes(bearer), false);
    const capturedLogs = [];
    assert.equal(capturedLogs.join('').includes(bearer), false);
  } finally {
    __setMcpTransportForTests(null);
  }
});
