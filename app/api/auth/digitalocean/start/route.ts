import { NextResponse } from 'next/server';
import { guardRequest } from '@/src/lib/swarmyServer';
import { readSession } from '@/src/lib/sessionAuth';
import {
  buildDigitalOceanAuthorizationUrl,
  createPkceTransaction,
  DIGITALOCEAN_STATE_COOKIE,
  encryptPkceTransaction,
  getDigitalOceanEncryptionKey,
  getDigitalOceanOAuthConfig,
} from '@/src/lib/digitalOceanOAuth';
import { registerDigitalOceanOAuthState } from '@/src/lib/digitalOceanOAuthStore';

export const dynamic = 'force-dynamic';

function sensitiveResponse<T extends Response>(response: T): T {
  response.headers.set('Cache-Control', 'no-store');
  response.headers.set('Referrer-Policy', 'no-referrer');
  return response;
}

function failure(status: number, code: string, message: string) {
  return sensitiveResponse(NextResponse.json(
    { ok: false, error: { code, message } },
    { status },
  ));
}

function sameOriginStartRequest(req: Request): boolean {
  const fetchSite = req.headers.get('sec-fetch-site');
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') return false;
  const origin = req.headers.get('origin');
  if (origin) {
    try {
      if (new URL(origin).origin !== new URL(req.url).origin) return false;
    } catch {
      return false;
    }
  }
  return fetchSite === 'same-origin' || fetchSite === 'none' || Boolean(origin);
}

export async function GET(req: Request) {
  if (!sameOriginStartRequest(req)) return failure(403, 'CROSS_SITE_REQUEST', 'Start the OAuth connection from the Swarmy dashboard.');
  const denied = guardRequest(req, 'digitalocean-oauth-start', 10);
  if (denied) return sensitiveResponse(denied);

  const owner = readSession(req)?.address.toLowerCase() ?? null;
  if (!owner) return failure(403, 'OPERATOR_SESSION_REQUIRED', 'A Swarmy operator browser session is required.');

  try {
    const config = getDigitalOceanOAuthConfig();
    const key = getDigitalOceanEncryptionKey();
    const transaction = createPkceTransaction(owner);
    const encryptedState = encryptPkceTransaction(transaction, key);
    await registerDigitalOceanOAuthState(transaction);
    const response = NextResponse.redirect(buildDigitalOceanAuthorizationUrl(config, transaction));
    response.cookies.set(DIGITALOCEAN_STATE_COOKIE, JSON.stringify(encryptedState), {
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      maxAge: 600,
      path: '/api/auth/digitalocean',
    });
    return sensitiveResponse(response);
  } catch {
    return failure(503, 'DIGITALOCEAN_OAUTH_NOT_CONFIGURED', 'DigitalOcean OAuth is not configured.');
  }
}
