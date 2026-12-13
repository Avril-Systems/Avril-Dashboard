/**
 * Cifrado, PKCE, cookie de state y cliente OAuth.
 *
 * Todos los casos son simulados: no se llama a DigitalOcean.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  OAUTH_KEY_ENV,
  OAuthCryptoError,
  createPkcePair,
  decodeKey,
  openSecret,
  sealSecret,
  sha256Hex,
} from '../src/lib/oauth/tokenCipher.ts';
import {
  buildOAuthStateCookie,
  clearOAuthStateCookie,
  oauthStateCookieName,
  openStatePayload,
  sealStatePayload,
} from '../src/lib/oauth/stateCookie.ts';
import { getOAuthClientConfig } from '../src/lib/oauth/config.ts';
import {
  buildAuthorizationUrl,
  exchangeAuthorizationCode,
  refreshAccessToken,
  revokeAccessToken,
  OAuthProviderError,
} from '../src/lib/oauth/client.ts';
import { normalizeProviderEndpoint, isProviderEndpoint } from '../convex/lib/oauthProviders.ts';
import { makeEncryptionKey, setOAuthEnv } from './oauth-test-support.mjs';

setOAuthEnv();
const KEY = decodeKey(process.env[OAUTH_KEY_ENV]);

test('cifra y descifra un token sin exponerlo', () => {
  const sealed = sealSecret('doo_v1_secret_value', KEY);
  assert.notEqual(sealed.ciphertext, 'doo_v1_secret_value');
  assert.equal(sealed.ciphertext.includes('doo_v1'), false);
  assert.equal(sealed.iv.length > 0, true);
  assert.equal(sealed.tag.length > 0, true);
  assert.equal(openSecret(sealed, KEY), 'doo_v1_secret_value');
});

test('dos cifrados del mismo texto usan IV distinto', () => {
  const a = sealSecret('same', KEY);
  const b = sealSecret('same', KEY);
  assert.notEqual(a.iv, b.iv);
  assert.notEqual(a.ciphertext, b.ciphertext);
});

test('una clave distinta no descifra', () => {
  const sealed = sealSecret('token', KEY);
  const other = crypto.randomBytes(32);
  assert.throws(() => openSecret(sealed, other), (error) => error instanceof OAuthCryptoError && error.code === 'decrypt_failed');
});

test('un ciphertext alterado se detecta (AEAD)', () => {
  const sealed = sealSecret('token', KEY);
  const raw = Buffer.from(sealed.ciphertext, 'base64url');
  raw[0] ^= 0xff;
  const tampered = { ...sealed, ciphertext: raw.toString('base64url') };
  assert.throws(() => openSecret(tampered, KEY), (error) => error.code === 'decrypt_failed');
});

test('rechaza claves ausentes o con longitud incorrecta', () => {
  assert.throws(() => decodeKey(undefined), (error) => error.code === 'missing_key');
  assert.throws(() => decodeKey('corta'), (error) => error.code === 'invalid_key');
  assert.throws(() => decodeKey(crypto.randomBytes(16).toString('base64url')), (error) => error.code === 'invalid_key');
});

test('PKCE S256: el challenge es el SHA-256 base64url del verifier', () => {
  const { verifier, challenge } = createPkcePair();
  const expected = crypto.createHash('sha256').update(verifier).digest('base64url');
  assert.equal(challenge, expected);
  assert.ok(verifier.length >= 43);
});

test('sha256Hex produce 64 hex', () => {
  assert.match(sha256Hex('state'), /^[a-f0-9]{64}$/);
});

test('cookie de state: roundtrip, manipulación y expiración', () => {
  const payload = {
    state: 's1',
    verifier: 'v1',
    provider: 'digitalocean',
    organizationId: 'organizations:org_a',
    actorAddress: '0xabc',
    redirectUri: 'https://app.example/api/oauth/digitalocean/callback',
    issuedAt: Date.now(),
  };
  const sealed = sealStatePayload(payload, KEY);
  assert.deepEqual(openStatePayload(sealed, KEY), payload);

  assert.equal(openStatePayload(sealed.slice(0, -2) + 'zz', KEY), null);
  assert.equal(openStatePayload('v1.bad', KEY), null);

  const expired = sealStatePayload({ ...payload, issuedAt: Date.now() - 601_000 }, KEY);
  assert.equal(openStatePayload(expired, KEY), null);
});

test('cookie de state usa flags HttpOnly/Secure/SameSite y path del proveedor', () => {
  const cookie = buildOAuthStateCookie('ad_oauth_state_digitalocean', 'value', 'digitalocean');
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /Secure/);
  assert.match(cookie, /SameSite=Lax/);
  assert.match(cookie, /Path=\/api\/oauth\/digitalocean/);
  assert.match(clearOAuthStateCookie('ad_oauth_state_digitalocean', 'digitalocean'), /Max-Age=0/);
  assert.equal(oauthStateCookieName('digitalocean'), 'ad_oauth_state_digitalocean');
});

test('la URL de autorización incluye PKCE, scope y state', () => {
  const config = getOAuthClientConfig('digitalocean');
  const url = new URL(
    buildAuthorizationUrl(config, {
      redirectUri: 'https://app.example/api/oauth/digitalocean/callback',
      state: 'state-1',
      codeChallenge: 'challenge-1',
    }),
  );
  assert.equal(url.origin, 'https://cloud.digitalocean.com');
  assert.equal(url.pathname, '/v1/oauth/authorize');
  assert.equal(url.searchParams.get('client_id'), 'test-client-id');
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('code_challenge'), 'challenge-1');
  assert.equal(url.searchParams.get('state'), 'state-1');
  assert.match(url.searchParams.get('scope') ?? '', /action_gateway:execute/);
});

test('canje de código: envía code_verifier y parsea el grant', async () => {
  const config = getOAuthClientConfig('digitalocean');
  let captured = null;
  const fakeFetch = async (url, init) => {
    captured = { url, body: new URLSearchParams(String(init.body)) };
    return new Response(
      JSON.stringify({
        access_token: 'doo_v1_access',
        refresh_token: 'dor_v1_refresh',
        expires_in: 3600,
        scope: 'action_gateway:execute',
        info: { uuid: 'user-1', team_uuid: 'team-1', team_name: 'Team One' },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };
  const before = Date.now();
  const tokens = await exchangeAuthorizationCode(
    config,
    { code: 'code-1', codeVerifier: 'verifier-1', redirectUri: 'https://app.example/cb' },
    fakeFetch,
  );
  assert.equal(captured.url, 'https://cloud.digitalocean.com/v1/oauth/token');
  assert.equal(captured.body.get('grant_type'), 'authorization_code');
  assert.equal(captured.body.get('code'), 'code-1');
  assert.equal(captured.body.get('code_verifier'), 'verifier-1');
  assert.equal(captured.body.get('client_id'), 'test-client-id');
  assert.equal(captured.body.get('client_secret'), null);
  assert.equal(tokens.accessToken, 'doo_v1_access');
  assert.equal(tokens.refreshToken, 'dor_v1_refresh');
  assert.equal(tokens.account.teamId, 'team-1');
  assert.ok(tokens.expiresAt >= before + 3_500_000);
});

test('refresh usa grant_type=refresh_token y añade client_secret si existe', async () => {
  process.env.DIGITALOCEAN_OAUTH_CLIENT_SECRET = 'test-secret';
  const config = getOAuthClientConfig('digitalocean');
  let body = null;
  const fakeFetch = async (_url, init) => {
    body = new URLSearchParams(String(init.body));
    return new Response(JSON.stringify({ access_token: 'new', expires_in: 60 }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  await refreshAccessToken(config, 'dor_v1_refresh', fakeFetch);
  assert.equal(body.get('grant_type'), 'refresh_token');
  assert.equal(body.get('refresh_token'), 'dor_v1_refresh');
  assert.equal(body.get('client_secret'), 'test-secret');
  delete process.env.DIGITALOCEAN_OAUTH_CLIENT_SECRET;
});

test('un error del proveedor no filtra el cuerpo ni la descripción', async () => {
  const config = getOAuthClientConfig('digitalocean');
  const fakeFetch = async () =>
    new Response(JSON.stringify({ error: 'invalid_grant', error_description: 'token secreto filtrado' }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    });
  await assert.rejects(
    () => exchangeAuthorizationCode(config, { code: 'c', codeVerifier: 'v', redirectUri: 'https://x/cb' }, fakeFetch),
    (error) => {
      assert.ok(error instanceof OAuthProviderError);
      assert.equal(error.code, 'invalid_grant');
      assert.equal(String(error.message).includes('secreto'), false);
      return true;
    },
  );
});

test('revocación devuelve true solo con 2xx', async () => {
  const ok = await revokeAccessToken('digitalocean', 'doo_v1_x', async () => new Response('{}', { status: 200 }));
  assert.equal(ok, true);
  const ko = await revokeAccessToken('digitalocean', 'doo_v1_x', async () => new Response('{}', { status: 401 }));
  assert.equal(ko, false);
});

test('el endpoint del proveedor exige HTTPS y host permitido', () => {
  assert.equal(isProviderEndpoint('digitalocean', 'https://actions.do-ai.run/mcp'), true);
  assert.equal(isProviderEndpoint('digitalocean', 'https://actions.do-ai.run/mcp/endpoint/abc'), true);
  assert.equal(isProviderEndpoint('digitalocean', 'http://actions.do-ai.run/mcp'), false);
  assert.equal(isProviderEndpoint('digitalocean', 'https://evil.example/mcp'), false);
  assert.equal(isProviderEndpoint('digitalocean', 'https://actions.do-ai.run/mcp?x=1'), false);
  assert.equal(isProviderEndpoint('digitalocean', 'https://user:pass@actions.do-ai.run/mcp'), false);
  assert.equal(normalizeProviderEndpoint('digitalocean', 'https://actions.do-ai.run/mcp/'), 'https://actions.do-ai.run/mcp');
  assert.equal(normalizeProviderEndpoint('digitalocean', 'https://evil.example/mcp'), null);
});
