/**
 * Registro de proveedores OAuth soportados.
 *
 * Módulo puro (sin Convex ni red) para que lo compartan las funciones de
 * `convex/oauth.ts`, las rutas de `app/api/oauth/*`, el worker y las pruebas.
 *
 * Añadir un proveedor = añadir una entrada aquí. El resto del flujo (state,
 * PKCE, cifrado, conexión por organización, descubrimiento e invocación) es
 * genérico y no cambia.
 *
 * Un proveedor puede exponer uno o varios MCP servers:
 * - DigitalOcean Action Gateway: un endpoint configurable en su host.
 * - Google Workspace: seis endpoints oficiales de Google (`/mcp/v1self`).
 */

import {
  GOOGLE_MCP_SERVERS,
  GOOGLE_OAUTH_AUTHORIZATION_PARAMS,
  GOOGLE_OAUTH_SCOPES,
} from './googleWorkspace.ts';

export type OAuthMcpServer = {
  id: string;
  label: string;
  endpointUrl: string;
  /** Scopes necesarios para este server; si falta, se omite en descubrimiento. */
  scopes?: readonly string[];
  /** Allowlist curada de tools read-only; vacío/undefined = usar anotaciones. */
  readOnlyTools?: readonly string[];
};

export type OAuthProvider = {
  id: string;
  label: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  revocationEndpoint: string | null;
  /** Scopes mínimos que se solicitan en el consentimiento. */
  scopes: readonly string[];
  /** URL MCP por defecto si el administrador no configura una específica. */
  defaultEndpointUrl: string;
  /**
   * Hosts a los que se permite enviar el token. Sin esto, un endpoint mal
   * configurado podría exfiltrar el bearer a un tercero.
   */
  endpointHosts: readonly string[];
  /** `exact` exige uno de `mcpServers`; `host` acepta cualquier ruta del host. */
  endpointPolicy: 'exact' | 'host';
  /** Servidores MCP expuestos por el proveedor. */
  mcpServers: readonly OAuthMcpServer[];
  /** Parámetros extra del authorization endpoint (p. ej. access_type=offline). */
  authorizationParams?: Readonly<Record<string, string>>;
  /** Cómo interpretar la identidad de la cuenta en la respuesta de tokens. */
  accountKind?: 'digitalocean' | 'google';
  /** Si el proveedor revoca refresh token (Google) en lugar del access token. */
  revokeRefreshToken?: boolean;
  /** Método PKCE exigido por el proveedor. */
  pkceMethod: 'S256';
};

export const OAUTH_PROVIDERS = {
  digitalocean: {
    id: 'digitalocean',
    label: 'DigitalOcean Action Gateway',
    authorizationEndpoint: 'https://cloud.digitalocean.com/v1/oauth/authorize',
    tokenEndpoint: 'https://cloud.digitalocean.com/v1/oauth/token',
    revocationEndpoint: 'https://cloud.digitalocean.com/v1/oauth/revoke',
    scopes: ['action_gateway:execute'],
    defaultEndpointUrl: 'https://actions.do-ai.run/mcp',
    endpointHosts: ['actions.do-ai.run'],
    endpointPolicy: 'host',
    mcpServers: [
      {
        id: 'default',
        label: 'Action Gateway',
        endpointUrl: 'https://actions.do-ai.run/mcp',
      },
    ],
    accountKind: 'digitalocean',
    revokeRefreshToken: false,
    pkceMethod: 'S256',
  },
  google: {
    id: 'google',
    label: 'Google Workspace',
    authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenEndpoint: 'https://oauth2.googleapis.com/token',
    revocationEndpoint: 'https://oauth2.googleapis.com/revoke',
    scopes: GOOGLE_OAUTH_SCOPES,
    defaultEndpointUrl: GOOGLE_MCP_SERVERS[0].endpointUrl,
    endpointHosts: GOOGLE_MCP_SERVERS.map((server) => new URL(server.endpointUrl).hostname.toLowerCase()),
    endpointPolicy: 'exact',
    mcpServers: GOOGLE_MCP_SERVERS.map((server) => ({
      id: server.id,
      label: server.label,
      endpointUrl: server.endpointUrl,
      scopes: server.scopes,
      readOnlyTools: server.readOnlyTools,
    })),
    authorizationParams: GOOGLE_OAUTH_AUTHORIZATION_PARAMS,
    accountKind: 'google',
    revokeRefreshToken: true,
    pkceMethod: 'S256',
  },
} as const satisfies Record<string, OAuthProvider>;

export type OAuthProviderId = keyof typeof OAUTH_PROVIDERS;

const PROVIDER_IDS = Object.keys(OAUTH_PROVIDERS) as OAuthProviderId[];

export function isOAuthProviderId(value: unknown): value is OAuthProviderId {
  return typeof value === 'string' && (PROVIDER_IDS as string[]).includes(value);
}

export function getOAuthProvider(id: string): OAuthProvider {
  if (!isOAuthProviderId(id)) throw new Error(`unsupported_oauth_provider:${id}`);
  return OAUTH_PROVIDERS[id] as OAuthProvider;
}

export function listOAuthProviders(): OAuthProvider[] {
  return PROVIDER_IDS.map((id) => OAUTH_PROVIDERS[id] as OAuthProvider);
}

export function getProviderMcpServers(id: string): readonly OAuthMcpServer[] {
  return getOAuthProvider(id).mcpServers;
}

export function getProviderMcpServer(id: string, serverId: string): OAuthMcpServer | null {
  return getOAuthProvider(id).mcpServers.find((server) => server.id === serverId) ?? null;
}

function normalizeHttpsEndpoint(raw: unknown): { url: URL; normalized: string } | null {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  if (url.search || url.hash) return null;
  const path = url.pathname.replace(/\/+$/, '');
  return {
    url,
    normalized: `https://${url.host.toLowerCase()}${path}`,
  };
}

/**
 * Valida que el endpoint MCP pertenezca al proveedor.
 *
 * - `exact`: solo los endpoints declarados en `mcpServers` (Google).
 * - `host`: cualquier ruta del host allowlisted (DigitalOcean, endpoints con UUID).
 */
export function isProviderEndpoint(providerId: string, raw: unknown): boolean {
  if (!isOAuthProviderId(providerId)) return false;
  const parsed = normalizeHttpsEndpoint(raw);
  if (!parsed) return false;
  const provider = getOAuthProvider(providerId);
  if (provider.endpointPolicy === 'exact') {
    return provider.mcpServers.some((server) => normalizeHttpsEndpoint(server.endpointUrl)?.normalized === parsed.normalized);
  }
  return provider.endpointHosts.includes(parsed.url.hostname.toLowerCase());
}

/** Normaliza el endpoint del proveedor o devuelve `null` si no es válido. */
export function normalizeProviderEndpoint(providerId: string, raw: unknown): string | null {
  const parsed = normalizeHttpsEndpoint(raw);
  if (!parsed) return null;
  if (!isProviderEndpoint(providerId, parsed.normalized)) return null;
  return parsed.normalized;
}
