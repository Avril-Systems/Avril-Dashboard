/**
 * Estado unificado de integraciones (DigitalOcean Action Gateway y Google
 * Workspace MCP directo). Fuente de verdad para Ajustes, Chat, Office y Runs.
 *
 * No devuelve tokens ni IDs de conexión: solo proveedor, estado, scopes y
 * permisos calculados a partir del rol de la organización.
 */
import type { OrgRole } from '../sessionAuth.ts';
import { getGatewayTarget } from '../swarmyServer.ts';
import {
  getConnection as getDigitalOceanConnection,
  listConnections as listDigitalOceanConnections,
  listProviderCredentials,
  listProviders,
  type GatewayProviderInfo,
} from '../gateway/digitalOceanControlPlane.ts';
import { listConnections as listOAuthConnections } from '../oauth/convexStore.ts';
import { oauthProviderConfigStatus } from '../oauth/config.ts';
import {
  GOOGLE_MCP_SERVERS,
  getGoogleMcpServer,
  hasAllScopes,
  missingScopes,
} from '../../../convex/lib/googleWorkspace.ts';

export type IntegrationSource = 'digitalocean' | 'google';

const GOOGLE_CREDENTIAL_PROVIDERS = new Set([
  'gmail',
  'google-drive',
  'google-calendar',
  'google-docs',
  'google-sheets',
  'google-tasks',
]);

/** Un cliente OAuth de Google sirve para toda la familia Google del gateway. */
export function credentialCoversProvider(credentialProvider: string, provider: string): boolean {
  if (credentialProvider === provider) return true;
  return provider.startsWith('google-') && GOOGLE_CREDENTIAL_PROVIDERS.has(credentialProvider);
}
export type IntegrationConnectionStatus =
  | 'connected'
  | 'pending'
  | 'disconnected'
  | 'not_provisioned'
  | 'blocked'
  | 'expired';

export type IntegrationState = {
  source: IntegrationSource;
  provider: string;
  displayName: string;
  status: IntegrationConnectionStatus;
  scopes: string[];
  canConnect: boolean;
  canRequest: boolean;
  requiresRole: 'admin';
  reason?: string;
};

const PROVIDER_CACHE_TTL_MS = 10 * 60 * 1000;
let providerCache: { at: number; providers: GatewayProviderInfo[] } | null = null;

async function digitalOceanProviders(): Promise<GatewayProviderInfo[]> {
  if (providerCache && Date.now() - providerCache.at < PROVIDER_CACHE_TTL_MS) {
    return providerCache.providers;
  }
  const providers = await listProviders();
  providerCache = { at: Date.now(), providers };
  return providers;
}

export async function digitalOceanProviderInfo(provider: string): Promise<GatewayProviderInfo | null> {
  const providers = await digitalOceanProviders();
  return providers.find((row) => row.name === provider) ?? null;
}

