/**
 * Contrato real contra los MCP servers oficiales de Google (sin auth).
 *
 * Google permite `tools/list` sin token por diseño; `tools/call` exige OAuth.
 * Este script valida que los seis endpoints `/mcp/v1self` respondan, que las
 * tools curadas existan y sean read-only, y que `tools/call` sin token dé 401.
 *
 * No hay secretos. Si no hay red, falla con un mensaje explícito (no finge).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { GOOGLE_MCP_SERVERS } from '../convex/lib/googleWorkspace.ts';
import { connectMcp } from '../src/lib/mcpClient.ts';

const TIMEOUT_MS = 25_000;

async function rpc(endpoint, method, params = {}, id = 1) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        'MCP-Protocol-Version': '2025-11-25',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
      signal: controller.signal,
      redirect: 'error',
    });
    const text = await response.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { response, json, text };
  } finally {
    clearTimeout(timer);
  }
}

for (const server of GOOGLE_MCP_SERVERS) {
  test(`Google MCP ${server.id}: initialize + tools/list sin auth`, async () => {
    const init = await rpc(server.endpointUrl, 'initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'avril-google-contract', version: '0.1.0' },
    });
    assert.equal(init.response.status, 200, `${server.id}: HTTP ${init.response.status}`);
    assert.ok(init.json?.result?.protocolVersion, `${server.id}: sin protocolVersion`);
    assert.equal(init.json.result.serverInfo?.name, 'StatelessServer');

    const listed = await rpc(server.endpointUrl, 'tools/list', {}, 2);
    assert.equal(listed.response.status, 200, `${server.id}: tools/list HTTP ${listed.response.status}`);
    const tools = listed.json?.result?.tools;
    assert.ok(Array.isArray(tools), `${server.id}: tools/list sin tools`);
    const byName = new Map(tools.map((tool) => [tool.name, tool]));
    for (const name of server.readOnlyTools) {
      const tool = byName.get(name);
      assert.ok(tool, `${server.id}: falta la tool curada ${name}`);
      assert.equal(tool.annotations?.readOnlyHint, true, `${server.id}/${name}: no es readOnlyHint`);
      assert.notEqual(tool.annotations?.destructiveHint, true, `${server.id}/${name}: destructive`);
    }
    assert.ok(server.readOnlyTools.length <= 6);
    assert.equal(server.readOnlyTools.some((name) => /^(send|create|update|delete|trash|modify|mark|copy|upload|reply|forward|clear|append|insert|complete|uncomplete|undelete|respond)/i.test(name)), false);
  });
}

test('Google MCP tools/call sin token responde 401 y anuncia resource_metadata', async () => {
  const called = await rpc(
    GOOGLE_MCP_SERVERS[0].endpointUrl,
    'tools/call',
    { name: GOOGLE_MCP_SERVERS[0].readOnlyTools[0], arguments: {} },
    3,
  );
  assert.equal(called.response.status, 401);
  assert.match(called.response.headers.get('www-authenticate') ?? '', /resource_metadata/i);
  assert.equal(called.json?.result?.isError, true);
});

test('el cliente MCP real de Avril (SSRF + Streamable HTTP) abre Gmail y lista tools', async () => {
  const connection = await connectMcp(GOOGLE_MCP_SERVERS[0].endpointUrl, 20_000);
  assert.equal(connection.ok, true, connection.ok ? '' : `${connection.kind}: ${connection.message}`);
  assert.equal(connection.data.protocolVersion, '2025-03-26');
  const listed = await connection.data.listTools();
  assert.equal(listed.ok, true, listed.ok ? '' : `${listed.kind}: ${listed.message}`);
  const names = new Set(listed.data.map((tool) => tool.name));
  for (const name of GOOGLE_MCP_SERVERS[0].readOnlyTools) assert.ok(names.has(name), `falta ${name}`);
  const search = listed.data.find((tool) => tool.name === 'search_threads');
  assert.equal(search.annotations?.readOnlyHint, true);
});

test('el cliente MCP clasifica tools/call sin token como auth (sin fingir resultado)', async () => {
  const connection = await connectMcp(GOOGLE_MCP_SERVERS[0].endpointUrl, 20_000);
  assert.equal(connection.ok, true);
  const listed = await connection.data.listTools();
  assert.equal(listed.ok, true);
  const called = await connection.data.callTool('list_labels', {}, listed.data);
  assert.equal(called.ok, false);
  assert.equal(called.kind, 'auth');
  assert.equal(called.httpStatus, 401);
});
