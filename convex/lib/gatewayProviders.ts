/**
 * Proveedores de herramientas gestionados por Avril.
 *
 * El cliente final no necesita cuenta en el proveedor de gateway: Avril guarda
 * un token de servicio y crea un endpoint por organización con un actor propio.
 *
 * Módulo puro: lo comparten Convex, el worker, las rutas y las pruebas.
 */

export type GatewayProvider = {
  id: string;
  label: string;
  /** Hosts a los que se permite enviar el token de servicio. */
  endpointHosts: readonly string[];
  /** Prefijo de ruta del endpoint MCP. */
  endpointPathPrefix: string;
};

export const GATEWAY_PROVIDERS = {
  digitalocean: {
    id: 'digitalocean',
    label: 'DigitalOcean Action Gateway',
    endpointHosts: ['actions.do-ai.run'],
    endpointPathPrefix: '/mcp',
  },
} as const satisfies Record<string, GatewayProvider>;

export type GatewayProviderId = keyof typeof GATEWAY_PROVIDERS;

const GATEWAY_PROVIDER_IDS = Object.keys(GATEWAY_PROVIDERS) as GatewayProviderId[];

export function isGatewayProviderId(value: unknown): value is GatewayProviderId {
  return typeof value === 'string' && (GATEWAY_PROVIDER_IDS as string[]).includes(value);
}

export function getGatewayProvider(id: string): GatewayProvider {
  if (!isGatewayProviderId(id)) throw new Error(`unsupported_gateway_provider:${id}`);
  return GATEWAY_PROVIDERS[id];
}

export function listGatewayProviders(): GatewayProvider[] {
  return GATEWAY_PROVIDER_IDS.map((id) => GATEWAY_PROVIDERS[id]);
}

/** Actor IDs de Action Gateway: letras, números, punto, guion y guion bajo. */
export const GATEWAY_ACTOR_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

export function isGatewayActorId(value: unknown): value is string {
  return typeof value === 'string' && GATEWAY_ACTOR_PATTERN.test(value);
}

/**
 * Valida que el endpoint pertenezca al proveedor: HTTPS, sin credenciales,
 * sin query ni hash, host exacto y ruta MCP.
 */
export function isGatewayEndpoint(providerId: string, raw: unknown): boolean {
  if (typeof raw !== 'string' || raw.trim() === '') return false;
  if (!isGatewayProviderId(providerId)) return false;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  if (url.username || url.password) return false;
  if (url.search || url.hash) return false;
  const provider = GATEWAY_PROVIDERS[providerId];
  if (!(provider.endpointHosts as readonly string[]).includes(url.hostname.toLowerCase())) return false;
  return url.pathname.startsWith(provider.endpointPathPrefix);
}

/** Normaliza el endpoint del gateway o devuelve `null` si no es válido. */
export function normalizeGatewayEndpoint(providerId: string, raw: unknown): string | null {
  if (!isGatewayEndpoint(providerId, raw)) return null;
  const url = new URL(String(raw).trim());
  const path = url.pathname.replace(/\/+$/, '');
  return `https://${url.host.toLowerCase()}${path}`;
}

/**
 * Proveedores cuyos tools read-only se seleccionan al aprovisionar un endpoint
 * por organización. La lista es deliberadamente corta y ampliable.
 */
export const GATEWAY_PACK_PROVIDERS = [
  'gmail',
  'google-drive',
  'google-calendar',
  'github',
  'notion',
  'linear',
  'asana',
  'hubspot',
] as const;

export type GatewayPackProvider = (typeof GATEWAY_PACK_PROVIDERS)[number];

/** Actor determinista por organización. Sin ':' (no permitido por DO). */
export function gatewayActorForOrganization(organizationId: string): string {
  return `org-${organizationId}`;
}

/** Nombre determinista del endpoint por organización. */
export function gatewayEndpointName(organizationId: string): string {
  return `avril-org-${organizationId}`;
}
