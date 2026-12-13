import { NextResponse } from 'next/server';
import {
  convexErrorResponse,
  oauthError,
  oauthRateLimited,
  oauthSession,
  sensitive,
} from '@/src/lib/oauth/http';
import {
  assertExtensionAdmin,
  getGatewayTarget,
  upsertExtension,
  upsertGatewayTarget,
} from '@/src/lib/swarmyServer';
import { discoverGatewayTools } from '@/src/lib/gateway/digitalOceanGateway';
import {
  createEndpoint,
  findEndpointByName,
  listReadOnlyCatalogTools,
  GatewayControlPlaneError,
} from '@/src/lib/gateway/digitalOceanControlPlane';
import { GatewayProvisionError, provisionGateway } from '@/src/lib/gateway/provisioning';

export const dynamic = 'force-dynamic';

/**
 * Activa DigitalOcean Action Gateway para la organización.
 *
 * El actor y el endpoint se derivan del `organizationId`; el cliente no los
 * envía. Idempotente: si ya hay target, no crea recursos.
 */
export async function POST(req: Request) {
  const session = oauthSession(req);
  if (!session) {
    return oauthError(401, 'SESSION_REQUIRED', 'Requiere una sesión con organización activa.');
  }
  if (oauthRateLimited(req, 'gateway-provision', 10)) {
    return oauthError(429, 'RATE_LIMITED', 'Demasiados intentos de aprovisionamiento.');
  }

  try {
    await assertExtensionAdmin(session.organizationId, session.address);
  } catch (error) {
    return convexErrorResponse(error, 'FORBIDDEN');
  }

  try {
    const result = await provisionGateway({
      organizationId: session.organizationId,
      actorAddress: session.address,
      store: {
        getTarget: getGatewayTarget,
        upsertTarget: upsertGatewayTarget,
        upsertExtension,
      },
      control: {
        findEndpointByName: (name) => findEndpointByName(name),
        createEndpoint: (input) => createEndpoint(input),
        listReadOnlyCatalogTools: () => listReadOnlyCatalogTools(),
      },
      discover: (input) =>
        discoverGatewayTools({
          provider: input.provider,
          endpointUrl: input.endpointUrl,
          actorId: input.actorId,
          timeoutMs: 20_000,
        }),
    });
    return sensitive(
      NextResponse.json({
        ok: true,
        ...result,
        note: 'Integración activa. Solo se habilitaron tools read-only; action_invoke y action_code están denegados.',
      }),
    );
  } catch (error) {
    if (error instanceof GatewayProvisionError) {
      const status = error.code === 'endpoint_actor_mismatch' ? 409 : 422;
      return oauthError(status, error.code.toUpperCase(), error.message);
    }
    if (error instanceof GatewayControlPlaneError) {
      const status = error.code === 'endpoint_limit_exceeded' ? 429 : error.code === 'endpoint_name_taken' ? 409 : 502;
      return oauthError(status, 'GATEWAY_PROVISION_FAILED', 'DigitalOcean no pudo aprovisionar el endpoint.', {
        reason: error.code,
      });
    }
    return oauthError(502, 'GATEWAY_PROVISION_FAILED', 'No se pudo activar la integración.');
  }
}
