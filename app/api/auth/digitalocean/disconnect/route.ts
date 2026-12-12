import { NextResponse } from 'next/server';
import { guardRequest } from '@/src/lib/swarmyServer';
import { readSession } from '@/src/lib/sessionAuth';
import { disconnectDigitalOceanOAuth } from '@/src/lib/digitalOceanOAuthStore';

export const dynamic = 'force-dynamic';

function secure(response: Response) {
  response.headers.set('Cache-Control', 'no-store');
  response.headers.set('Referrer-Policy', 'no-referrer');
  return response;
}

export async function DELETE(req: Request) {
  const fetchSite = req.headers.get('sec-fetch-site');
  const origin = req.headers.get('origin');
  try {
    if (fetchSite === 'cross-site' || (origin && new URL(origin).origin !== new URL(req.url).origin)) {
      return secure(NextResponse.json({ ok: false, error: { code: 'CROSS_SITE_REQUEST' } }, { status: 403 }));
    }
  } catch {
    return secure(NextResponse.json({ ok: false, error: { code: 'CROSS_SITE_REQUEST' } }, { status: 403 }));
  }
  const denied = guardRequest(req, 'digitalocean-oauth-disconnect', 10);
  if (denied) return secure(denied);
  const owner = readSession(req)?.address.toLowerCase() ?? null;
  if (!owner) return secure(NextResponse.json({ ok: false, error: { code: 'OPERATOR_SESSION_REQUIRED' } }, { status: 403 }));
  try {
    const removed = await disconnectDigitalOceanOAuth(owner);
    return secure(NextResponse.json({ ok: true, connected: false, removed, remoteGrantRevoked: false }));
  } catch {
    return secure(NextResponse.json({ ok: false, error: { code: 'OAUTH_DISCONNECT_UNAVAILABLE' } }, { status: 503 }));
  }
}
