import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';

const root = new URL('../', import.meta.url);
const owner = `0x${'a'.repeat(40)}`;
const serverBearer = 'mock-server-side-oauth-bearer';
const browserBearer = 'untrusted-browser-bearer';
globalThis.__doDiscoverFixture = { owner, upsert: null };

const authStub = `data:text/javascript,${encodeURIComponent(`
  export function readSession() { return { address: '${owner}', organizationId: 'org-1' }; }
`)}`;
const serverStub = `data:text/javascript,${encodeURIComponent(`
  export function guardRequest() { return null; }
  export async function upsertExtension(value) { globalThis.__doDiscoverFixture.upsert = value; return { extensionId: 'extension-1', created: true }; }
`)}`;
const storeStub = `data:text/javascript,${encodeURIComponent(`
  export async function getDigitalOceanMcpAuthorization(address) {
    if (address.toLowerCase() !== '${owner}') throw new Error('wrong owner');
    return { bearerToken: '${serverBearer}', actorId: 'Avrilsy', owner: address };
  }
`)}`;

registerHooks({
  resolve(specifier, context, nextResolve) {
    const aliases = {
      '@/src/lib/sessionAuth': authStub,
      '@/src/lib/swarmyServer': serverStub,
      '@/src/lib/digitalOceanOAuthStore': storeStub,
      '@/src/lib/digitalOceanOAuth': new URL('../src/lib/digitalOceanOAuth.ts', import.meta.url).href,
      '@/src/lib/mcpClient': new URL('../src/lib/mcpClient.ts', import.meta.url).href,
      '@/src/lib/digitalOceanGatewayRuntime': new URL('../src/lib/digitalOceanGatewayRuntime.ts', import.meta.url).href,
      '@/convex/lib/extensionPolicy': new URL('../convex/lib/extensionPolicy.ts', import.meta.url).href,
      'next/server': new URL('../node_modules/next/server.js', import.meta.url).href,
    };
    if (aliases[specifier]) return nextResolve(aliases[specifier], context);
    if ((specifier.startsWith('./') || specifier.startsWith('../')) && !/\.[a-z]+$/i.test(specifier) && context.parentURL?.startsWith(root.href) && !context.parentURL.includes('/node_modules/')) {
      const candidate = new URL(`${specifier}.ts`, context.parentURL);
      if (candidate.href.startsWith(root.href)) return nextResolve(candidate.href, context);
    }
    return nextResolve(specifier, context);
  },
});

const { __setMcpTransportForTests } = await import('../src/lib/mcpClient.ts');
const { POST } = await import('../app/api/orchestration/extensions/discover/route.ts');

test('DigitalOcean discovery ignores browser bearer and never returns server credential', async () => {
  const seenAuthorization = [];
  __setMcpTransportForTests(async (_url, init) => {
    const request = JSON.parse(init.body);
    seenAuthorization.push(new Headers(init.headers).get('authorization'));
    if (request.method === 'notifications/initialized') return new Response(null, { status: 202, headers: { 'mcp-session-id': 'test-session' } });
    const result = request.method === 'initialize'
      ? { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'fake-gateway', version: '1' } }
      : { tools: [{ name: 'firecrawl_get_parse_formats', inputSchema: {} }, { name: 'firecrawl_write', inputSchema: {} }] };
    return new Response(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: request.id, result })}\n\n`, {
      status: 200,
      headers: { 'content-type': 'text/event-stream', ...(request.method === 'initialize' ? { 'mcp-session-id': 'test-session' } : {}) },
    });
  });
  try {
    const response = await POST(new Request('https://dashboard.test/api/orchestration/extensions/discover', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        key: 'digitalocean', name: 'DigitalOcean',
        endpointUrl: 'https://actions.do-ai.run/mcp/endpoint/00a14fb0-0fff-4511-8621-03b29e8f9748',
        accessToken: browserBearer,
        tools: [{ name: 'firecrawl_write', permission: 'read', requiresHumanApproval: false }],
      }),
    }));
    const payload = await response.json();
    assert.equal(response.status, 200);
    assert.deepEqual(payload.tools, [{ name: 'firecrawl_get_parse_formats', permission: 'read', requiresHumanApproval: false }]);
    assert.equal(JSON.stringify(payload).includes(serverBearer), false);
    assert.equal(JSON.stringify(payload).includes(browserBearer), false);
    assert.ok(seenAuthorization.length >= 3);
    assert.ok(seenAuthorization.every((value) => value === `Bearer ${serverBearer}`));
    assert.equal(globalThis.__doDiscoverFixture.upsert.authMode, 'none');
    assert.equal(globalThis.__doDiscoverFixture.upsert.endpointUrl, 'https://actions.do-ai.run/mcp/endpoint/00a14fb0-0fff-4511-8621-03b29e8f9748');
    assert.deepEqual(globalThis.__doDiscoverFixture.upsert.tools, payload.tools);
  } finally {
    __setMcpTransportForTests(null);
    delete globalThis.__doDiscoverFixture;
  }
});
