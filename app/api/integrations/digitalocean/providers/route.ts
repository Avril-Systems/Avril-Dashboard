import { NextResponse } from 'next/server';
import {
  convexErrorResponse,
  oauthError,
  oauthRateLimited,
  oauthSession,
  sensitive,
} from '@/src/lib/oauth/http';
import { assertExtensionAdmin } from '@/src/lib/swarmyServer';
import {
  listProviderCredentials,
  listProviders,
  providerAvailability,
  GatewayControlPlaneError,
  type GatewayProviderInfo,
} from '@/src/lib/gateway/digitalOceanControlPlane';

export const dynamic = 'force-dynamic';

const CACHE_TTL_MS = 10 * 60 * 1000;
let cache: { at: number; providers: GatewayProviderInfo[] } | null = null;

async function providersWithCache(): Promise<GatewayProviderInfo[]> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.providers;
  const providers = await listProviders();
  cache = { at: Date.now(), providers };
  return providers;
}

/** Catálogo de proveedores conectables (1,129) con disponibilidad real. */
export async function GET(req: Request) {
  const session = oauthSession(req);
  if (!session) {
    return oauthError(401, 'SESSION_REQUIRED', 'Requiere una sesión con organización activa.');
  }
  if (oauthRateLimited(req, 'gateway-providers', 30)) {
    return oauthError(429, 'RATE_LIMITED', 'Demasiadas consultas al catálogo.');
  }

  try {
    await assertExtensionAdmin(session.organizationId, session.address);
  } catch (error) {
    return convexErrorResponse(error, 'FORBIDDEN');
  }

  try {
    const [providers, credentials] = await Promise.all([providersWithCache(), listProviderCredentials()]);
    const credentialProviders = new Set(
      credentials.filter((credential) => credential.status === 'PROVIDER_CREDENTIAL_STATUS_ACTIVE' || credential.status === 'active').map((credential) => credential.provider),
    );
    const mapped = providers.map((provider) => {
      const availability = providerAvailability(provider, credentialProviders);
      return {
        name: provider.name,
        displayName: provider.displayName,
        authTypes: provider.authTypes,
        connectable: availability.connectable,
        reason: availability.reason,
        ...(provider.oauthSetupUrl ? { oauthSetupUrl: provider.oauthSetupUrl } : {}),
      };
    });
    return sensitive(
      NextResponse.json({
        ok: true,
        total: mapped.length,
        connectable: mapped.filter((provider) => provider.connectable).length,
        providers: mapped,
      }),
    );
  } catch (error) {
    if (error instanceof GatewayControlPlaneError) {
      return oauthError(502, 'GATEWAY_CATALOG_FAILED', 'No se pudo cargar el catálogo.', { reason: error.code });
    }
    return oauthError(502, 'GATEWAY_CATALOG_FAILED', 'No se pudo cargar el catálogo.');
  }
}
