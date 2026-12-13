/**
 * Configuración por proveedor, resuelta desde variables de entorno.
 *
 * Nunca se registran valores: los errores solo nombran variables ausentes.
 * El client_secret es opcional: sin él se usa el flujo de cliente público con
 * PKCE (DigitalOcean emite tokens de 1 h y refresh de un solo uso). Con él se
 * usa un cliente confidencial (tokens de 30 días).
 */

import { getOAuthProvider, isOAuthProviderId, isProviderEndpoint } from '../../../convex/lib/oauthProviders.ts';

export class OAuthConfigError extends Error {
  missing: string[];
  constructor(message: string, missing: string[] = []) {
    super(message);
    this.name = 'OAuthConfigError';
    this.missing = missing;
  }
}

export type OAuthClientConfig = {
  provider: string;
  clientId: string;
  clientSecret: string | null;
  redirectUri: string | null;
  scopes: string[];
  endpointUrl: string | null;
};

function envPrefix(providerId: string): string {
  return providerId.toUpperCase().replace(/[^A-Z0-9]/g, '_');
}

export function oauthProviderConfigStatus(providerId: string): { configured: boolean; missing: string[] } {
  if (!isOAuthProviderId(providerId)) return { configured: false, missing: ['provider'] };
  const prefix = envPrefix(providerId);
  const missing: string[] = [];
  // El client_secret es opcional (cliente público con PKCE).
  if (!(process.env[`${prefix}_OAUTH_CLIENT_ID`] ?? '').trim()) missing.push(`${prefix}_OAUTH_CLIENT_ID`);
  return { configured: missing.length === 0, missing };
}

export function getOAuthClientConfig(providerId: string): OAuthClientConfig {
  if (!isOAuthProviderId(providerId)) {
    throw new OAuthConfigError(`Proveedor OAuth no soportado: ${providerId}.`);
  }
  const prefix = envPrefix(providerId);
  const clientId = (process.env[`${prefix}_OAUTH_CLIENT_ID`] ?? '').trim();
  if (!clientId) {
    throw new OAuthConfigError('OAuth no configurado.', [`${prefix}_OAUTH_CLIENT_ID`]);
  }
  const clientSecret = (process.env[`${prefix}_OAUTH_CLIENT_SECRET`] ?? '').trim() || null;
  const redirectUri = (process.env[`${prefix}_OAUTH_REDIRECT_URI`] ?? '').trim() || null;
  const scopesRaw = (process.env[`${prefix}_OAUTH_SCOPES`] ?? '').trim();
  const scopes = scopesRaw
    ? scopesRaw.split(/[\s,]+/).filter(Boolean)
    : [...getOAuthProvider(providerId).scopes];
  const endpointOverride = (process.env[`${prefix}_OAUTH_ENDPOINT_URL`] ?? '').trim();
  if (endpointOverride && !isProviderEndpoint(providerId, endpointOverride)) {
    throw new OAuthConfigError(`${prefix}_OAUTH_ENDPOINT_URL no pertenece al proveedor.`);
  }
  return {
    provider: providerId,
    clientId,
    clientSecret,
    redirectUri,
    scopes,
    endpointUrl: endpointOverride || null,
  };
}

/** URL de callback: la configurada o la derivada del origen de la petición. */
export function resolveRedirectUri(providerId: string, origin: string, configured: string | null): string {
  if (configured) return configured;
  if (!isOAuthProviderId(providerId)) throw new OAuthConfigError(`Proveedor OAuth no soportado: ${providerId}.`);
  return `${origin.replace(/\/+$/, '')}/api/oauth/${providerId}/callback`;
}
