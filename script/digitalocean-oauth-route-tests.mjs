import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { registerHooks } from 'node:module';

const root = new URL('../', import.meta.url);
const sessionAuthStub = `data:text/javascript,${encodeURIComponent(`
  export function readSession() {
    const owner = globalThis.__doOauthRouteFixture.owner;
    return owner ? { address: owner } : null;
  }
` )}`;
const swarmyServerStub = `data:text/javascript,${encodeURIComponent(`
  export function guardRequest() { return globalThis.__doOauthRouteFixture.guardResponse ?? null; }
` )}`;
const storeStub = `data:text/javascript,${encodeURIComponent(`
  export async function registerDigitalOceanOAuthState(value) { globalThis.__doOauthRouteFixture.registered = value; }
  export async function consumeDigitalOceanOAuthState(owner, state) {
    globalThis.__doOauthRouteFixture.consumed = { owner, state };
    return globalThis.__doOauthRouteFixture.consumeResult ?? true;
  }
  export async function storeDigitalOceanTokenSet(value) { globalThis.__doOauthRouteFixture.stored = value; }
  export async function hasDigitalOceanOAuthConnection(owner) {
    globalThis.__doOauthRouteFixture.statusOwner = owner;
    if (globalThis.__doOauthRouteFixture.statusError) throw new Error('private backend failure');
    return globalThis.__doOauthRouteFixture.connected ?? false;
  }
  export async function disconnectDigitalOceanOAuth(owner) {
    globalThis.__doOauthRouteFixture.disconnectOwner = owner;
    return globalThis.__doOauthRouteFixture.disconnectResult ?? true;
  }
` )}`;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@/src/lib/sessionAuth') return nextResolve(sessionAuthStub, context);
    if (specifier === '@/src/lib/swarmyServer') return nextResolve(swarmyServerStub, context);
    if (specifier === '@/src/lib/digitalOceanOAuthStore') return nextResolve(storeStub, context);
    if (specifier === '@/src/lib/digitalOceanOAuth') {
      return nextResolve(new URL('../src/lib/digitalOceanOAuth.ts', import.meta.url).href, context);
    }
    if (specifier === 'next/server') {
      return nextResolve(new URL('../node_modules/next/server.js', import.meta.url).href, context);
    }
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      !/\.[a-z]+$/i.test(specifier) &&
      context.parentURL?.startsWith(root.href) &&
      !context.parentURL.includes('/node_modules/')
    ) {
      const candidate = new URL(`${specifier}.ts`, context.parentURL);
      if (candidate.href.startsWith(root.href)) return nextResolve(candidate.href, context);
    }
    return nextResolve(specifier, context);
  },
});

const { NextResponse } = await import('../node_modules/next/server.js');
const oauth = await import('../src/lib/digitalOceanOAuth.ts');
const { GET: start } = await import('../app/api/auth/digitalocean/start/route.ts');
const { GET: callback } = await import('../app/api/auth/digitalocean/callback/route.ts');
const { GET: status } = await import('../app/api/auth/digitalocean/status/route.ts');
const { DELETE: disconnect } = await import('../app/api/auth/digitalocean/disconnect/route.ts');

const owner = `0x${'a'.repeat(40)}`;
const fixture = { owner, guardResponse: null, consumeResult: true };
globalThis.__doOauthRouteFixture = fixture;

const envNames = [
  'DIGITALOCEAN_OAUTH_CLIENT_ID',
  'DIGITALOCEAN_OAUTH_REDIRECT_URI',
  'SWARMY_OAUTH_TOKEN_ENCRYPTION_KEY',
];
const previousEnv = new Map(envNames.map((name) => [name, process.env[name]]));
process.env.DIGITALOCEAN_OAUTH_CLIENT_ID = 'mock-public-client';
process.env.DIGITALOCEAN_OAUTH_REDIRECT_URI = 'https://dashboard.example/api/auth/digitalocean/callback';
process.env.SWARMY_OAUTH_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64url');

after(() => {
  for (const [name, value] of previousEnv) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  delete globalThis.__doOauthRouteFixture;
});

function assertSensitiveHeaders(response) {
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
}

function startRequest(headers = {}) {
  return new Request('https://dashboard.example/api/auth/digitalocean/start', {
    headers: { 'sec-fetch-site': 'same-origin', origin: 'https://dashboard.example', ...headers },
  });
}

function callbackRequest({ state, cookie, code = 'mock-authorization-code' } = {}) {
  const query = new URLSearchParams();
  if (code !== undefined) query.set('code', code);
  if (state !== undefined) query.set('state', state);
  return new Request(`https://dashboard.example/api/auth/digitalocean/callback?${query}`, {
    headers: cookie ? { cookie: `${oauth.DIGITALOCEAN_STATE_COOKIE}=${encodeURIComponent(cookie)}` } : {},
  });
}

function makeCallbackCookie(state = oauth.createPkceTransaction(owner)) {
  return {
    transaction: state,
    cookie: JSON.stringify(oauth.encryptPkceTransaction(state, oauth.getDigitalOceanEncryptionKey())),
  };
}

