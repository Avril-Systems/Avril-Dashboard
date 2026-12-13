/**
 * Cliente OAuth genérico (Authorization Code + PKCE S256).
 *
 * Sin estado: recibe la configuración del proveedor y devuelve tokens. El
 * llamador cifra y persiste. `fetchImpl` es inyectable para pruebas; en
 * producción usa `fetch`.
 *
 * Google añade dos particularidades:
 * - `access_type=offline` + `prompt=consent` (vía registry) para refresh token.
 * - Identidad de cuenta desde `id_token` (sub/email/hd), con fallback a userinfo.
 */

import { getOAuthProvider } from '../../../convex/lib/oauthProviders.ts';
import type { OAuthClientConfig } from './config.ts';

export type OAuthAccount = {
  id?: string;
  teamId?: string;
  teamName?: string;
  name?: string;
  email?: string;
  hostedDomain?: string;
};

export type OAuthTokenSet = {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number;
  scope: string;
  account: OAuthAccount;
};

export class OAuthProviderError extends Error {
  code: string;
  status: number;
  constructor(code: string, status: number, message: string) {
    super(message);
    this.name = 'OAuthProviderError';
    this.code = code;
    this.status = status;
  }
}

type FetchImpl = typeof fetch;
const TOKEN_TIMEOUT_MS = 15_000;

async function postForm(
  url: string,
  body: Record<string, string>,
  fetchImpl: FetchImpl,
  headers: Record<string, string> = {},
): Promise<{ status: number; json: Record<string, unknown> }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TOKEN_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
        ...headers,
      },
      body: new URLSearchParams(body).toString(),
      signal: controller.signal,
      redirect: 'error',
    });
    const text = await response.text();
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = {};
    }
    return { status: response.status, json };
  } catch (error) {
    if ((error as { name?: string })?.name === 'AbortError') {
      throw new OAuthProviderError('provider_timeout', 0, 'El proveedor OAuth no respondió a tiempo.');
    }
    throw new OAuthProviderError('provider_unreachable', 0, 'No se pudo contactar al proveedor OAuth.');
  } finally {
    clearTimeout(timer);
  }
}

/** Nunca propaga el cuerpo del proveedor: solo el código de error público. */
function providerFailure(status: number, json: Record<string, unknown>): OAuthProviderError {
  const rawCode = typeof json.error === 'string' ? json.error : '';
  const safeCode = /^[a-z0-9_.-]{1,64}$/i.test(rawCode) ? rawCode : '';
  const code = safeCode || (status === 401 ? 'invalid_client' : status === 400 ? 'invalid_request' : 'provider_error');
  return new OAuthProviderError(code, status, `El proveedor OAuth rechazó la solicitud (${code}).`);
}

const ISSUER_GOOGLE = new Set(['https://accounts.google.com', 'accounts.google.com']);

