/**
 * Conexión de proveedores del gateway (servidor).
 *
 * Fuente única para Ajustes y para la acción del chat. Si la organización aún
 * no tiene endpoint, lo aprovisiona; si la conexión ya existe, la reanuda.
 */
import type { OrgRole } from '../sessionAuth.ts';
import { getGatewayTarget, upsertExtension, upsertGatewayTarget } from '../swarmyServer.ts';
import { discoverGatewayTools } from './digitalOceanGateway.ts';
import {
  createConnection,
  createEndpoint,
  findEndpointByName,
  getConnection,
  listConnections,
  listProviderCredentials,
  listReadOnlyCatalogTools,
  reconnectConnection,
  GatewayControlPlaneError,
} from './digitalOceanControlPlane.ts';
import { provisionGateway } from './provisioning.ts';
import { credentialCoversProvider, getIntegrationState } from '../integrations/status.ts';
import { oauthProviderConfigStatus } from '../oauth/config.ts';

export class IntegrationConnectionError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'IntegrationConnectionError';
    this.code = code;
    this.status = status;
  }
}

export type IntegrationConnectResult = {
  source: 'digitalocean' | 'google';
  provider: string;
  status: string;
  connectionId: string | null;
  connectUrl: string | null;
  verificationCode: string | null;
};

async function ensureDigitalOceanTarget(input: {
  organizationId: string;
  actorAddress: string;
}): Promise<{ endpointUrl: string; actorId: string }> {
  let target = await getGatewayTarget(input.organizationId, 'digitalocean');
  if (!target) {
    try {
      await provisionGateway({
      organizationId: input.organizationId,
      actorAddress: input.actorAddress,
      store: {
        getTarget: getGatewayTarget,
        upsertTarget: upsertGatewayTarget,
        upsertExtension,
      },
      control: {
        findEndpointByName: (name) => findEndpointByName(name),
        createEndpoint: (inputEndpoint) => createEndpoint(inputEndpoint),
        listReadOnlyCatalogTools: () => listReadOnlyCatalogTools(),
      },
        discover: (discovery) =>
          discoverGatewayTools({
            provider: discovery.provider,
            endpointUrl: discovery.endpointUrl,
            actorId: discovery.actorId,
            timeoutMs: 20_000,
          }),
      });
    } catch {
      throw new IntegrationConnectionError(
        'GATEWAY_PROVISION_FAILED',
        'No se pudo activar el gateway de la organización.',
        502,
      );
    }
    target = await getGatewayTarget(input.organizationId, 'digitalocean');
  }
  if (!target || !target.enabled) {
    throw new IntegrationConnectionError('GATEWAY_NOT_PROVISIONED', 'Activa primero la integración del gateway.', 409);
  }
  return target;
}

function activeResult(provider: string, connectionId: string): IntegrationConnectResult {
  return {
    source: 'digitalocean',
    provider,
    status: 'active',
    connectionId,
    connectUrl: null,
    verificationCode: null,
  };
}

/**
 * Reanuda una conexión existente (pending) o reinicia la autorización (expired/
 * revoked) pidiendo un enlace nuevo a DigitalOcean. Sin el `reconnect`, el
 * detalle de una conexión expirada no incluye `authorization`, así que la UI
 * no tenía enlace y había que entrar al panel de DigitalOcean a mano.
 */
export async function resumeDigitalOceanConnection(input: {
  provider: string;
  connection: { id: string; status: string };
}): Promise<IntegrationConnectResult> {
  const detail = await getConnection(input.connection.id).catch(() => null);
  let status = detail?.status ?? input.connection.status;
  if (status === 'active') return activeResult(input.provider, input.connection.id);

  let authorization = detail?.authorization ?? null;
  if (!authorization?.connectUrl) {
    const resumed = await reconnectConnection(input.connection.id).catch((error) => {
      if (error instanceof GatewayControlPlaneError) {
        throw new IntegrationConnectionError(
          'GATEWAY_RECONNECT_FAILED',
          'DigitalOcean no pudo reanudar la autorización de la conexión.',
          502,
        );
      }
      throw error;
    });
    status = resumed.connection.status;
    if (status === 'active') return activeResult(input.provider, input.connection.id);
    authorization = resumed.authorization;
  }

  if (!authorization?.connectUrl) {
    throw new IntegrationConnectionError(
      'GATEWAY_AUTH_LINK_UNAVAILABLE',
      'DigitalOcean no devolvió un enlace de autorización. Revisa la conexión en el panel de DigitalOcean.',
      502,
    );
  }
  return {
    source: 'digitalocean',
    provider: input.provider,
    status,
    connectionId: input.connection.id,
    connectUrl: authorization.connectUrl,
    verificationCode: authorization.verificationCode ?? null,
  };
}

