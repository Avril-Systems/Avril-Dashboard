/**
 * Cliente del control plane de DigitalOcean Action Gateway.
 *
 * Avril administra endpoints y conexiones con su token de servicio. Este módulo
 * no guarda secretos ni tokens de proveedor: solo IDs y metadatos.
 *
 * `fetchImpl` es inyectable para pruebas; en producción usa `fetch`.
 */

import { getGatewayServiceToken } from './digitalOceanGateway.ts';
import { GATEWAY_PACK_PROVIDERS } from '../../../convex/lib/gatewayProviders.ts';

const CONTROL_PLANE_BASE = 'https://api.digitalocean.com/v2/action-gateway';
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_TOOLS = 100;
const MAX_TOOLS_PER_PROVIDER = 20;

export class GatewayControlPlaneError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'GatewayControlPlaneError';
    this.status = status;
    this.code = code;
  }
}

export type GatewayEndpoint = {
  id: string;
  name: string;
  mcpUrl: string;
  actorId: string | null;
};

export type GatewayEndpointVersion = {
  id: string;
  versionNumber: number;
  actorId: string | null;
  mcpUrl: string;
  tools: string[];
  policy: { defaultAction: 'deny' | 'allow'; rules: Array<{ tool: string; action: 'allow' | 'deny' }> };
  preloadTools: string[];
};

export type GatewayProviderCredential = {
  id: string;
  provider: string;
  status: string;
};

export type GatewayProviderInfo = {
  name: string;
  displayName: string;
  authTypes: string[];
  scopes: string[];
  oauthSetupUrl: string | null;
};

export type GatewayConnection = {
  id: string;
  provider: string;
  userId: string;
  status: 'pending' | 'active' | 'expired' | string;
};

export type GatewayAuthorization = {
  status: string | null;
  connectUrl: string | null;
  verificationCode: string | null;
  authorizationUrl: string | null;
  state: string | null;
  expiresAt: string | null;
};

type FetchImpl = typeof fetch;

