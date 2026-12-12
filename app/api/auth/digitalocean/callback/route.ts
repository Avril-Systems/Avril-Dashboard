import { NextResponse } from 'next/server';
import { guardRequest } from '@/src/lib/swarmyServer';
import { readSession } from '@/src/lib/sessionAuth';
import {
  decryptPkceTransaction,
  DIGITALOCEAN_STATE_COOKIE,
  exchangeDigitalOceanAuthorizationCode,
  getDigitalOceanEncryptionKey,
  getDigitalOceanOAuthConfig,
  validateAndConsumePkceTransaction,
} from '@/src/lib/digitalOceanOAuth';
import { consumeDigitalOceanOAuthState, storeDigitalOceanTokenSet } from '@/src/lib/digitalOceanOAuthStore';
import type { EncryptedOAuthValue } from '@/src/lib/digitalOceanOAuth';

export const dynamic = 'force-dynamic';

function sensitiveResponse<T extends Response>(response: T): T {
  response.headers.set('Cache-Control', 'no-store');
  response.headers.set('Referrer-Policy', 'no-referrer');
  return response;
}

function cookieValue(req: Request, name: string): string | null {
  const prefix = `${name}=`;
  const entry = (req.headers.get('cookie') ?? '').split(';').map((part) => part.trim()).find((part) => part.startsWith(prefix));
  if (!entry) return null;
  try {
    return decodeURIComponent(entry.slice(prefix.length));
  } catch {
    return null;
  }
}

function clearStateCookie(response: NextResponse) {
  response.cookies.set(DIGITALOCEAN_STATE_COOKIE, '', {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    maxAge: 0,
    path: '/api/auth/digitalocean',
  });
  return sensitiveResponse(response);
}

function oauthRedirect(redirectUri: string, result: 'connected' | 'denied' | 'error') {
  const target = new URL('/agents/swarmy', redirectUri);
  target.searchParams.set('digitalocean', result);
  return clearStateCookie(NextResponse.redirect(target, { status: 303 }));
}

function failure(status: number, code: string, message: string) {
  return sensitiveResponse(NextResponse.json(
    { ok: false, error: { code, message } },
    { status },
  ));
}

export async function GET(req: Request) {
  const denied = guardRequest(req, 'digitalocean-oauth-callback', 20);
  if (denied) return clearStateCookie(denied as NextResponse);

  const owner = readSession(req)?.address.toLowerCase() ?? null;
  if (!owner) return failure(403, 'OPERATOR_SESSION_REQUIRED', 'A Swarmy operator browser session is required.');

  let config: ReturnType<typeof getDigitalOceanOAuthConfig>;
  let transaction;
  try {
    config = getDigitalOceanOAuthConfig();
    const key = getDigitalOceanEncryptionKey();
    const rawState = cookieValue(req, DIGITALOCEAN_STATE_COOKIE);
    if (!rawState || rawState.length > 4096) throw new Error('invalid state cookie');
    const encrypted = JSON.parse(rawState) as EncryptedOAuthValue;
    transaction = decryptPkceTransaction(encrypted, key);
  } catch {
    return clearStateCookie(failure(400, 'OAUTH_STATE_INVALID', 'The OAuth state is missing or invalid. Restart the connection flow.'));
  }

  const url = new URL(req.url);
  const suppliedState = url.searchParams.get('state') ?? '';
  let stateConsumed: boolean;
  try {
    stateConsumed = await validateAndConsumePkceTransaction(
      transaction,
      suppliedState,
      owner,
      consumeDigitalOceanOAuthState,
    );
  } catch {
    return clearStateCookie(failure(503, 'OAUTH_STATE_UNAVAILABLE', 'OAuth state validation is temporarily unavailable. Restart the connection flow.'));
  }
  if (!stateConsumed) {
    return clearStateCookie(failure(400, 'OAUTH_STATE_INVALID', 'The OAuth state is invalid or expired. Restart the connection flow.'));
  }

  if (url.searchParams.has('error') || !url.searchParams.get('code')) {
    return oauthRedirect(config.redirectUri, 'denied');
  }

  try {
    const tokens = await exchangeDigitalOceanAuthorizationCode({
      code: url.searchParams.get('code') ?? '',
      transaction,
      config,
    });
    await storeDigitalOceanTokenSet(tokens);
    return oauthRedirect(config.redirectUri, 'connected');
  } catch {
    return oauthRedirect(config.redirectUri, 'error');
  }
}