export async function connectDigitalOceanProvider(input: {
  organizationId: string;
  actorAddress: string;
  provider: string;
}): Promise<IntegrationConnectResult> {
  const target = await ensureDigitalOceanTarget(input);

  const credentials = await listProviderCredentials().catch(() => []);
  const credential = credentials.find(
    (row) =>
      credentialCoversProvider(row.provider, input.provider) &&
      (row.status === 'PROVIDER_CREDENTIAL_STATUS_ACTIVE' || row.status === 'active'),
  );

  try {
    const created = await createConnection({
      provider: input.provider,
      actorId: target.actorId,
      ...(credential ? { credentialId: credential.id } : {}),
    });
    return {
      source: 'digitalocean',
      provider: input.provider,
      status: created.connection.status,
      connectionId: created.connection.id,
      connectUrl: created.authorization?.connectUrl ?? null,
      verificationCode: created.authorization?.verificationCode ?? null,
    };
  } catch (error) {
    if (error instanceof GatewayControlPlaneError && error.status === 409) {
      const connections = await listConnections({ actorId: target.actorId }).catch(() => []);
      const match = connections.find((row) => row.provider === input.provider) ?? null;
      if (!match) {
        return {
          source: 'digitalocean',
          provider: input.provider,
          status: 'pending',
          connectionId: null,
          connectUrl: null,
          verificationCode: null,
        };
      }
      return resumeDigitalOceanConnection({ provider: input.provider, connection: match });
    }
    if (error instanceof GatewayControlPlaneError) {
      if (/team OAuth client|oauth client/i.test(error.message)) {
        throw new IntegrationConnectionError(
          'PROVIDER_CREDENTIAL_REQUIRED',
          'Este proveedor requiere una OAuth app registrada por Avril en DigitalOcean.',
          409,
        );
      }
      if (/api key|api_key/i.test(error.message)) {
        throw new IntegrationConnectionError('PROVIDER_NEEDS_API_KEY', 'Este proveedor requiere una API key.', 400);
      }
      throw new IntegrationConnectionError('GATEWAY_CONNECTION_FAILED', 'DigitalOcean no pudo crear la conexión.', 502);
    }
    throw error;
  }
}

export async function connectGoogleProvider(input: {
  organizationId: string;
  actorAddress: string;
  provider: string;
  role: OrgRole;
}): Promise<IntegrationConnectResult> {
  if (input.provider && !oauthProviderConfigStatus('google').configured) {
    throw new IntegrationConnectionError(
      'GOOGLE_OAUTH_NOT_CONFIGURED',
      'Google Workspace directo no está configurado (falta GOOGLE_OAUTH_CLIENT_ID). Usa DigitalOcean para Gmail o configura la app OAuth de Google.',
      409,
    );
  }
  const state = await getIntegrationState({
    source: 'google',
    provider: input.provider,
    organizationId: input.organizationId,
    actorAddress: input.actorAddress,
    role: input.role,
  });
  if (state.status === 'connected') {
    return {
      source: 'google',
      provider: input.provider,
      status: 'active',
      connectionId: null,
      connectUrl: null,
      verificationCode: null,
    };
  }
  if (state.status === 'blocked') {
    throw new IntegrationConnectionError('INTEGRATION_BLOCKED', 'Google Workspace no está disponible.', 409);
  }
  return {
    source: 'google',
    provider: input.provider,
    status: 'pending',
    connectionId: null,
    connectUrl: '/api/oauth/google/start',
    verificationCode: null,
  };
}
