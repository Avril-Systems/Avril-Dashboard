import { NextResponse } from 'next/server';
import { listConnections } from '@/src/lib/oauth/convexStore';
import { oauthProviderConfigStatus } from '@/src/lib/oauth/config';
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

/** Estado de la conexión de la organización. Nunca devuelve tokens. */
export async function GET(req: Request, { params }: { params: { provider: string } }) {
  const provider = providerFromParams(params);
  if (!provider || !isOAuthProviderId(provider)) {
    return oauthError(404, 'UNSUPPORTED_PROVIDER', 'Proveedor OAuth no soportado.');
  }
  const session = oauthSession(req);
  if (!session) {
    return oauthError(401, 'SESSION_REQUIRED', 'Requiere una sesión con organización activa.');
  }
  if (oauthRateLimited(req, `status:${provider}`, 60)) {
    return oauthError(429, 'RATE_LIMITED', 'Demasiadas consultas de estado.');
  }

  try {
    const rows = await listConnections(session.organizationId, session.address);
    const row = rows.find((candidate) => candidate.provider === provider);
    return sensitive(
      NextResponse.json({
        ok: true,
        provider,
        connected: Boolean(row && row.status === 'active'),
        status: row?.status ?? 'disconnected',
        accountLabel: row?.accountLabel ?? null,
        scope: row?.scope ?? null,
        endpointUrl: row?.endpointUrl ?? null,
        expiresAt: row?.expiresAt ?? null,
        lastError: row?.lastError ?? null,
        ...oauthProviderConfigStatus(provider),
      }),
    );
  } catch (error) {
    return convexErrorResponse(error, 'OAUTH_STATUS_FAILED');
  }
}