async function request(
  method: string,
  path: string,
  options: { body?: unknown; token?: string; fetchImpl?: FetchImpl } = {},
): Promise<Record<string, unknown>> {
  const token = options.token ?? getGatewayServiceToken();
  const fetchImpl = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetchImpl(`${CONTROL_PLANE_BASE}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      signal: controller.signal,
    });
    const text = await response.text();
    let json: Record<string, unknown> = {};
    if (text) {
      try {
        json = JSON.parse(text) as Record<string, unknown>;
      } catch {
        json = {};
      }
    }
    if (!response.ok) {
      const code = typeof json.id === 'string' ? json.id : `http_${response.status}`;
      const message = typeof json.message === 'string' ? json.message : 'DigitalOcean rechazó la operación.';
      throw new GatewayControlPlaneError(response.status, code, message);
    }
    return json;
  } catch (error) {
    if (error instanceof GatewayControlPlaneError) throw error;
    if ((error as { name?: string })?.name === 'AbortError') {
      throw new GatewayControlPlaneError(0, 'timeout', 'El control plane no respondió a tiempo.');
    }
    throw new GatewayControlPlaneError(0, 'unreachable', 'No se pudo contactar al control plane.');
  } finally {
    clearTimeout(timer);
  }
}

function toEndpoint(raw: unknown): GatewayEndpoint | null {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, unknown>;
  const id = typeof row.id === 'string' ? row.id : '';
  const name = typeof row.name === 'string' ? row.name : '';
  const mcpUrl = typeof row.mcp_url === 'string' ? row.mcp_url : '';
  const actorId = typeof row.actor_id === 'string' ? row.actor_id : null;
  if (!id || !name || !mcpUrl) return null;
  return { id, name, mcpUrl, actorId };
}

export async function listEndpoints(options: { token?: string; fetchImpl?: FetchImpl } = {}): Promise<GatewayEndpoint[]> {
  const endpoints: GatewayEndpoint[] = [];
  for (let page = 1; page <= 5; page += 1) {
    const json = await request('GET', `/endpoints?page=${page}&per_page=100`, options);
    const rows = Array.isArray(json.endpoints) ? json.endpoints : [];
    for (const row of rows) {
      const endpoint = toEndpoint(row);
      if (endpoint) endpoints.push(endpoint);
    }
    if (rows.length < 100) break;
  }
  return endpoints;
}

export async function findEndpointByName(
  name: string,
  options: { token?: string; fetchImpl?: FetchImpl } = {},
): Promise<GatewayEndpoint | null> {
  const endpoints = await listEndpoints(options);
  return endpoints.find((endpoint) => endpoint.name === name) ?? null;
}

export async function createEndpoint(input: {
  name: string;
  actorId: string;
  tools: string[];
  preloadTools: string[];
  policy: { defaultAction: 'deny' | 'allow'; rules: Array<{ tool: string; action: 'allow' | 'deny' }> };
  token?: string;
  fetchImpl?: FetchImpl;
}): Promise<GatewayEndpoint> {
  const json = await request('POST', '/endpoints', {
    token: input.token,
    fetchImpl: input.fetchImpl,
    body: {
      name: input.name,
      version: {
        actor_id: input.actorId,
        tools: input.tools,
        config: { preloadTools: input.preloadTools },
        policy: input.policy,
      },
    },
  });
  const endpoint = toEndpoint(json.endpoint ?? json);
  if (!endpoint) throw new GatewayControlPlaneError(0, 'invalid_response', 'El control plane no devolvió el endpoint.');
  return endpoint;
}

function toConnection(raw: unknown): GatewayConnection | null {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, unknown>;
  const id = typeof row.id === 'string' ? row.id : '';
  const provider = typeof row.provider === 'string' ? row.provider : '';
  const userId = typeof row.user_id === 'string' ? row.user_id : '';
  const status = typeof row.status === 'string' ? row.status : 'pending';
  if (!id || !provider) return null;
  return { id, provider, userId, status };
}

function toAuthorization(raw: unknown): GatewayAuthorization | null {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, unknown>;
  const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);
  return {
    status: text(row.status),
    connectUrl: text(row.connect_url),
    verificationCode: text(row.verification_code),
    authorizationUrl: text(row.authorization_url),
    state: text(row.state),
    expiresAt: text(row.expires_at),
  };
}

export async function listConnections(options: {
  actorId?: string;
  token?: string;
  fetchImpl?: FetchImpl;
} = {}): Promise<GatewayConnection[]> {
  const connections: GatewayConnection[] = [];
  for (let page = 1; page <= 5; page += 1) {
    const json = await request('GET', `/connections?page=${page}&per_page=100`, options);
    const rows = Array.isArray(json.connections) ? json.connections : [];
    for (const row of rows) {
      const connection = toConnection(row);
      if (connection && (!options.actorId || connection.userId === options.actorId)) {
        connections.push(connection);
      }
    }
    if (rows.length < 100) break;
  }
  return connections;
}

export async function listEndpointVersions(
  endpointId: string,
  options: { token?: string; fetchImpl?: FetchImpl } = {},
): Promise<GatewayEndpointVersion[]> {
  const json = await request('GET', `/endpoints/${encodeURIComponent(endpointId)}/versions?per_page=5`, options);
  const rows = Array.isArray(json.versions) ? json.versions : [];
  return rows.map((raw) => {
    const row = raw as Record<string, unknown>;
    const config = row.config && typeof row.config === 'object' ? (row.config as Record<string, unknown>) : {};
    const policy = row.policy && typeof row.policy === 'object' ? (row.policy as Record<string, unknown>) : {};
    return {
      id: typeof row.id === 'string' ? row.id : '',
      versionNumber: typeof row.version_number === 'number' ? row.version_number : 0,
      actorId: typeof row.actor_id === 'string' ? row.actor_id : null,
      mcpUrl: typeof row.mcp_url === 'string' ? row.mcp_url : '',
      tools: Array.isArray(row.tools) ? row.tools.filter((tool): tool is string => typeof tool === 'string') : [],
      policy: {
        defaultAction: policy.defaultAction === 'allow' ? 'allow' : 'deny',
        rules: Array.isArray(policy.rules)
          ? policy.rules
              .filter((rule): rule is Record<string, unknown> => Boolean(rule) && typeof rule === 'object')
              .map((rule) => ({
                tool: typeof rule.tool === 'string' ? rule.tool : '',
                action: (rule.action === 'allow' ? 'allow' : 'deny') as 'allow' | 'deny',
              }))
              .filter((rule) => rule.tool)
          : [],
      },
      preloadTools: Array.isArray(config.preloadTools)
        ? config.preloadTools.filter((tool): tool is string => typeof tool === 'string')
        : [],
    };
  });
}

export async function createEndpointVersion(
  endpointId: string,
  input: {
    actorId: string;
    tools: string[];
    preloadTools: string[];
    policy: { defaultAction: 'deny' | 'allow'; rules: Array<{ tool: string; action: 'allow' | 'deny' }> };
    token?: string;
    fetchImpl?: FetchImpl;
  },
): Promise<GatewayEndpointVersion> {
  const json = await request('POST', `/endpoints/${encodeURIComponent(endpointId)}/versions`, {
    token: input.token,
    fetchImpl: input.fetchImpl,
    body: {
      actor_id: input.actorId,
      tools: input.tools,
      config: { preloadTools: input.preloadTools },
      policy: input.policy,
    },
  });
  const raw = (json.version ?? json) as Record<string, unknown>;
  const config = raw.config && typeof raw.config === 'object' ? (raw.config as Record<string, unknown>) : {};
  const policy = raw.policy && typeof raw.policy === 'object' ? (raw.policy as Record<string, unknown>) : {};
  return {
    id: typeof raw.id === 'string' ? raw.id : '',
    versionNumber: typeof raw.version_number === 'number' ? raw.version_number : 0,
    actorId: typeof raw.actor_id === 'string' ? raw.actor_id : null,
    mcpUrl: typeof raw.mcp_url === 'string' ? raw.mcp_url : '',
    tools: Array.isArray(raw.tools) ? raw.tools.filter((tool): tool is string => typeof tool === 'string') : [],
    policy: {
      defaultAction: policy.defaultAction === 'allow' ? 'allow' : 'deny',
      rules: Array.isArray(policy.rules)
        ? policy.rules
            .filter((rule): rule is Record<string, unknown> => Boolean(rule) && typeof rule === 'object')
            .map((rule) => ({
              tool: typeof rule.tool === 'string' ? rule.tool : '',
              action: (rule.action === 'allow' ? 'allow' : 'deny') as 'allow' | 'deny',
            }))
            .filter((rule) => rule.tool)
        : [],
    },
    preloadTools: Array.isArray(config.preloadTools)
      ? config.preloadTools.filter((tool): tool is string => typeof tool === 'string')
      : [],
  };
}

export async function createConnection(input: {
  provider: string;
  actorId: string;
  scopes?: string[];
  credentialId?: string;
  token?: string;
  fetchImpl?: FetchImpl;
}): Promise<{
  connection: GatewayConnection;
  authorization: GatewayAuthorization | null;
}> {
  const json = await request('POST', '/connections', {
    token: input.token,
    fetchImpl: input.fetchImpl,
    body: {
      provider: input.provider,
      user_id: input.actorId,
      ...(input.scopes?.length ? { scopes: input.scopes } : {}),
      ...(input.credentialId
        ? { credential: { team_credential: { credential_id: input.credentialId } } }
        : {}),
    },
  });
  const connection = toConnection(json.connection);
  if (!connection) throw new GatewayControlPlaneError(0, 'invalid_response', 'El control plane no devolvió la conexión.');
  return { connection, authorization: toAuthorization(json.authorization) };
}

export async function getConnection(
  connectionId: string,
  options: { token?: string; fetchImpl?: FetchImpl } = {},
): Promise<(GatewayConnection & { authorization: GatewayAuthorization | null }) | null> {
  const json = await request('GET', `/connections/${encodeURIComponent(connectionId)}`, options);
  const connection = toConnection(json.connection ?? json);
  if (!connection) return null;
  return {
    ...connection,
    authorization: toAuthorization(json.authorization),
  };
}

/**
 * El listado de conexiones de DigitalOcean puede ir con retraso tras completar
 * el consentimiento (`pending` en el listado, `active` en el detalle). Para
 * cualquier estado distinto de `active`, el detalle es la fuente autoritativa.
 */
export async function refreshConnectionStatus(
  connection: GatewayConnection,
  options: { token?: string; fetchImpl?: FetchImpl } = {},
): Promise<GatewayConnection> {
  if (connection.status === 'active') return connection;
  const detail = await getConnection(connection.id, options).catch(() => null);
  return detail ? { ...connection, status: detail.status } : connection;
}

/**
 * Reanuda una autorización pendiente o reinicia una expirada/revocada.
 * DigitalOcean devuelve un `connect_url` nuevo y un `verification_code` nuevo;
 * sin esta llamada el detalle de una conexión expirada no trae enlace.
 */
export async function reconnectConnection(
  connectionId: string,
  options: { token?: string; fetchImpl?: FetchImpl } = {},
): Promise<{ connection: GatewayConnection; authorization: GatewayAuthorization | null }> {
  const json = await request('POST', `/connections/${encodeURIComponent(connectionId)}/reconnect`, {
    ...options,
    body: {},
  });
  const connection = toConnection(json.connection ?? json);
  if (!connection) throw new GatewayControlPlaneError(0, 'invalid_response', 'El control plane no devolvió la conexión.');
  return { connection, authorization: toAuthorization(json.authorization) };
}

export async function deleteConnection(
  connectionId: string,
  options: { token?: string; fetchImpl?: FetchImpl } = {},
): Promise<void> {
  await request('DELETE', `/connections/${encodeURIComponent(connectionId)}`, options);
}

/**
 * Tools read-only del catálogo para los packs configurados. Fail-closed: sin
 * `readOnlyHint: true` no se selecciona.
 */
export async function listReadOnlyCatalogTools(options: {
  providers?: readonly string[];
  token?: string;
  fetchImpl?: FetchImpl;
} = {}): Promise<Array<{ name: string; provider: string }>> {
  const providers = options.providers ?? GATEWAY_PACK_PROVIDERS;
  const selected: Array<{ name: string; provider: string }> = [];
  const seen = new Set<string>();
  for (const provider of providers) {
    for (let page = 1; page <= 3; page += 1) {
      let json: Record<string, unknown>;
      try {
        json = await request(
          'GET',
          `/tools?toolkit_id=${encodeURIComponent(provider)}&page=${page}&per_page=100`,
          options,
        );
      } catch (error) {
        if (error instanceof GatewayControlPlaneError && error.status === 404) break;
        throw error;
      }
      const definitions = Array.isArray(json.definitions) ? json.definitions : [];
      let providerCount = 0;
      for (const raw of definitions) {
        if (providerCount >= MAX_TOOLS_PER_PROVIDER) break;
        if (!raw || typeof raw !== 'object') continue;
        const tool = raw as Record<string, unknown>;
        const name = typeof tool.name === 'string' ? tool.name : '';
        const toolSlug = typeof tool.toolSlug === 'string' ? tool.toolSlug.trim() : '';
        const slug = toolSlug || name;
        const annotations = tool.annotations && typeof tool.annotations === 'object'
          ? (tool.annotations as Record<string, unknown>)
          : {};
        if (!slug || seen.has(slug)) continue;
        if (annotations.readOnlyHint !== true || annotations.destructiveHint === true) continue;
        seen.add(slug);
        selected.push({ name: slug, provider });
        providerCount += 1;
        if (selected.length >= MAX_TOOLS) return selected;
      }
      if (definitions.length < 100) break;
    }
  }
  return selected;
}

/** Política deny + allow explícito para lecturas y búsqueda. */
export function buildGatewayPolicy(tools: string[]): {
  defaultAction: 'deny';
  rules: Array<{ tool: string; action: 'allow' | 'deny' }>;
} {
  return {
    defaultAction: 'deny',
    rules: [
      { tool: 'action_search', action: 'allow' },
      ...tools.map((tool) => ({ tool, action: 'allow' as const })),
      { tool: 'action_invoke', action: 'deny' },
      { tool: 'action_code', action: 'deny' },
    ],
  };
}

/** Credenciales de proveedor registradas por el equipo (sin secretos). */
export async function listProviderCredentials(options: {
  token?: string;
  fetchImpl?: FetchImpl;
} = {}): Promise<GatewayProviderCredential[]> {
  const json = await request('GET', '/provider-credentials?per_page=100', options);
  const rows = Array.isArray(json.credentials) ? json.credentials : [];
  return rows
    .map((raw) => {
      if (!raw || typeof raw !== 'object') return null;
      const row = raw as Record<string, unknown>;
      const id = typeof row.id === 'string' ? row.id : '';
      const provider = typeof row.provider === 'string' ? row.provider : '';
      const status = typeof row.status === 'string' ? row.status : '';
      if (!id || !provider) return null;
      return { id, provider, status };
    })
    .filter((row): row is GatewayProviderCredential => row !== null);
}

/** Catálogo de proveedores activos (1,129 en el equipo actual). */
export async function listProviders(options: {
  token?: string;
  fetchImpl?: FetchImpl;
} = {}): Promise<GatewayProviderInfo[]> {
  const json = await request('GET', '/tools/providers', options);
  const rows = Array.isArray(json.providers) ? json.providers : [];
  return rows
    .map((raw) => {
      if (!raw || typeof raw !== 'object') return null;
      const row = raw as Record<string, unknown>;
      const name = typeof row.name === 'string' ? row.name : '';
      if (!name) return null;
      const displayName = typeof row.display_name === 'string' && row.display_name ? row.display_name : name;
      const authTypes = Array.isArray(row.auth_types)
        ? row.auth_types.filter((value): value is string => typeof value === 'string')
        : [];
      const oauthSetupUrl = typeof row.oauth_client_setup_url === 'string' && row.oauth_client_setup_url
        ? row.oauth_client_setup_url
        : null;
      const rawScopes = Array.isArray(row.default_scopes)
        ? row.default_scopes
        : Array.isArray(row.scopes)
          ? row.scopes
          : [];
      const scopes = rawScopes.filter((value): value is string => typeof value === 'string').slice(0, 20);
      return { name, displayName, authTypes, scopes, oauthSetupUrl };
    })
    .filter((row): row is GatewayProviderInfo => row !== null);
}

/** Reglas de conexión: qué proveedor puede conectarse con la infraestructura actual. */
export function providerAvailability(
  provider: GatewayProviderInfo,
  credentialProviders: ReadonlySet<string>,
): { connectable: boolean; reason: string } {
  const types = provider.authTypes;
  if (types.includes('oauth') || types.includes('none') || types.includes('shared_api_key')) {
    return { connectable: true, reason: '' };
  }
  if (types.includes('user_oauth_app')) {
    return credentialProviders.has(provider.name)
      ? { connectable: true, reason: '' }
      : { connectable: false, reason: 'requires_team_oauth_client' };
  }
  if (types.includes('user_token')) {
    return { connectable: false, reason: 'requires_user_token' };
  }
  return { connectable: false, reason: 'unavailable' };
}
