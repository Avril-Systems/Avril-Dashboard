import crypto from 'node:crypto';

export const DIGITALOCEAN_AUTHORIZATION_ENDPOINT = 'https://cloud.digitalocean.com/v1/oauth/authorize';
export const DIGITALOCEAN_TOKEN_ENDPOINT = 'https://cloud.digitalocean.com/v1/oauth/token';
export const DIGITALOCEAN_REGISTRATION_ENDPOINT = 'https://cloud.digitalocean.com/v1/oauth/register';
export const DIGITALOCEAN_RESOURCE = 'https://actions.do-ai.run';
export const DIGITALOCEAN_MCP_ENDPOINT =
  'https://actions.do-ai.run/mcp/endpoint/00a14fb0-0fff-4511-8621-03b29e8f9748';
export const DIGITALOCEAN_ACTOR_ID = 'Avrilsy';
export const DIGITALOCEAN_READ_SCOPE = 'read';
export const DIGITALOCEAN_STATE_COOKIE = 'swarmy_do_oauth_state';
export const DIGITALOCEAN_STATE_TTL_MS = 10 * 60 * 1000;

const TOKEN_AAD_PREFIX = 'swarmy.digitalocean.oauth.tokens.v1';
const STATE_AAD = 'swarmy.digitalocean.oauth.state.v1';

export type PkceTransaction = {
  state: string;
  codeVerifier: string;
  codeChallenge: string;
  owner: string;
  createdAt: number;
  expiresAt: number;
};

export type DigitalOceanTokenSet = {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  endpoint: typeof DIGITALOCEAN_MCP_ENDPOINT;
  owner: string;
  scope: typeof DIGITALOCEAN_READ_SCOPE;
};

export type EncryptedOAuthValue = {
  version: 1;
  iv: string;
  tag: string;
  ciphertext: string;
};

function base64url(value: Buffer) {
  return value.toString('base64url');
}

function validBearerToken(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 16_384 && /^[A-Za-z0-9._~+/-]+=*$/.test(value);
}

function validRefreshToken(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 16_384 && /^[\x21-\x7e]+$/.test(value);
}

function tokenExpiration(expiresIn: unknown, now = Date.now()): number | null {
  if (typeof expiresIn !== 'number' || !Number.isSafeInteger(expiresIn) || expiresIn <= 0 || !Number.isSafeInteger(now)) {
    return null;
  }
  const expiresAt = now + expiresIn * 1000;
  return Number.isSafeInteger(expiresAt) ? expiresAt : null;
}

function parseEncryptionKey(raw: string): Buffer {
  // The deployment secret is a base64url-encoded 256-bit key.
  if (!/^[A-Za-z0-9_-]{43}$/.test(raw)) throw new Error('OAuth encryption is not configured correctly.');
  const key = Buffer.from(raw, 'base64url');
  if (key.length !== 32 || base64url(key) !== raw) {
    throw new Error('OAuth encryption is not configured correctly.');
  }
  return key;
}

export function getDigitalOceanOAuthConfig(env: NodeJS.ProcessEnv = process.env) {
  const clientId = env.DIGITALOCEAN_OAUTH_CLIENT_ID?.trim();
  const redirectUri = env.DIGITALOCEAN_OAUTH_REDIRECT_URI?.trim();
  if (!clientId || clientId.length > 512 || /\s/.test(clientId) || !redirectUri) {
    throw new Error('DigitalOcean OAuth client configuration is missing.');
  }
  let parsed: URL;
  try {
    parsed = new URL(redirectUri);
  } catch {
    throw new Error('DigitalOcean OAuth redirect URI is invalid.');
  }
  if (
    parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.hash || parsed.search ||
    parsed.pathname !== '/api/auth/digitalocean/callback'
  ) {
    throw new Error('DigitalOcean OAuth redirect URI must be the HTTPS Swarmy callback URL.');
  }
  return { clientId, redirectUri: parsed.toString() };
}

export function getDigitalOceanEncryptionKey(env: NodeJS.ProcessEnv = process.env): Buffer {
  const raw = env.SWARMY_OAUTH_TOKEN_ENCRYPTION_KEY;
  if (!raw) throw new Error('OAuth token encryption is not configured.');
  return parseEncryptionKey(raw.trim());
}

export function createPkceTransaction(owner: string, now = Date.now()): PkceTransaction {
  if (!/^0x[a-fA-F0-9]{40}$/.test(owner)) throw new Error('OAuth owner session is invalid.');
  const state = base64url(crypto.randomBytes(32));
  const codeVerifier = base64url(crypto.randomBytes(32));
  const codeChallenge = base64url(crypto.createHash('sha256').update(codeVerifier).digest());
  return {
    state,
    codeVerifier,
    codeChallenge,
    owner: owner.toLowerCase(),
    createdAt: now,
    expiresAt: now + DIGITALOCEAN_STATE_TTL_MS,
  };
}

