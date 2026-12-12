import assert from 'node:assert/strict';
import test from 'node:test';
import crypto from 'node:crypto';
import { registerHooks } from 'node:module';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@/src/lib/apiSecurity') {
      return nextResolve(new URL(
        'data:text/javascript,export%20function%20getClientIp(){}%3Bexport%20function%20hitRateLimit(){}%3Bexport%20function%20swarmyOperatorStatus(){}',
      ).href, context);
    }
    if (specifier === 'next/server') {
      return nextResolve(new URL('../node_modules/next/server.js', import.meta.url).href, context);
    }
    if (specifier === 'server-only') {
      return nextResolve(
        new URL('../node_modules/next/dist/compiled/server-only/empty.js', import.meta.url).href,
        context,
      );
    }
    if (specifier === './_generated/server' && context.parentURL?.endsWith('/convex/digitalOceanOAuth.ts')) {
      return nextResolve(new URL('../convex/_generated/server.js', import.meta.url).href, context);
    }
    if ((specifier.startsWith('./') || specifier.startsWith('../')) && !/\.[a-z]+$/i.test(specifier) && context.parentURL) {
      const candidate = new URL(`${specifier}.ts`, context.parentURL);
      if (fs.existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
    }
    return nextResolve(specifier, context);
  },
});

const oauth = await import('../src/lib/digitalOceanOAuth.ts');
const refreshLease = await import('../convex/lib/digitalOceanOAuthLease.ts');
const convexOAuth = await import('../convex/digitalOceanOAuth.ts');
const key = Buffer.alloc(32, 7);
const owner = `0x${'a'.repeat(40)}`;

test('creates an S256 PKCE transaction and validates its state, owner, and expiry', () => {
  const tx = oauth.createPkceTransaction(owner, 1000);
  assert.equal(tx.codeChallenge, crypto.createHash('sha256').update(tx.codeVerifier).digest('base64url'));
  assert.equal(oauth.validatePkceTransaction(tx, tx.state, owner, 2000), true);
  assert.equal(oauth.validatePkceTransaction(tx, 'wrong-state', owner, 2000), false);
  assert.equal(oauth.validatePkceTransaction(tx, tx.state, `0x${'b'.repeat(40)}`, 2000), false);
  assert.equal(oauth.validatePkceTransaction(tx, tx.state, owner, tx.expiresAt), false);
  assert.equal(oauth.validatePkceTransaction({ ...tx, codeVerifier: undefined }, tx.state, owner, 2000), false);
});

test('AES-256-GCM encrypts and decrypts OAuth token data with endpoint and owner binding', () => {
  const tokens = {
    accessToken: 'test-access-token',
    refreshToken: 'test-refresh-token',
    expiresAt: 123456,
    endpoint: oauth.DIGITALOCEAN_MCP_ENDPOINT,
    owner,
    scope: 'read',
  };
  const encrypted = oauth.encryptDigitalOceanTokenSet(tokens, key);
  const secondEncryption = oauth.encryptDigitalOceanTokenSet(tokens, key);
  assert.notEqual(encrypted.iv, secondEncryption.iv, 'AES-GCM nonce must be freshly generated');
  assert.equal(JSON.stringify(encrypted).includes(tokens.accessToken), false);
  assert.equal(JSON.stringify(encrypted).includes(tokens.refreshToken), false);
  assert.deepEqual(oauth.decryptDigitalOceanTokenSet(encrypted, key, owner, tokens.endpoint), tokens);
  assert.throws(() => oauth.decryptDigitalOceanTokenSet(encrypted, key, `0x${'b'.repeat(40)}`, tokens.endpoint));
  assert.throws(() => oauth.decryptDigitalOceanTokenSet(encrypted, key, owner, 'https://other.example/mcp'));
  assert.throws(() => oauth.decryptDigitalOceanTokenSet({ ...encrypted, ciphertext: `${encrypted.ciphertext}x` }, key, owner, tokens.endpoint));
});

