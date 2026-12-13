import { NextResponse } from 'next/server';
import {
  convexErrorResponse,
  oauthError,
  oauthRateLimited,
  oauthSession,
  sensitive,
} from '@/src/lib/oauth/http';
import { assertExtensionAdmin, getGatewayTarget } from '@/src/lib/swarmyServer';
import {
  listConnections,
  GatewayControlPlaneError,
} from '@/src/lib/gateway/digitalOceanControlPlane';

export const dynamic = 'force-dynamic';

/** Estado del gateway de la organización y sus conexiones (sin secretos). */
export async function GET(req: Request) {
  const session = oauthSession(req);
  if (!session) {
    return oauthError(401, 'SESSION_REQUIRED', 'Requiere una sesión con organización activa.');
  }
  if (oauthRateLimited(req, 'gateway-status', 60)) {
    return oauthError(429, 'RATE_LIMITED', 'Demasiadas consultas.');
  }

  try {
    await assertExtensionAdmin(session.organizationId, session.address);
  } catch (error) {
    return convexErrorResponse(error, 'FORBIDDEN');
  }

  const target = await getGatewayTarget(session.organizationId, 'digitalocean');
  if (!target || !target.enabled) {
    return sensitive(NextResponse.json({ ok: true, active: false, connections: [] }));
  }

  try {
    const connections = await listConnections({ actorId: target.actorId });
    return sensitive(
      NextResponse.json({
        ok: true,
        active: true,
        provider: 'digitalocean',
        actorId: target.actorId,
        endpointUrl: target.endpointUrl,
        connections: connections.map((connection) => ({
          id: connection.id,
          provider: connection.provider,
          status: connection.status,
        })),
      }),
    );
  } catch (error) {
    if (error instanceof GatewayControlPlaneError) {
      return oauthError(502, 'GATEWAY_STATUS_FAILED', 'No se pudo consultar el gateway.', { reason: error.code });
    }
    return oauthError(502, 'GATEWAY_STATUS_FAILED', 'No se pudo consultar el gateway.');
  }
}