export function validatePkceTransaction(
  transaction: PkceTransaction,
  suppliedState: string,
  owner: string,
  now = Date.now(),
): boolean {
  if (!transaction || typeof transaction !== 'object' || typeof suppliedState !== 'string' || !owner) return false;
  if (!/^[A-Za-z0-9_-]{43}$/.test(suppliedState)) return false;
  if (
    !/^[A-Za-z0-9_-]{43}$/.test(transaction.state) ||
    !/^[A-Za-z0-9_-]{43}$/.test(transaction.codeVerifier) ||
    !/^[A-Za-z0-9_-]{43}$/.test(transaction.codeChallenge) ||
    !/^0x[a-fA-F0-9]{40}$/.test(transaction.owner) ||
    !Number.isSafeInteger(transaction.createdAt) || !Number.isSafeInteger(transaction.expiresAt) ||
    transaction.expiresAt !== transaction.createdAt + DIGITALOCEAN_STATE_TTL_MS ||
    !Number.isSafeInteger(now)
  ) return false;
  if (transaction.expiresAt <= now || transaction.createdAt > now + 30_000) return false;
  if (transaction.owner !== owner.toLowerCase()) return false;
  const expected = Buffer.from(transaction.state);
  const actual = Buffer.from(suppliedState);
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) return false;
  const derivedChallenge = base64url(crypto.createHash('sha256').update(transaction.codeVerifier).digest());
  return derivedChallenge === transaction.codeChallenge;
}

export async function validateAndConsumePkceTransaction(
  transaction: PkceTransaction,
  suppliedState: string,
  owner: string,
  consume: (owner: string, state: string) => Promise<boolean>,
  now = Date.now(),
): Promise<boolean> {
  if (!validatePkceTransaction(transaction, suppliedState, owner, now)) return false;
  return await consume(owner.toLowerCase(), suppliedState);
}

export function buildDigitalOceanAuthorizationUrl(
  config: { clientId: string; redirectUri: string },
  transaction: PkceTransaction,
): string {
  const url = new URL(DIGITALOCEAN_AUTHORIZATION_ENDPOINT);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', config.clientId);
  url.searchParams.set('redirect_uri', config.redirectUri);
  url.searchParams.set('scope', DIGITALOCEAN_READ_SCOPE);
  url.searchParams.set('state', transaction.state);
  url.searchParams.set('code_challenge', transaction.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('resource', DIGITALOCEAN_RESOURCE);
  return url.toString();
}

export async function exchangeDigitalOceanAuthorizationCode(input: {
  code: string;
  transaction: PkceTransaction;
  config: { clientId: string; redirectUri: string };
  fetcher?: typeof fetch;
  now?: number;
}): Promise<DigitalOceanTokenSet> {
  if (!input.code || input.code.length > 4096) throw new Error('DigitalOcean authorization response is invalid.');
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: input.code,
    client_id: input.config.clientId,
    redirect_uri: input.config.redirectUri,
    code_verifier: input.transaction.codeVerifier,
    resource: DIGITALOCEAN_RESOURCE,
  });
  let response: Response;
  try {
    response = await (input.fetcher ?? fetch)(DIGITALOCEAN_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body,
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new Error('DigitalOcean token exchange failed.');
  }
  if (!response.ok) throw new Error('DigitalOcean token exchange failed.');

  let tokenResponse: Record<string, unknown>;
  try {
    const parsed = await response.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('invalid response');
    tokenResponse = parsed as Record<string, unknown>;
  } catch {
    throw new Error('DigitalOcean token response is invalid.');
  }

  const accessToken = tokenResponse.access_token;
  const refreshToken = tokenResponse.refresh_token;
  const expiresIn = tokenResponse.expires_in;
  const tokenType = tokenResponse.token_type;
  const expiresAt = tokenExpiration(expiresIn, input.now ?? Date.now());
  const scope = typeof tokenResponse.scope === 'string' ? tokenResponse.scope.trim().split(/\s+/) : ['read'];
  if (
    !validBearerToken(accessToken) ||
    (refreshToken !== undefined && !validRefreshToken(refreshToken)) ||
    typeof tokenType !== 'string' || tokenType.toLowerCase() !== 'bearer' ||
    expiresAt === null ||
    !scope.includes(DIGITALOCEAN_READ_SCOPE) || scope.some((value) => value !== DIGITALOCEAN_READ_SCOPE)
  ) throw new Error('DigitalOcean token response is invalid.');

  return {
    accessToken,
    ...(typeof refreshToken === 'string' ? { refreshToken } : {}),
    expiresAt,
    endpoint: DIGITALOCEAN_MCP_ENDPOINT,
    owner: input.transaction.owner,
    scope: DIGITALOCEAN_READ_SCOPE,
  };
}