test('start applies no-store and no-referrer to early guard, session, origin, config, and success responses', async () => {
  fixture.owner = owner;
  fixture.guardResponse = NextResponse.json({ error: 'limited' }, { status: 429 });
  let response = await start(startRequest());
  assert.equal(response.status, 429);
  assertSensitiveHeaders(response);

  fixture.guardResponse = null;
  fixture.owner = null;
  response = await start(startRequest());
  assert.equal(response.status, 403);
  assertSensitiveHeaders(response);

  fixture.owner = owner;
  response = await start(startRequest({ 'sec-fetch-site': 'cross-site', origin: 'https://attacker.example' }));
  assert.equal(response.status, 403);
  assertSensitiveHeaders(response);

  const clientId = process.env.DIGITALOCEAN_OAUTH_CLIENT_ID;
  delete process.env.DIGITALOCEAN_OAUTH_CLIENT_ID;
  response = await start(startRequest());
  process.env.DIGITALOCEAN_OAUTH_CLIENT_ID = clientId;
  assert.equal(response.status, 503);
  assertSensitiveHeaders(response);

  response = await start(startRequest());
  assert.equal(response.status, 307);
  assertSensitiveHeaders(response);
  assert.match(response.headers.get('location'), /cloud\.digitalocean\.com/);
});

test('callback applies no-store and no-referrer to early guard, session, and invalid-state responses', async () => {
  fixture.owner = owner;
  fixture.guardResponse = NextResponse.json({ error: 'limited' }, { status: 429 });
  let response = await callback(callbackRequest());
  assert.equal(response.status, 429);
  assertSensitiveHeaders(response);
  assert.match(response.headers.get('set-cookie') ?? '', /Max-Age=0/);

  fixture.guardResponse = null;
  fixture.owner = null;
  response = await callback(callbackRequest());
  assert.equal(response.status, 403);
  assertSensitiveHeaders(response);

  fixture.owner = owner;
  response = await callback(callbackRequest());
  assert.equal(response.status, 400);
  assertSensitiveHeaders(response);

  const { transaction, cookie } = makeCallbackCookie();
  response = await callback(callbackRequest({ state: `${transaction.state.slice(0, -1)}x`, cookie }));
  assert.equal(response.status, 400);
  assertSensitiveHeaders(response);
});

