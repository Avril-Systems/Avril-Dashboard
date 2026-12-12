import { NextResponse } from 'next/server';
import { guardRequest } from '@/src/lib/swarmyServer';
import { readSession } from '@/src/lib/sessionAuth';
import { hasDigitalOceanOAuthConnection } from '@/src/lib/digitalOceanOAuthStore';

export const dynamic = 'force-dynamic';

function secure(response: Response) {
  response.headers.set('Cache-Control', 'no-store');
  response.headers.set('Referrer-Policy', 'no-referrer');
  return response;
}

function failure(status: number, code: string, message: string) {
  return secure(NextResponse.json({ ok: false, error: { code, message } }, { status }));
}

export async function GET(req: Request) {
  const denied = guardRequest(req, 'digitalocean-oauth-status', 60);
  if (denied) return secure(denied);

  const owner = readSession(req)?.address.toLowerCase() ?? null;
  if (!owner) return failure(403, 'OPERATOR_SESSION_REQUIRED', 'A Swarmy operator browser session is required.');

  try {
    const connected = await hasDigitalOceanOAuthConnection(owner);
    return secure(NextResponse.json({ ok: true, connected }));
  } catch {
    return failure(503, 'OAUTH_STATUS_UNAVAILABLE', 'The DigitalOcean connection status is temporarily unavailable.');
  }
}
