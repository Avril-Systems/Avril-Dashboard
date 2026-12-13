import { NextResponse } from 'next/server';
import { disconnectOAuthConnection } from '@/src/lib/oauth/runtime';
import { isOAuthProviderId } from '@/convex/lib/oauthProviders';
import {
  convexErrorResponse,
  oauthError,
  oauthRateLimited,
  oauthSession,
  providerFromParams,
  sensitive,
} from '@/src/lib/oauth/http';

export const dynamic = 'force-dynamic';

/**
 * Desconecta la cuenta de la organización.
 *
 * El rol admin se revalida en Convex antes de intentar la revocación remota.
 * `remoteGrantRevoked` solo es `true` si el proveedor confirmó la revocación;
 * el borrado local ocurre igualmente y se informa sin adornos.
 */
export async function POST(req: Request, { params }: { params: { provider: string } }) {
  const provider = providerFromParams(params);
  if (!provider || !isOAuthProviderId(provider)) {
    return oauthError(404, 'UNSUPPORTED_PROVIDER', 'Proveedor OAuth no soportado.');
  }
  const session = oauthSession(req);
  if (!session) {
    return oauthError(401, 'SESSION_REQUIRED', 'Requiere una sesión con organización activa.');
  }
  if (oauthRateLimited(req, `disconnect:${provider}`, 10)) {
    return oauthError(429, 'RATE_LIMITED', 'Demasiados intentos de desconexión.');
  }

  try {
    const result = await disconnectOAuthConnection({
      organizationId: session.organizationId,
      provider,
      actorAddress: session.address,
    });
    const response = NextResponse.json({
      ok: true,
      provider,
      deleted: result.deleted,
      remoteGrantRevoked: result.remoteRevoked,
    });
    return sensitive(response);
  } catch (error) {
    return convexErrorResponse(error, 'OAUTH_DISCONNECT_FAILED');
  }
}
