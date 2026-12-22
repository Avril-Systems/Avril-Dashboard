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
  createConnection,
  deleteConnection,
  getConnection,
  listConnections,
  listProviderCredentials,
  GatewayControlPlaneError,
} from '@/src/lib/gateway/digitalOceanControlPlane';
import { resumeDigitalOceanConnection, IntegrationConnectionError } from '@/src/lib/gateway/connection';
import { credentialCoversProvider } from '@/src/lib/integrations/status';

export const dynamic = 'force-dynamic';

const PROVIDER_PATTERN = /^[a-z0-9][a-z0-9-]{1,63}$/;

async function adminContext(req: Request) {
  const session = oauthSession(req);
  if (!session) return { error: oauthError(401, 'SESSION_REQUIRED', 'Requiere una sesión con organización activa.') };
  if (oauthRateLimited(req, 'gateway-connections', 20)) {
    return { error: oauthError(429, 'RATE_LIMITED', 'Demasiadas operaciones de conexión.') };
  }
  try {
    await assertExtensionAdmin(session.organizationId, session.address);
  } catch (error) {
    return { error: convexErrorResponse(error, 'FORBIDDEN') };
  }
  const target = await getGatewayTarget(session.organizationId, 'digitalocean');
  if (!target || !target.enabled) {
    return {
      error: oauthError(409, 'GATEWAY_NOT_PROVISIONED', 'Activa primero la integración del gateway.'),
    };
  }
  return { session, target };
}

/**
 * Crea una conexión de proveedor para el actor autorizado de la organización.
 * Devuelve el enlace y el código de verificación una sola vez; no se guardan.
 */
export async function POST(req: Request) {
  const context = await adminContext(req);
  if ('error' in context) return context.error;

  let body: { provider?: string; scopes?: unknown };
  try {
    body = (await req.json()) as { provider?: string; scopes?: unknown };
  } catch {
    return oauthError(400, 'BAD_REQUEST', 'JSON inválido.');
  }
  const provider = body.provider?.trim() ?? '';
  if (!PROVIDER_PATTERN.test(provider)) {
    return oauthError(400, 'INVALID_PROVIDER', 'Proveedor inválido.');
  }
  const scopes = Array.isArray(body.scopes)
    ? body.scopes.filter((scope): scope is string => typeof scope === 'string' && scope.length <= 80).slice(0, 20)
    : undefined;

  try {
    const credentials = await listProviderCredentials().catch(() => []);
    const credential = credentials.find(
      (row) =>
        credentialCoversProvider(row.provider, provider) &&
        (row.status === 'PROVIDER_CREDENTIAL_STATUS_ACTIVE' || row.status === 'active'),
    );
    const created = await createConnection({
      provider,
      actorId: context.target.actorId,
      ...(scopes?.length ? { scopes } : {}),
      ...(credential ? { credentialId: credential.id } : {}),
    });
    return sensitive(
      NextResponse.json({
        ok: true,
        connectionId: created.connection.id,
        provider: created.connection.provider,
        status: created.connection.status,
        connectUrl: created.authorization?.connectUrl ?? null,
        verificationCode: created.authorization?.verificationCode ?? null,
      }),
    );
  } catch (error) {
    if (error instanceof GatewayControlPlaneError && error.status === 409) {
      const existing = await listConnections({
        actorId: context.target.actorId,
      }).catch(() => []);
      const match = existing.find((connection) => connection.provider === provider);
      if (!match) {
        return sensitive(
          NextResponse.json({
            ok: true,
            existing: true,
            connectionId: null,
            provider,
            status: 'pending',
            connectUrl: null,
            verificationCode: null,
          }),
        );
      }
      try {
        const resumed = await resumeDigitalOceanConnection({ provider, connection: match });
        return sensitive(
          NextResponse.json({
            ok: true,
            existing: true,
            connectionId: resumed.connectionId,
            provider,
            status: resumed.status,
            connectUrl: resumed.connectUrl,
            verificationCode: resumed.verificationCode,
          }),
        );
      } catch (resumeError) {
        if (resumeError instanceof IntegrationConnectionError) {
          return oauthError(resumeError.status, resumeError.code, resumeError.message);
        }
        return oauthError(502, 'GATEWAY_RECONNECT_FAILED', 'No se pudo reanudar la autorización.');
      }
    }
    if (error instanceof GatewayControlPlaneError) {
      const missingClient = /team OAuth client|oauth client/i.test(error.message);
      const needsKey = /api key|api_key/i.test(error.message);
      if (missingClient) {
        return oauthError(
          409,
          'PROVIDER_CREDENTIAL_REQUIRED',
          'Este proveedor requiere una OAuth app registrada por Avril en DigitalOcean (credencial del equipo).',
        );
      }
      if (needsKey) {
        return oauthError(400, 'PROVIDER_NEEDS_API_KEY', 'Este proveedor requiere una API key; aún no está soportado.');
      }
      return oauthError(502, 'GATEWAY_CONNECTION_FAILED', 'DigitalOcean no pudo crear la conexión.', {
        reason: error.code,
      });
    }
    return oauthError(502, 'GATEWAY_CONNECTION_FAILED', 'No se pudo crear la conexión.');
  }
}

/** Desconecta una o todas las conexiones del proveedor para el actor autorizado. */
export async function DELETE(req: Request) {
  const context = await adminContext(req);
  if ('error' in context) return context.error;

  const url = new URL(req.url);
  const provider = url.searchParams.get('provider')?.trim() ?? '';
  const connectionId = url.searchParams.get('connectionId')?.trim() ?? '';
  if (!PROVIDER_PATTERN.test(provider)) {
    return oauthError(400, 'INVALID_PROVIDER', 'Proveedor inválido.');
  }

  try {
    if (connectionId) {
      const connection = await getConnection(connectionId);
      if (!connection || connection.userId !== context.target.actorId || connection.provider !== provider) {
        return oauthError(404, 'CONNECTION_NOT_FOUND', 'La conexión no pertenece a esta organización.');
      }
      await deleteConnection(connectionId);
      return sensitive(NextResponse.json({ ok: true, deleted: 1, provider }));
    }

    const matches = await listConnections({ actorId: context.target.actorId });
    const own = matches.filter((connection) => connection.provider === provider);
    for (const connection of own) await deleteConnection(connection.id);
    return sensitive(NextResponse.json({ ok: true, deleted: own.length, provider }));
  } catch (error) {
    if (error instanceof GatewayControlPlaneError) {
      return oauthError(502, 'GATEWAY_DISCONNECT_FAILED', 'DigitalOcean no pudo eliminar la conexión.', {
        reason: error.code,
      });
    }
    return oauthError(502, 'GATEWAY_DISCONNECT_FAILED', 'No se pudo desconectar.');
  }
}