test('callback rejects a valid state bound to a different signed-in owner before consuming it', async () => {
  const { transaction, cookie } = makeCallbackCookie();
  fixture.owner = `0x${'b'.repeat(40)}`;
  fixture.consumed = undefined;
  const response = await callback(callbackRequest({ state: transaction.state, cookie }));
  assert.equal(response.status, 400);
  assertSensitiveHeaders(response);
  assert.equal(fixture.consumed, undefined);
  fixture.owner = owner;
});
test('callback success stores tokens server-side and does not echo code or tokens in HTTP output', async () => {
  fixture.owner = owner;
  fixture.guardResponse = null;
  fixture.consumed = undefined;
  fixture.stored = undefined;
  const { transaction, cookie } = makeCallbackCookie();
  const originalFetch = globalThis.fetch;
  const tokenValues = ['mock-access-token-never-return', 'mock-refresh-token-never-return', 'mock-authorization-code-never-return'];
  globalThis.fetch = async () => Response.json({
    access_token: tokenValues[0],
    refresh_token: tokenValues[1],
    token_type: 'Bearer',
    expires_in: 3600,
    scope: 'read',
  });
  try {
    const response = await callback(callbackRequest({ state: transaction.state, cookie, code: tokenValues[2] }));
    assert.equal(response.status, 303);
    assertSensitiveHeaders(response);
    assert.deepEqual(fixture.consumed, { owner, state: transaction.state });
    assert.equal(fixture.stored.accessToken, tokenValues[0]);
    const output = `${await response.text()} ${[...response.headers].map(([name, value]) => `${name}:${value}`).join('\n')}`;
    for (const secret of tokenValues) assert.equal(output.includes(secret), false);
    assert.match(response.headers.get('location'), /digitalocean=connected/);
    assert.equal(new URL(response.headers.get('location')).searchParams.has('code'), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('callback provider errors stay generic and do not expose authorization code or token material', async () => {
  fixture.owner = owner;
  fixture.guardResponse = null;
  const { transaction, cookie } = makeCallbackCookie();
  const originalFetch = globalThis.fetch;
  const originalConsole = Object.fromEntries(['log', 'info', 'warn', 'error'].map((name) => [name, console[name]]));
  const capturedLogs = [];
  for (const name of Object.keys(originalConsole)) console[name] = (...values) => capturedLogs.push(values.join(' '));
  const secretValues = ['mock-code-in-error', 'mock-access-token-in-error', 'mock-refresh-token-in-error'];
  globalThis.fetch = async () => Response.json({
    error: 'invalid_grant',
    authorization_code: secretValues[0],
    access_token: secretValues[1],
    refresh_token: secretValues[2],
  }, { status: 400 });
  try {
    const response = await callback(callbackRequest({ state: transaction.state, cookie, code: secretValues[0] }));
    assert.equal(response.status, 303);
    assertSensitiveHeaders(response);
    const output = `${await response.text()} ${[...response.headers].map(([name, value]) => `${name}:${value}`).join('\n')}`;
    for (const secret of secretValues) assert.equal(output.includes(secret), false);
    assert.match(response.headers.get('location'), /digitalocean=error/);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [name, method] of Object.entries(originalConsole)) console[name] = method;
  }
  for (const secret of secretValues) assert.equal(capturedLogs.join('\n').includes(secret), false);
});

test('status rejects unauthenticated and unauthorized sessions and applies sensitive headers', async () => {
  let response;
  fixture.statusOwner = undefined;
  fixture.guardResponse = NextResponse.json({ ok: false, error: { code: 'UNAUTHORIZED' } }, { status: 401 });
  response = await status(new Request('https://dashboard.example/api/auth/digitalocean/status'));
  assert.equal(response.status, 401);
  assertSensitiveHeaders(response);
  assert.equal(fixture.statusOwner, undefined);

  fixture.guardResponse = NextResponse.json({ ok: false, error: { code: 'OPERATOR_REQUIRED' } }, { status: 403 });
  response = await status(new Request('https://dashboard.example/api/auth/digitalocean/status'));
  assert.equal(response.status, 403);
  assertSensitiveHeaders(response);
  assert.equal(fixture.statusOwner, undefined);

  fixture.guardResponse = NextResponse.json({ error: 'limited' }, { status: 429 });
  response = await status(new Request('https://dashboard.example/api/auth/digitalocean/status'));
  assert.equal(response.status, 429);
  assertSensitiveHeaders(response);
  fixture.guardResponse = null;
  fixture.owner = null;
  response = await status(new Request('https://dashboard.example/api/auth/digitalocean/status'));
  assert.equal(response.status, 403);
  assertSensitiveHeaders(response);
  fixture.owner = owner;
});

test('status denies users without operator permission before reading OAuth state', async () => {
  fixture.guardResponse = NextResponse.json({ ok: false, error: { code: 'OPERATOR_REQUIRED' } }, { status: 403 });
  fixture.statusOwner = undefined;
  const response = await status(new Request('https://dashboard.example/api/auth/digitalocean/status'));
  assert.equal(response.status, 403);
  assertSensitiveHeaders(response);
  assert.equal(fixture.statusOwner, undefined);
  fixture.guardResponse = null;
});
test('status reports only persisted connection state for the current operator', async () => {
  fixture.owner = owner;
  fixture.connected = true;
  fixture.statusError = false;
  let response = await status(new Request('https://dashboard.example/api/auth/digitalocean/status'));
  assert.equal(response.status, 200);
  assertSensitiveHeaders(response);
  assert.deepEqual(await response.json(), { ok: true, connected: true });
  assert.equal(fixture.statusOwner, owner);

  fixture.connected = false;
  response = await status(new Request('https://dashboard.example/api/auth/digitalocean/status'));
  assert.equal(response.status, 200);
  assertSensitiveHeaders(response);
  assert.deepEqual(await response.json(), { ok: true, connected: false });
});

test('status backend errors are generic and expose no credential material', async () => {
  fixture.owner = owner;
  fixture.statusError = true;
  const response = await status(new Request('https://dashboard.example/api/auth/digitalocean/status'));
  assert.equal(response.status, 503);
  assertSensitiveHeaders(response);
  const body = await response.text();
  assert.equal(body.includes('private backend failure'), false);
  assert.deepEqual(JSON.parse(body), {
    ok: false,
    error: { code: 'OAUTH_STATUS_UNAVAILABLE', message: 'The DigitalOcean connection status is temporarily unavailable.' },
  });
});

test('disconnect is same-origin, owner-scoped, no-store, and does not claim remote revocation', async () => {
  fixture.owner = owner;
  fixture.guardResponse = null;
  fixture.disconnectOwner = undefined;
  let response = await disconnect(new Request('https://dashboard.example/api/auth/digitalocean/disconnect', { method: 'DELETE', headers: { origin: 'https://dashboard.example', 'sec-fetch-site': 'same-origin' } }));
  assert.equal(response.status, 200);
  assertSensitiveHeaders(response);
  assert.equal(fixture.disconnectOwner, owner);
  assert.deepEqual(await response.json(), { ok: true, connected: false, removed: true, remoteGrantRevoked: false });

  response = await disconnect(new Request('https://dashboard.example/api/auth/digitalocean/disconnect', { method: 'DELETE', headers: { origin: 'https://attacker.example', 'sec-fetch-site': 'cross-site' } }));
  assert.equal(response.status, 403);
  assertSensitiveHeaders(response);
  fixture.owner = null;
  response = await disconnect(new Request('https://dashboard.example/api/auth/digitalocean/disconnect', { method: 'DELETE', headers: { origin: 'https://dashboard.example' } }));
  assert.equal(response.status, 403);
  assertSensitiveHeaders(response);
  fixture.owner = owner;
});