function titleize(value: string): string {
  return value
    .split(/[-_.]/g)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function permissionsForRole(role: OrgRole): { canConnect: boolean; canRequest: boolean } {
  const canConnect = role === 'owner' || role === 'admin';
  return { canConnect, canRequest: role === 'operator' };
}

function mapDigitalOceanStatus(status: string): IntegrationConnectionStatus {
  if (status === 'active') return 'connected';
  if (status === 'pending') return 'pending';
  if (status === 'expired') return 'expired';
  if (status === 'revoked' || status === 'error') return 'blocked';
  return 'disconnected';
}

export async function getIntegrationState(input: {
  source: IntegrationSource;
  provider: string;
  organizationId: string;
  actorAddress: string;
  role: OrgRole;
}): Promise<IntegrationState> {
  const permissions = permissionsForRole(input.role);

  if (input.source === 'google') {
    const alias: Record<string, string> = {
      'google-drive': 'drive',
      'google-docs': 'docs',
      'google-sheets': 'sheets',
      'google-calendar': 'calendar',
      'google-tasks': 'tasks',
    };
    const normalizedProvider = alias[input.provider] ?? input.provider;
    const pack = getGoogleMcpServer(normalizedProvider);
    if (!pack) {
      return {
        source: 'google',
        provider: normalizedProvider,
        displayName: normalizedProvider,
        status: 'blocked',
        scopes: [],
        canConnect: false,
        canRequest: false,
        requiresRole: 'admin',
        reason: 'unknown_provider',
      };
    }
    const config = oauthProviderConfigStatus('google');
    if (!config.configured) {
      return {
        source: 'google',
        provider: normalizedProvider,
        displayName: pack.label,
        status: 'blocked',
        scopes: [...pack.scopes],
        canConnect: false,
        canRequest: false,
        requiresRole: 'admin',
        reason: `google_oauth_not_configured:${config.missing.join(',')}`,
      };
    }
    const rows = await listOAuthConnections(input.organizationId, input.actorAddress).catch(() => []);
    const row = rows.find((candidate) => candidate.provider === 'google');
    const active = row?.status === 'active';
    const scopesOk = active ? hasAllScopes(row?.scope ?? '', pack.scopes) : false;
    const status: IntegrationConnectionStatus = !active
      ? row?.status === 'reauth_required' || row?.status === 'error'
        ? 'blocked'
        : 'disconnected'
      : scopesOk
        ? 'connected'
        : 'disconnected';
    return {
      source: 'google',
      provider: normalizedProvider,
      displayName: pack.label,
      status,
      scopes: [...pack.scopes],
      canConnect: permissions.canConnect && status !== 'connected',
      canRequest: permissions.canRequest && status !== 'connected',
      requiresRole: 'admin',
      ...(active && !scopesOk
        ? { reason: `missing_scopes:${missingScopes(row?.scope ?? '', pack.scopes).join(',')}` }
        : {}),
    };
  }

  const info = await digitalOceanProviderInfo(input.provider);
  if (!info) {
    return {
      source: 'digitalocean',
      provider: input.provider,
      displayName: titleize(input.provider),
      status: 'blocked',
      scopes: [],
      canConnect: false,
      canRequest: false,
      requiresRole: 'admin',
      reason: 'unknown_provider',
    };
  }

  const target = await getGatewayTarget(input.organizationId, 'digitalocean');
  if (!target) {
    return {
      source: 'digitalocean',
      provider: input.provider,
      displayName: info.displayName,
      status: 'not_provisioned',
      scopes: info.scopes,
      canConnect: permissions.canConnect,
      canRequest: permissions.canRequest && !permissions.canConnect,
      requiresRole: 'admin',
      reason: 'gateway_not_provisioned',
    };
  }
  if (!target.enabled) {
    return {
      source: 'digitalocean',
      provider: input.provider,
      displayName: info.displayName,
      status: 'blocked',
      scopes: info.scopes,
      canConnect: false,
      canRequest: false,
      requiresRole: 'admin',
      reason: 'gateway_disabled',
    };
  }

  const connections = await listDigitalOceanConnections({ actorId: target.actorId }).catch(() => []);
  const connection = connections.find((row) => row.provider === input.provider);
  if (!connection) {
    const credentials = await listProviderCredentials().catch(() => []);
    const hasCredential = credentials.some(
      (credential) =>
        credentialCoversProvider(credential.provider, input.provider) &&
        (credential.status === 'PROVIDER_CREDENTIAL_STATUS_ACTIVE' || credential.status === 'active'),
    );
    const needsTeamOAuth =
      info.authTypes.includes('user_oauth_app') &&
      !info.authTypes.some((type) => type === 'oauth' || type === 'none' || type === 'shared_api_key');
    if (needsTeamOAuth && !hasCredential) {
      return {
        source: 'digitalocean',
        provider: input.provider,
        displayName: info.displayName,
        status: 'blocked',
        scopes: info.scopes,
        canConnect: false,
        canRequest: false,
        requiresRole: 'admin',
        reason: 'provider_credential_required',
      };
    }
  }
  let status = connection ? mapDigitalOceanStatus(connection.status) : 'disconnected';
  // El listado de DO puede ir con retraso tras autorizar; el detalle es autoritativo.
  if (connection && connection.status === 'pending') {
    const detail = await getDigitalOceanConnection(connection.id).catch(() => null);
    if (detail) status = mapDigitalOceanStatus(detail.status);
  }
  return {
    source: 'digitalocean',
    provider: input.provider,
    displayName: info.displayName,
    status,
    scopes: info.scopes,
    canConnect: permissions.canConnect && status !== 'connected',
    canRequest: permissions.canRequest && status !== 'connected',
    requiresRole: 'admin',
    ...(connection && status !== 'connected' ? { reason: `connection_${connection.status}` } : {}),
  };
}

const DEFAULT_DO_PROVIDERS = ['gmail', 'github', 'notion'] as const;

/** Catálogo compacto para el orquestador; no expone los 1,129 completos. */
export async function listIntegrationStates(input: {
  organizationId: string;
  actorAddress: string;
  role: OrgRole;
  query?: string;
}): Promise<IntegrationState[]> {
  const query = input.query?.trim().toLowerCase() ?? '';
  const states: IntegrationState[] = [];

  for (const pack of GOOGLE_MCP_SERVERS) {
    if (query && !pack.id.includes(query) && !pack.label.toLowerCase().includes(query)) continue;
    states.push(
      await getIntegrationState({
        source: 'google',
        provider: pack.id,
        organizationId: input.organizationId,
        actorAddress: input.actorAddress,
        role: input.role,
      }),
    );
  }

  const doProviders = new Set<string>(DEFAULT_DO_PROVIDERS);
  const target = await getGatewayTarget(input.organizationId, 'digitalocean').catch(() => null);
  if (target) {
    const connections = await listDigitalOceanConnections({ actorId: target.actorId }).catch(() => []);
    for (const connection of connections) doProviders.add(connection.provider);
  }
  if (query) {
    const match = await digitalOceanProviderInfo(query);
    if (match) doProviders.add(match.name);
  }

  for (const provider of doProviders) {
    if (query && !provider.includes(query)) continue;
    const state = await getIntegrationState({
      source: 'digitalocean',
      provider,
      organizationId: input.organizationId,
      actorAddress: input.actorAddress,
      role: input.role,
    });
    if (state.status !== 'blocked' || query) states.push(state);
  }

  return states.slice(0, 20);
}