function decodeJwtPayload(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== 'string' || raw.split('.').length !== 3) return null;
  try {
    const payload = raw.split('.')[1];
    const json = Buffer.from(payload, 'base64url').toString('utf8');
    const parsed = JSON.parse(json) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

function googleAccountFromIdToken(json: Record<string, unknown>, clientId: string): OAuthAccount {
  const claims = decodeJwtPayload(json.id_token);
  if (!claims) return {};
  const issuer = text(claims.iss);
  const audience = text(claims.aud);
  if (!issuer || !ISSUER_GOOGLE.has(issuer) || audience !== clientId) return {};
  return {
    id: text(claims.sub),
    email: text(claims.email),
    name: text(claims.name),
    hostedDomain: text(claims.hd),
  };
}

function toTokenSet(json: Record<string, unknown>, config: OAuthClientConfig): OAuthTokenSet {
  const accessToken = typeof json.access_token === 'string' ? json.access_token : '';
  if (!accessToken) {
    throw new OAuthProviderError('invalid_response', 0, 'La respuesta del proveedor no incluyó access_token.');
  }
  const expiresIn = Number(json.expires_in);
  const ttlMs = Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn * 1000 : 3600_000;
  const info = json.info && typeof json.info === 'object' ? (json.info as Record<string, unknown>) : {};
  const provider = getOAuthProvider(config.provider);
  const account: OAuthAccount =
    provider.accountKind === 'google'
      ? googleAccountFromIdToken(json, config.clientId)
      : {
          id: text(info.uuid),
          teamId: text(info.team_uuid),
          teamName: text(info.team_name),
          name: text(info.name),
        };
  return {
    accessToken,
    refreshToken: typeof json.refresh_token === 'string' ? json.refresh_token : null,
    expiresAt: Date.now() + ttlMs,
    scope: typeof json.scope === 'string' ? json.scope : '',
    account,
  };
}

/**
 * Fallback de identidad para Google cuando el id_token no trae sub/email
 * (p. ej. refresh sin id_token). No se persiste nada de esta llamada.
 */
export async function fetchGoogleAccount(
  accessToken: string,
  fetchImpl: FetchImpl = fetch,
): Promise<OAuthAccount> {
  if (!accessToken) return {};
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TOKEN_TIMEOUT_MS);
  try {
    const response = await fetchImpl('https://openidconnect.googleapis.com/v1/userinfo', {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
      signal: controller.signal,
      redirect: 'error',
    });
    if (!response.ok) return {};
    const json = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    return {
      id: text(json.sub),
      email: text(json.email),
      name: text(json.name),
      hostedDomain: text(json.hd),
    };
  } catch {
    return {};
  } finally {
    clearTimeout(timer);
  }
}

export function buildAuthorizationUrl(
  config: OAuthClientConfig,
  input: { redirectUri: string; state: string; codeChallenge: string },
): string {
  const provider = getOAuthProvider(config.provider);
  const url = new URL(provider.authorizationEndpoint);
  url.searchParams.set('client_id', config.clientId);
  url.searchParams.set('redirect_uri', input.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', config.scopes.join(' '));
  url.searchParams.set('state', input.state);
  url.searchParams.set('code_challenge', input.codeChallenge);
  url.searchParams.set('code_challenge_method', provider.pkceMethod);
  for (const [key, value] of Object.entries(provider.authorizationParams ?? {})) {
    url.searchParams.set(key, value);
  }
  return url.toString();
}

export async function exchangeAuthorizationCode(
  config: OAuthClientConfig,
  input: { code: string; codeVerifier: string; redirectUri: string },
  fetchImpl: FetchImpl = fetch,
): Promise<OAuthTokenSet> {
  const provider = getOAuthProvider(config.provider);
  const body: Record<string, string> = {
    grant_type: 'authorization_code',
    code: input.code,
    client_id: config.clientId,
    code_verifier: input.codeVerifier,
    redirect_uri: input.redirectUri,
  };
  if (config.clientSecret) body.client_secret = config.clientSecret;
  const { status, json } = await postForm(provider.tokenEndpoint, body, fetchImpl);
  if (status < 200 || status >= 300) throw providerFailure(status, json);
  return toTokenSet(json, config);
}

export async function refreshAccessToken(
  config: OAuthClientConfig,
  refreshToken: string,
  fetchImpl: FetchImpl = fetch,
): Promise<OAuthTokenSet> {
  const provider = getOAuthProvider(config.provider);
  const body: Record<string, string> = {
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    client_id: config.clientId,
  };
  if (config.clientSecret) body.client_secret = config.clientSecret;
  const { status, json } = await postForm(provider.tokenEndpoint, body, fetchImpl);
  if (status < 200 || status >= 300) throw providerFailure(status, json);
  return toTokenSet(json, config);
}

/**
 * Revoca el token en el proveedor. Devuelve `false` si no hay endpoint de
 * revocación o si el proveedor rechaza la llamada: el llamador decide si el
 * borrado local procede igualmente (sí) y lo informa sin mentir.
 */
export async function revokeAccessToken(
  providerId: string,
  accessToken: string,
  fetchImpl: FetchImpl = fetch,
): Promise<boolean> {
  const provider = getOAuthProvider(providerId);
  if (!provider.revocationEndpoint || !accessToken) return false;
  const { status } = await postForm(
    provider.revocationEndpoint,
    { token: accessToken },
    fetchImpl,
    { Authorization: `Bearer ${accessToken}` },
  );
  return status >= 200 && status < 300;
}