test('PKCE state envelope is authenticated and does not contain state or verifier in plaintext', () => {
  const tx = oauth.createPkceTransaction(owner, 1000);
  const encrypted = oauth.encryptPkceTransaction(tx, key);
  assert.equal(JSON.stringify(encrypted).includes(tx.state), false);
  assert.equal(JSON.stringify(encrypted).includes(tx.codeVerifier), false);
  assert.deepEqual(oauth.decryptPkceTransaction(encrypted, key), tx);
  assert.throws(() => oauth.decryptPkceTransaction({ ...encrypted, tag: 'invalid' }, key));
});

test('OAuth config requires an HTTPS redirect and does not require a client secret', () => {
  const config = oauth.getDigitalOceanOAuthConfig({
    DIGITALOCEAN_OAUTH_CLIENT_ID: 'public-client-id',
    DIGITALOCEAN_OAUTH_REDIRECT_URI: 'https://dashboard.example/api/auth/digitalocean/callback',
  });
  assert.deepEqual(config, {
    clientId: 'public-client-id',
    redirectUri: 'https://dashboard.example/api/auth/digitalocean/callback',
  });
  assert.throws(() => oauth.getDigitalOceanOAuthConfig({
    DIGITALOCEAN_OAUTH_CLIENT_ID: 'public-client-id',
    DIGITALOCEAN_OAUTH_REDIRECT_URI: 'http://localhost/callback',
  }));
  assert.throws(() => oauth.getDigitalOceanOAuthConfig({
    DIGITALOCEAN_OAUTH_CLIENT_ID: 'public-client-id',
    DIGITALOCEAN_OAUTH_REDIRECT_URI: 'https://attacker.example/collect',
  }));
});

test('authorization URL requests read scope, resource, and PKCE S256 without a client secret', () => {
  const config = { clientId: 'public-client-id', redirectUri: 'https://dashboard.example/callback' };
  const tx = oauth.createPkceTransaction(owner, 1000);
  const url = new URL(oauth.buildDigitalOceanAuthorizationUrl(config, tx));
  assert.equal(url.origin + url.pathname, oauth.DIGITALOCEAN_AUTHORIZATION_ENDPOINT);
  assert.equal(url.searchParams.get('client_id'), config.clientId);
  assert.equal(url.searchParams.get('redirect_uri'), config.redirectUri);
  assert.equal(url.searchParams.get('scope'), 'read');
  assert.equal(url.searchParams.get('resource'), oauth.DIGITALOCEAN_RESOURCE);
  assert.equal(url.searchParams.get('state'), tx.state);
  assert.equal(url.searchParams.get('code_challenge'), tx.codeChallenge);
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.has('client_secret'), false);
});

test('authorization code exchange posts PKCE fields but no client secret and contains no token in errors', async () => {
  const tx = oauth.createPkceTransaction(owner, 1000);
  let request;
  const tokens = await oauth.exchangeDigitalOceanAuthorizationCode({
    code: 'mock-authorization-code',
    transaction: tx,
    config: { clientId: 'public-client-id', redirectUri: 'https://dashboard.example/callback' },
    now: 2000,
    fetcher: async (url, init) => {
      request = { url, init, body: new URLSearchParams(init.body) };
      return Response.json({ access_token: 'mock-access-token', refresh_token: 'mock-refresh-token', token_type: 'Bearer', expires_in: 3600, scope: 'read' });
    },
  });
  assert.equal(request.url, oauth.DIGITALOCEAN_TOKEN_ENDPOINT);
  assert.equal(request.init.method, 'POST');
  assert.equal(request.body.get('grant_type'), 'authorization_code');
  assert.equal(request.body.get('code_verifier'), tx.codeVerifier);
  assert.equal(request.body.get('client_id'), 'public-client-id');
  assert.equal(request.body.get('resource'), oauth.DIGITALOCEAN_RESOURCE);
  assert.equal(request.body.has('client_secret'), false);
  assert.equal(tokens.owner, owner);
  assert.equal(tokens.expiresAt, 3_602_000);

  await assert.rejects(
    oauth.exchangeDigitalOceanAuthorizationCode({
      code: 'mock-code', transaction: tx,
      config: { clientId: 'id', redirectUri: 'https://dashboard.example/callback' },
      fetcher: async () => Response.json({ error: 'invalid_grant', access_token: 'must-not-leak' }, { status: 400 }),
    }),
    (error) => error.message === 'DigitalOcean token exchange failed.' && !error.message.includes('must-not-leak'),
  );
});