export async function refreshDigitalOceanTokenSet(input: {
  current: DigitalOceanTokenSet;
  clientId: string;
  fetcher?: typeof fetch;
  now?: number;
}): Promise<DigitalOceanTokenSet> {
  if (!input.current.refreshToken || input.current.endpoint !== DIGITALOCEAN_MCP_ENDPOINT) {
    throw new Error('DigitalOcean OAuth reconnection is required.');
  }
  let response: Response;
  try {
    response = await (input.fetcher ?? fetch)(DIGITALOCEAN_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: input.current.refreshToken,
        client_id: input.clientId,
        resource: DIGITALOCEAN_RESOURCE,
      }),
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new Error('DigitalOcean token refresh failed.');
  }
  if (!response.ok) throw new Error('DigitalOcean token refresh failed.');

  let tokenResponse: Record<string, unknown>;
  try {
    const parsed = await response.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('invalid response');
    tokenResponse = parsed as Record<string, unknown>;
  } catch {
    throw new Error('DigitalOcean token response is invalid.');
  }
  const accessToken = tokenResponse.access_token;
  const refreshToken = tokenResponse.refresh_token;
  const expiresIn = tokenResponse.expires_in;
  const tokenType = tokenResponse.token_type;
  const expiresAt = tokenExpiration(expiresIn, input.now ?? Date.now());
  const scope = typeof tokenResponse.scope === 'string' ? tokenResponse.scope.trim().split(/\s+/) : ['read'];
  if (
    !validBearerToken(accessToken) ||
    (refreshToken !== undefined && !validRefreshToken(refreshToken)) ||
    typeof tokenType !== 'string' || tokenType.toLowerCase() !== 'bearer' ||
    expiresAt === null ||
    !scope.includes(DIGITALOCEAN_READ_SCOPE) || scope.some((value) => value !== DIGITALOCEAN_READ_SCOPE)
  ) throw new Error('DigitalOcean token response is invalid.');

  return {
    accessToken,
    refreshToken: typeof refreshToken === 'string' ? refreshToken : input.current.refreshToken,
    expiresAt,
    endpoint: DIGITALOCEAN_MCP_ENDPOINT,
    owner: input.current.owner,
    scope: DIGITALOCEAN_READ_SCOPE,
  };
}

function seal(value: unknown, key: Buffer, aad: string): EncryptedOAuthValue {
  if (key.length !== 32) throw new Error('OAuth token encryption is not configured correctly.');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return { version: 1, iv: base64url(iv), tag: base64url(cipher.getAuthTag()), ciphertext: base64url(ciphertext) };
}

function open<T>(encrypted: EncryptedOAuthValue, key: Buffer, aad: string): T {
  if (!encrypted || encrypted.version !== 1 || key.length !== 32) {
    throw new Error('OAuth encrypted data is invalid.');
  }
  try {
    const iv = Buffer.from(encrypted.iv, 'base64url');
    const tag = Buffer.from(encrypted.tag, 'base64url');
    const ciphertext = Buffer.from(encrypted.ciphertext, 'base64url');
    if (iv.length !== 12 || tag.length !== 16 || !ciphertext.length) throw new Error('bad envelope');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(Buffer.from(aad, 'utf8'));
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    return JSON.parse(plaintext) as T;
  } catch {
    throw new Error('OAuth encrypted data could not be verified.');
  }
}

export function encryptPkceTransaction(transaction: PkceTransaction, key: Buffer): EncryptedOAuthValue {
  return seal(transaction, key, STATE_AAD);
}

export function decryptPkceTransaction(encrypted: EncryptedOAuthValue, key: Buffer): PkceTransaction {
  return open<PkceTransaction>(encrypted, key, STATE_AAD);
}

export function encryptDigitalOceanTokenSet(tokens: DigitalOceanTokenSet, key: Buffer): EncryptedOAuthValue {
  if (
    tokens.endpoint !== DIGITALOCEAN_MCP_ENDPOINT ||
    !/^0x[a-fA-F0-9]{40}$/.test(tokens.owner) ||
    !validBearerToken(tokens.accessToken) ||
    (tokens.refreshToken !== undefined && !validRefreshToken(tokens.refreshToken)) ||
    !Number.isSafeInteger(tokens.expiresAt) || tokens.expiresAt <= 0 ||
    (tokens.scope !== DIGITALOCEAN_READ_SCOPE)
  ) throw new Error('DigitalOcean OAuth token record is invalid.');
  return seal(tokens, key, `${TOKEN_AAD_PREFIX}:${tokens.owner.toLowerCase()}:${tokens.endpoint}`);
}

export function decryptDigitalOceanTokenSet(
  encrypted: EncryptedOAuthValue,
  key: Buffer,
  owner: string,
  endpoint: string,
): DigitalOceanTokenSet {
  if (endpoint !== DIGITALOCEAN_MCP_ENDPOINT || !/^0x[a-fA-F0-9]{40}$/.test(owner)) {
    throw new Error('DigitalOcean OAuth token record is invalid.');
  }
  const result = open<DigitalOceanTokenSet>(
    encrypted,
    key,
    `${TOKEN_AAD_PREFIX}:${owner.toLowerCase()}:${endpoint}`,
  );
  if (
    !result || !validBearerToken(result.accessToken) ||
    (result.refreshToken !== undefined && !validRefreshToken(result.refreshToken)) ||
    !Number.isSafeInteger(result.expiresAt) || result.expiresAt <= 0 ||
    result.owner !== owner.toLowerCase() || result.endpoint !== endpoint || result.scope !== DIGITALOCEAN_READ_SCOPE
  ) {
    throw new Error('DigitalOcean OAuth token record is invalid.');
  }
  return result;
}
