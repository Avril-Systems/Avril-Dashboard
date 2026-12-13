/**
 * Cookie de estado OAuth: contiene el `state` y el `code_verifier` cifrados.
 *
 * El servidor guarda en Convex solo el hash del state; el secreto viaja al
 * navegador cifrado y HttpOnly, de modo que un state filtrado no sirve sin la
 * cookie y viceversa.
 */

import { OAuthCryptoError, openSecret, sealSecret } from './tokenCipher.ts';

export const OAUTH_STATE_COOKIE_PREFIX = 'ad_oauth_state_';
export const OAUTH_STATE_TTL_SECONDS = 600;

export type OAuthStatePayload = {
  state: string;
  verifier: string;
  provider: string;
  organizationId: string;
  actorAddress: string;
  redirectUri: string;
  issuedAt: number;
};

export function oauthStateCookieName(provider: string): string {
  return `${OAUTH_STATE_COOKIE_PREFIX}${provider}`;
}

export function sealStatePayload(payload: OAuthStatePayload, key?: Buffer): string {
  const sealed = sealSecret(JSON.stringify(payload), key);
  return ['v1', sealed.iv, sealed.tag, sealed.ciphertext].join('.');
}

export function openStatePayload(raw: string | null | undefined, key?: Buffer): OAuthStatePayload | null {
  if (!raw) return null;
  const parts = raw.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return null;
  try {
    const json = openSecret({ iv: parts[1], tag: parts[2], ciphertext: parts[3] }, key);
    const parsed = JSON.parse(json) as Partial<OAuthStatePayload>;
    if (
      typeof parsed.state !== 'string' || !parsed.state ||
      typeof parsed.verifier !== 'string' || !parsed.verifier ||
      typeof parsed.provider !== 'string' || !parsed.provider ||
      typeof parsed.organizationId !== 'string' || !parsed.organizationId ||
      typeof parsed.actorAddress !== 'string' || !parsed.actorAddress ||
      typeof parsed.redirectUri !== 'string' || !parsed.redirectUri ||
      typeof parsed.issuedAt !== 'number'
    ) {
      return null;
    }
    if (Date.now() - parsed.issuedAt > OAUTH_STATE_TTL_SECONDS * 1000) return null;
    return parsed as OAuthStatePayload;
  } catch (error) {
    if (error instanceof OAuthCryptoError) return null;
    return null;
  }
}

export function buildOAuthStateCookie(
  name: string,
  value: string,
  provider: string,
  secure = true,
): string {
  return [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/api/oauth/' + provider,
    'HttpOnly',
    ...(secure ? ['Secure'] : []),
    'SameSite=Lax',
    `Max-Age=${OAUTH_STATE_TTL_SECONDS}`,
  ].join('; ');
}

export function clearOAuthStateCookie(name: string, provider: string, secure = true): string {
  return [
    `${name}=`,
    'Path=/api/oauth/' + provider,
    'HttpOnly',
    ...(secure ? ['Secure'] : []),
    'SameSite=Lax',
    'Max-Age=0',
  ].join('; ');
}

export function readCookie(req: Request, name: string): string | null {
  const raw = req.headers.get('cookie') ?? '';
  for (const part of raw.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) {
      try {
        return decodeURIComponent(rest.join('='));
      } catch {
        return null;
      }
    }
  }
  return null;
}