test('stores only encrypted token material through the server-only Convex action and scopes it to the owner', async () => {
  const { ConvexHttpClient } = await import('convex/browser');
  const { getFunctionName } = await import('convex/server');
  const store = await import('../src/lib/digitalOceanOAuthStore.ts');
  const originalAction = ConvexHttpClient.prototype.action;
  const envValues = {
    SWARMY_CONVEX_URL: 'https://example.convex.cloud',
    SWARMY_CONVEX_SERVER_SECRET: 'test-server-secret',
    SWARMY_TENANT_ID: 'test-tenant',
    SWARMY_WORKSPACE_ID: 'test-workspace',
    SWARMY_OAUTH_TOKEN_ENCRYPTION_KEY: key.toString('base64url'),
  };
  const previousEnv = new Map(Object.keys(envValues).map((name) => [name, process.env[name]]));
  Object.assign(process.env, envValues);
  let persisted;
  ConvexHttpClient.prototype.action = async (reference, args) => {
    assert.equal(getFunctionName(reference), 'digitalOceanOAuth:storeCiphertext');
    persisted = args;
    return null;
  };
  const tokenSet = {
    accessToken: 'only-in-memory-access-token',
    refreshToken: 'only-in-memory-refresh-token',
    expiresAt: Date.now() + 60_000,
    endpoint: oauth.DIGITALOCEAN_MCP_ENDPOINT,
    owner: owner.toUpperCase().replace('0X', '0x'),
    scope: 'read',
  };
  try {
    await store.storeDigitalOceanTokenSet(tokenSet);
    assert.equal(persisted.owner, owner);
    assert.equal(persisted.endpoint, oauth.DIGITALOCEAN_MCP_ENDPOINT);
    assert.equal(JSON.stringify(persisted).includes(tokenSet.accessToken), false);
    assert.equal(JSON.stringify(persisted).includes(tokenSet.refreshToken), false);
    const decrypted = oauth.decryptDigitalOceanTokenSet({
      version: 1,
      iv: persisted.encrypted.iv,
      tag: persisted.encrypted.tag,
      ciphertext: persisted.encrypted.ciphertext,
    }, key, owner, oauth.DIGITALOCEAN_MCP_ENDPOINT);
    assert.equal(decrypted.accessToken, tokenSet.accessToken);
    assert.equal(decrypted.refreshToken, tokenSet.refreshToken);
  } finally {
    ConvexHttpClient.prototype.action = originalAction;
    for (const [name, value] of previousEnv) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});
test('refreshes an expiring token with read scope, rotates refresh token, and never sends a client secret', async () => {
  let request;
  const current = {
    accessToken: 'old-access-token',
    refreshToken: 'old-refresh-token',
    expiresAt: 1000,
    endpoint: oauth.DIGITALOCEAN_MCP_ENDPOINT,
    owner,
    scope: 'read',
  };
  const refreshed = await oauth.refreshDigitalOceanTokenSet({
    current,
    clientId: 'public-client-id',
    now: 2000,
    fetcher: async (url, init) => {
      request = { url, init, body: new URLSearchParams(init.body) };
      return Response.json({
        access_token: 'new-access-token',
        refresh_token: 'new-refresh-token',
        token_type: 'Bearer',
        expires_in: 3600,
        scope: 'read',
      });
    },
  });
  assert.equal(request.url, oauth.DIGITALOCEAN_TOKEN_ENDPOINT);
  assert.equal(request.body.get('grant_type'), 'refresh_token');
  assert.equal(request.body.get('refresh_token'), current.refreshToken);
  assert.equal(request.body.get('client_id'), 'public-client-id');
  assert.equal(request.body.has('client_secret'), false);
  assert.equal(refreshed.accessToken, 'new-access-token');
  assert.equal(refreshed.refreshToken, 'new-refresh-token');
  assert.equal(refreshed.expiresAt, 3_602_000);

  await assert.rejects(oauth.refreshDigitalOceanTokenSet({
    current,
    clientId: 'public-client-id',
    fetcher: async () => Response.json({ access_token: 'bad-scope', expires_in: 20, scope: 'write' }),
  }), /token response is invalid/);
});

test('accepts a refresh commit only with the current, unexpired lease id and expiry', () => {
  const now = Date.now();
  const current = { refreshLockId: 'lease-current', refreshLockExpiresAt: now + 60_000 };
  assert.equal(refreshLease.isCurrentDigitalOceanRefreshLease(current, 'lease-current', now + 60_000, now), true);
  assert.equal(refreshLease.isCurrentDigitalOceanRefreshLease(current, 'lease-current', now, now), false);
  assert.equal(refreshLease.isCurrentDigitalOceanRefreshLease({ ...current, refreshLockId: 'lease-newer' }, 'lease-current', now + 60_000, now), false);
  assert.equal(refreshLease.isCurrentDigitalOceanRefreshLease({ ...current, refreshLockExpiresAt: now + 30_000 }, 'lease-current', now + 60_000, now), false);
});

function makeRefreshMutationFixture(record) {
  const state = { record: { ...record }, patches: [] };
  const ctx = {
    db: {
      query() {
        return {
          withIndex(_name, indexFn) {
            indexFn({ eq() { return this; } });
            return this;
          },
          async first() { return state.record ? { ...state.record } : null; },
        };
      },
      async patch(id, patch) {
        assert.equal(id, 'token-row');
        state.patches.push(patch);
        const next = { ...state.record };
        for (const [field, value] of Object.entries(patch)) {
          if (value === undefined) delete next[field];
          else next[field] = value;
        }
        state.record = next;
      },
    },
  };
  return { state, ctx };
}

function refreshCommitArgs(lockId, lockExpiresAt) {
  return {
    owner,
    endpoint: oauth.DIGITALOCEAN_MCP_ENDPOINT,
    scope: 'read',
    expiresAt: Date.now() + 3_600_000,
    encrypted: { encryptedVersion: 1, iv: 'AAAAAAAAAAAAAAAA', tag: 'AAAAAAAAAAAAAAAAAAAAAA', ciphertext: 'dGVzdA' },
    lockId,
    lockExpiresAt,
  };
}

test('commitRefreshInternal commits ciphertext and expiry atomically while its exact lease is current', async () => {
  const now = Date.now();
  const lockId = '11111111-1111-4111-8111-111111111111';
  const lockExpiresAt = now + 60_000;
  const { state, ctx } = makeRefreshMutationFixture({
    _id: 'token-row', owner, endpoint: oauth.DIGITALOCEAN_MCP_ENDPOINT, scope: 'read',
    expiresAt: now + 1_000, encryptedVersion: 1, iv: 'AAAAAAAAAAAAAAAA', tag: 'AAAAAAAAAAAAAAAAAAAAAA',
    ciphertext: 'b2xk', createdAt: 'now', updatedAt: 'now', refreshLockId: lockId, refreshLockExpiresAt: lockExpiresAt,
  });
  const args = refreshCommitArgs(lockId, lockExpiresAt);
  assert.equal(await convexOAuth.commitRefreshInternal._handler(ctx, args), true);
  assert.equal(state.patches.length, 1);
  assert.equal(state.record.ciphertext, 'dGVzdA');
  assert.equal(state.record.expiresAt, args.expiresAt);
  assert.equal(state.record.refreshLockId, undefined);
});

test('commitRefreshInternal rejects an expired lease even when its id remains stored', async () => {
  const expiredAt = Date.now() - 1;
  const lockId = '22222222-2222-4222-8222-222222222222';
  const { state, ctx } = makeRefreshMutationFixture({
    _id: 'token-row', owner, endpoint: oauth.DIGITALOCEAN_MCP_ENDPOINT, scope: 'read',
    expiresAt: Date.now() + 1_000, encryptedVersion: 1, iv: 'AAAAAAAAAAAAAAAA', tag: 'AAAAAAAAAAAAAAAAAAAAAA',
    ciphertext: 'b2xk', createdAt: 'now', updatedAt: 'now', refreshLockId: lockId, refreshLockExpiresAt: expiredAt,
  });
  assert.equal(await convexOAuth.commitRefreshInternal._handler(ctx, refreshCommitArgs(lockId, expiredAt)), false);
  assert.equal(state.patches.length, 0);
  assert.equal(state.record.ciphertext, 'b2xk');
});

test('commitRefreshInternal rejects a prior instance after a newer lease was acquired', async () => {
  const now = Date.now();
  const oldId = '33333333-3333-4333-8333-333333333333';
  const newId = '44444444-4444-4444-8444-444444444444';
  const { state, ctx } = makeRefreshMutationFixture({
    _id: 'token-row', owner, endpoint: oauth.DIGITALOCEAN_MCP_ENDPOINT, scope: 'read',
    expiresAt: now + 1_000, encryptedVersion: 1, iv: 'AAAAAAAAAAAAAAAA', tag: 'AAAAAAAAAAAAAAAAAAAAAA',
    ciphertext: 'b2xk', createdAt: 'now', updatedAt: 'now', refreshLockId: newId, refreshLockExpiresAt: now + 60_000,
  });
  assert.equal(await convexOAuth.commitRefreshInternal._handler(ctx, refreshCommitArgs(oldId, now + 60_000)), false);
  assert.equal(state.patches.length, 0);
  assert.equal(state.record.refreshLockId, newId);
});

test('coordinates concurrent refreshes through a single Convex lease and commits the rotated token set', async () => {
  const { ConvexHttpClient } = await import('convex/browser');
  const { getFunctionName } = await import('convex/server');
  const store = await import('../src/lib/digitalOceanOAuthStore.ts');
  const originalAction = ConvexHttpClient.prototype.action;
  const previousEnv = new Map();
  const envValues = {
    SWARMY_CONVEX_URL: 'https://example.convex.cloud',
    SWARMY_CONVEX_SERVER_SECRET: 'test-server-secret',
    SWARMY_TENANT_ID: 'test-tenant',
    SWARMY_WORKSPACE_ID: 'test-workspace',
    DIGITALOCEAN_OAUTH_CLIENT_ID: 'public-client-id',
    DIGITALOCEAN_OAUTH_REDIRECT_URI: 'https://dashboard.example/api/auth/digitalocean/callback',
    SWARMY_OAUTH_TOKEN_ENCRYPTION_KEY: key.toString('base64url'),
  };
  for (const [name, value] of Object.entries(envValues)) {
    previousEnv.set(name, process.env[name]);
    process.env[name] = value;
  }

  let row;
  const currentTime = Date.now();
  const currentTokens = {
    accessToken: 'expired-access-token',
    refreshToken: 'single-use-refresh-token',
    expiresAt: currentTime + 1000,
    endpoint: oauth.DIGITALOCEAN_MCP_ENDPOINT,
    owner,
    scope: 'read',
  };
  const initialEnvelope = oauth.encryptDigitalOceanTokenSet(currentTokens, key);
  row = {
    owner,
    endpoint: currentTokens.endpoint,
    scope: 'read',
    expiresAt: currentTokens.expiresAt,
    encryptedVersion: 1,
    iv: initialEnvelope.iv,
    tag: initialEnvelope.tag,
    ciphertext: initialEnvelope.ciphertext,
  };

  let releaseFetch;
  let markFetchStarted;
  const fetchStarted = new Promise((resolve) => { markFetchStarted = resolve; });
  const fetchGate = new Promise((resolve) => { releaseFetch = resolve; });
  let refreshRequests = 0;
  ConvexHttpClient.prototype.action = async (reference, args) => {
    const functionName = getFunctionName(reference);
    if (functionName === 'digitalOceanOAuth:readCiphertext') return row ? { ...row } : null;
    if (functionName === 'digitalOceanOAuth:claimRefresh') {
      if (row.expiresAt !== args.expectedExpiresAt) return null;
      if (row.refreshLockExpiresAt > Date.now()) return null;
      row = { ...row, refreshLockId: args.lockId, refreshLockExpiresAt: Date.now() + 60_000 };
      return { ...row };
    }
    if (functionName === 'digitalOceanOAuth:releaseRefresh') {
      if (row.refreshLockId === args.lockId) {
        row = { ...row, refreshLockId: undefined, refreshLockExpiresAt: undefined };
      }
      return null;
    }
    if (functionName === 'digitalOceanOAuth:commitRefresh') {
      if (
        row.refreshLockId !== args.lockId ||
        row.refreshLockExpiresAt !== args.lockExpiresAt ||
        args.lockExpiresAt <= Date.now()
      ) return false;
      row = {
        ...row,
        expiresAt: args.expiresAt,
        encryptedVersion: args.encrypted.encryptedVersion,
        iv: args.encrypted.iv,
        tag: args.encrypted.tag,
        ciphertext: args.encrypted.ciphertext,
        refreshLockId: undefined,
        refreshLockExpiresAt: undefined,
      };
      return true;
    }
    if (functionName === 'digitalOceanOAuth:storeCiphertext') {
      row = { ...row, ...args.encrypted, expiresAt: args.expiresAt };
      return null;
    }
    return row ? { ...row } : null;
  };

  try {
    const fetcher = async () => {
      refreshRequests += 1;
      markFetchStarted();
      await fetchGate;
      return Response.json({
        access_token: 'rotated-access-token',
        refresh_token: 'rotated-refresh-token',
        token_type: 'Bearer',
        expires_in: 3600,
        scope: 'read',
      });
    };
    const first = store.getDigitalOceanMcpAuthorization(owner, { fetcher });
    await fetchStarted;
    await assert.rejects(
      store.getDigitalOceanMcpAuthorization(owner, { fetcher }),
      /refresh is already in progress/,
    );
    releaseFetch();
    const authorization = await first;
    assert.equal(refreshRequests, 1);
    assert.equal(authorization.bearerToken, 'rotated-access-token');
    const persisted = oauth.decryptDigitalOceanTokenSet(
      { version: row.encryptedVersion, iv: row.iv, tag: row.tag, ciphertext: row.ciphertext },
      key,
      owner,
      oauth.DIGITALOCEAN_MCP_ENDPOINT,
    );
    assert.equal(persisted.refreshToken, 'rotated-refresh-token');
    assert.equal(row.refreshLockId, undefined);
  } finally {
    ConvexHttpClient.prototype.action = originalAction;
    for (const [name, oldValue] of previousEnv) {
      if (oldValue === undefined) delete process.env[name];
      else process.env[name] = oldValue;
    }
  }
});

test('two concurrent callbacks cannot consume the same OAuth state, and consumed state cannot be reused', async () => {
  const { ConvexHttpClient } = await import('convex/browser');
  const { getFunctionName } = await import('convex/server');
  const store = await import('../src/lib/digitalOceanOAuthStore.ts');
  const originalAction = ConvexHttpClient.prototype.action;
  const previousEnv = new Map();
  const envValues = {
    SWARMY_CONVEX_URL: 'https://example.convex.cloud',
    SWARMY_CONVEX_SERVER_SECRET: 'test-server-secret',
    SWARMY_TENANT_ID: 'test-tenant',
    SWARMY_WORKSPACE_ID: 'test-workspace',
    DIGITALOCEAN_OAUTH_CLIENT_ID: 'public-client-id',
    DIGITALOCEAN_OAUTH_REDIRECT_URI: 'https://dashboard.example/api/auth/digitalocean/callback',
    SWARMY_OAUTH_TOKEN_ENCRYPTION_KEY: key.toString('base64url'),
  };
  for (const [name, value] of Object.entries(envValues)) {
    previousEnv.set(name, process.env[name]);
    process.env[name] = value;
  }

  const states = new Map();
  ConvexHttpClient.prototype.action = async (reference, args) => {
    const functionName = getFunctionName(reference);
    if (functionName === 'digitalOceanOAuth:registerOAuthState') {
      if (states.has(args.stateHash)) throw new Error('duplicate state');
      states.set(args.stateHash, { owner: args.owner, expiresAt: args.expiresAt });
      return null;
    }
    if (functionName === 'digitalOceanOAuth:consumeOAuthState') {
      const record = states.get(args.stateHash);
      if (!record || record.owner !== args.owner) return false;
      states.delete(args.stateHash);
      return record.expiresAt > Date.now();
    }
    throw new Error('Unexpected OAuth state action.');
  };

  try {
    const transaction = oauth.createPkceTransaction(owner);
    await store.registerDigitalOceanOAuthState(transaction);
    const wrongOwner = `0x${'b'.repeat(40)}`;
    assert.equal(await oauth.validateAndConsumePkceTransaction(
      transaction, transaction.state, wrongOwner, store.consumeDigitalOceanOAuthState,
    ), false);

    const callbacks = await Promise.all([
      oauth.validateAndConsumePkceTransaction(transaction, transaction.state, owner, store.consumeDigitalOceanOAuthState),
      oauth.validateAndConsumePkceTransaction(transaction, transaction.state, owner, store.consumeDigitalOceanOAuthState),
    ]);
    assert.equal(callbacks.filter(Boolean).length, 1);
    assert.equal(callbacks.filter((value) => !value).length, 1);
    assert.equal(await oauth.validateAndConsumePkceTransaction(
      transaction, transaction.state, owner, store.consumeDigitalOceanOAuthState,
    ), false);
  } finally {
    ConvexHttpClient.prototype.action = originalAction;
    for (const [name, oldValue] of previousEnv) {
      if (oldValue === undefined) delete process.env[name];
      else process.env[name] = oldValue;
    }
  }
});
test('disconnect deletes only the encrypted row for the verified owner and clears its refresh lease', async () => {
  const row = { _id: 'token-row', owner, endpoint: oauth.DIGITALOCEAN_MCP_ENDPOINT, refreshLockId: 'lease', refreshLockExpiresAt: Date.now() + 1000 };
  let deleted = null;
  const ctx = { db: {
    query(table) {
      assert.equal(table, 'digitalOceanOAuthTokens');
      const builder = {
        constraints: [],
        withIndex(name, apply) {
          assert.equal(name, 'by_owner_endpoint');
          const q = { eq(field, value) { builder.constraints.push([field, value]); return q; } };
          apply(q);
          return builder;
        },
        async first() { return builder.constraints.some(([field, value]) => field === 'owner' && value === row.owner) ? row : null; },
      };
      return builder;
    },
    async delete(id) { deleted = id; },
  } };
  const removed = await convexOAuth.deleteTokenInternal._handler(ctx, { owner, endpoint: oauth.DIGITALOCEAN_MCP_ENDPOINT });
  assert.equal(removed, true);
  assert.equal(deleted, 'token-row');
  const wrongOwner = await convexOAuth.deleteTokenInternal._handler(ctx, { owner: '0x' + 'b'.repeat(40), endpoint: oauth.DIGITALOCEAN_MCP_ENDPOINT });
  assert.equal(wrongOwner, false);
  assert.equal(deleted, 'token-row');
});

test('public disconnect action requires server secret and invokes only owner-scoped deletion', async () => {
  const previous = process.env.CONVEX_SERVER_SECRET;
  process.env.CONVEX_SERVER_SECRET = 'local-test-server-secret';
  let invoked = null;
  const ctx = { async runMutation(reference, args) { invoked = { reference, args }; return true; } };
  const args = { serverSecret: 'local-test-server-secret', owner, endpoint: oauth.DIGITALOCEAN_MCP_ENDPOINT };
  assert.equal(await convexOAuth.deleteToken._handler(ctx, args), true);
  assert.equal(invoked.args.owner, owner);
  assert.equal(invoked.args.endpoint, oauth.DIGITALOCEAN_MCP_ENDPOINT);
  await assert.rejects(convexOAuth.deleteToken._handler(ctx, { ...args, serverSecret: 'wrong' }), /Unauthorized/);
  if (previous === undefined) delete process.env.CONVEX_SERVER_SECRET;
  else process.env.CONVEX_SERVER_SECRET = previous;
});
