/**
 * Registro de proveedores OAuth soportados.
 *
 * Módulo puro (sin Convex ni red) para que lo compartan las funciones de
 * `convex/oauth.ts`, las rutas de `app/api/oauth/*`, el worker y las pruebas.
 *
 * Añadir un proveedor = añadir una entrada aquí. El resto del flujo (state,
 * PKCE, cifrado, conexión por organización, descubrimiento e invocación) es
 * genérico y no cambia.
 */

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
  return OAUTH_PROVIDERS[id];
}

export function listOAuthProviders(): OAuthProvider[] {
  return PROVIDER_IDS.map((id) => OAUTH_PROVIDERS[id]);
}

/**
 * Valida que el endpoint MCP pertenezca al proveedor: HTTPS, sin credenciales,
 * sin query ni hash, y host exacto de la allowlist. La ruta es libre porque los
 * endpoints de DigitalOcean incluyen un UUID.
 */
export function isProviderEndpoint(providerId: string, raw: unknown): boolean {
  if (typeof raw !== 'string' || raw.trim() === '') return false;
  if (!isOAuthProviderId(providerId)) return false;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  if (url.username || url.password) return false;
  if (url.search || url.hash) return false;
  return (OAUTH_PROVIDERS[providerId].endpointHosts as readonly string[]).includes(url.hostname.toLowerCase());
}

/** Normaliza el endpoint del proveedor o devuelve `null` si no es válido. */
export function normalizeProviderEndpoint(providerId: string, raw: unknown): string | null {
  if (!isProviderEndpoint(providerId, raw)) return null;
  const url = new URL(String(raw).trim());
  const path = url.pathname.replace(/\/+$/, '');
  return `https://${url.host.toLowerCase()}${path}`;
}
