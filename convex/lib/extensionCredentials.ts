/**
 * Credenciales de capacidades externas (`authMode=api_key`) y de servidores
 * `stdio`.
 *
 * Reglas duras:
 * - Una organización **no** puede resolver una variable de entorno arbitraria.
 * - El `credentialRef` debe pertenecer al namespace del proveedor y, si es
 *   específico, estar atado al id de esa organización.
 * - El valor de la credencial nunca se persiste, se devuelve al cliente ni se
 *   escribe en logs o resultados.
 *
 * La resolución real (`process.env`) es server/worker-only. Este módulo no
 * importa nada más para que el worker pueda cargarlo con el type-stripping de
 * Node y Convex lo pueda empaquetar sin dependencias.
 */

export const CREDENTIAL_PROVIDERS = {
  venice: {
    /** Clave administrada por Avril, compartida y con límites por organización. */
    managedRef: 'VENICE_API_KEY',
    /** Prefijo de cabecera cuando el header es `Authorization`. */
    headerPrefix: 'Bearer ',
    defaultHeaderName: 'Authorization',
  },
} as const;

export type CredentialProviderId = keyof typeof CREDENTIAL_PROVIDERS;

export function isCredentialProvider(value: unknown): value is CredentialProviderId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(CREDENTIAL_PROVIDERS, value);
}

export function credentialProviderConfig(provider: unknown) {
  return isCredentialProvider(provider) ? CREDENTIAL_PROVIDERS[provider] : null;
}

const SAFE_ORG_SUFFIX = /^[A-Z0-9]{1,32}$/;

/** Sufijo estable y no reversible a partir del id de organización. */
export function organizationCredentialSuffix(organizationId: unknown): string | null {
  if (typeof organizationId !== 'string') return null;
  const value = organizationId.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (!SAFE_ORG_SUFFIX.test(value)) return null;
  return value;
}

/**
 * `credentialRef` específico de una organización. Sirve para BYOK futuro: la
 * variable solo se resuelve si el sufijo coincide con la organización de la
 * actividad.
 */
export function organizationCredentialRef(provider: unknown, organizationId: unknown): string | null {
  const config = credentialProviderConfig(provider);
  const suffix = organizationCredentialSuffix(organizationId);
  if (!config || !suffix) return null;
  return `${config.managedRef}__ORG_${suffix}`;
}

/**
 * Nombre de variable de entorno permitido para `(provider, organizationId)`.
 * Devuelve `null` si el ref no pertenece al namespace del proveedor o si está
 * atado a otra organización. Nunca acepta nombres arbitrarios como `PATH`.
 */
export function credentialEnvName(input: {
  provider: unknown;
  credentialRef: unknown;
  organizationId: unknown;
}): string | null {
  const config = credentialProviderConfig(input.provider);
  if (!config || typeof input.credentialRef !== 'string') return null;
  const ref = input.credentialRef.trim();
  if (!ref) return null;
  if (ref === config.managedRef) return config.managedRef;
  const orgRef = organizationCredentialRef(input.provider, input.organizationId);
  return orgRef && ref === orgRef ? orgRef : null;
}

export function isCredentialRefAllowed(input: {
  provider: unknown;
  credentialRef: unknown;
  organizationId: unknown;
}): boolean {
  return credentialEnvName(input) !== null;
}

export type ExtensionCredentialSource = 'avril-managed' | 'organization';

export class ExtensionCredentialError extends Error {
  code:
    | 'credential_provider_missing'
    | 'credential_provider_not_allowed'
    | 'credential_ref_missing'
    | 'credential_ref_not_allowed'
    | 'credential_organization_missing'
    | 'credential_unavailable';

  constructor(code: ExtensionCredentialError['code'], message: string) {
    super(message);
    this.name = 'ExtensionCredentialError';
    this.code = code;
  }
}

export type ResolvedExtensionCredential = {
  value: string;
  source: ExtensionCredentialSource;
  provider: CredentialProviderId;
  /** Nombre del env resuelto; nunca el valor. */
  envName: string;
};

function normalizeSecret(raw: string): string {
  const value = raw.trim().replace(/^Bearer\s+/i, '').trim();
  return value;
}

/**
 * Resuelve la credencial en el proceso que ejecuta la capacidad (worker).
 * No se debe llamar desde el navegador ni desde Convex.
 */
export function resolveExtensionCredential(input: {
  organizationId: unknown;
  provider: unknown;
  credentialRef: unknown;
}): ResolvedExtensionCredential {
  if (typeof input.provider !== 'string' || !input.provider.trim()) {
    throw new ExtensionCredentialError('credential_provider_missing', 'La capacidad no declara proveedor de credencial.');
  }
  const provider = input.provider.trim();
  if (!isCredentialProvider(provider)) {
    throw new ExtensionCredentialError(
      'credential_provider_not_allowed',
      `Proveedor de credencial no permitido: ${provider}.`,
    );
  }
  if (typeof input.organizationId !== 'string' || !input.organizationId.trim()) {
    throw new ExtensionCredentialError('credential_organization_missing', 'La actividad no declara organización.');
  }
  const organizationId = input.organizationId.trim();
  // Sin ref explícito se usa la clave administrada por Avril del proveedor. El
  // ref nunca puede salir del namespace del proveedor/organización.
  const credentialRef =
    typeof input.credentialRef === 'string' && input.credentialRef.trim()
      ? input.credentialRef.trim()
      : CREDENTIAL_PROVIDERS[provider].managedRef;
  const envName = credentialEnvName({ provider, credentialRef, organizationId });
  if (!envName) {
    throw new ExtensionCredentialError(
      'credential_ref_not_allowed',
      'La credencial no pertenece al proveedor o a la organización de la actividad.',
    );
  }

  const config = CREDENTIAL_PROVIDERS[provider];
  const raw = process.env[envName];
  if (typeof raw !== 'string' || !normalizeSecret(raw)) {
    throw new ExtensionCredentialError(
      'credential_unavailable',
      `La credencial ${envName} no está configurada en este proceso.`,
    );
  }

  return {
    value: normalizeSecret(raw),
    source: envName === config.managedRef ? 'avril-managed' : 'organization',
    provider,
    envName,
  };
}

/** Cabeceras HTTP para `authMode=api_key` (nunca se loguean). */
export function buildCredentialHeaders(input: {
  provider: CredentialProviderId;
  value: string;
  headerName?: string | null;
}): Record<string, string> {
  const config = CREDENTIAL_PROVIDERS[input.provider];
  const headerName =
    typeof input.headerName === 'string' && input.headerName.trim()
      ? input.headerName.trim()
      : config.defaultHeaderName;
  const value = normalizeSecret(input.value);
  if (!value) return {};
  const headerValue = headerName.toLowerCase() === 'authorization' ? `${config.headerPrefix}${value}` : value;
  return { [headerName]: headerValue };
}
