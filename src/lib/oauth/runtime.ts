/**
 * Runtime OAuth server-side: canje, refresh con lease, descubrimiento de tools y
 * desconexión.
 *
 * Se usa desde las rutas de Next y desde el worker. El plaintext de los tokens
 * solo existe aquí y en el proceso que llama: Convex guarda ciphertext.
 */

import { connectMcp, type McpTool } from '../mcpClient.ts';
import { getOAuthClientConfig, type OAuthClientConfig } from './config.ts';
import {
  exchangeAuthorizationCode,
  fetchGoogleAccount,
  refreshAccessToken,
  revokeAccessToken,
  OAuthProviderError,
  type OAuthAccount,
  type OAuthTokenSet,
} from './client.ts';
import {
  OAuthCryptoError,
  createPkcePair,
  openSecret,
  randomToken,
  sealSecret,
} from './tokenCipher.ts';
import * as defaultStore from './convexStore.ts';
import type { OAuthConnectionRow, SealedToken } from './convexStore.ts';
import { getOAuthProvider, isProviderEndpoint } from '../../../convex/lib/oauthProviders.ts';

export class OAuthRuntimeError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'OAuthRuntimeError';
    this.code = code;
  }
}

/** Margen para considerar un token "a punto de expirar". */
const EXPIRY_SKEW_MS = 60_000;
const REFRESH_POLL_ATTEMPTS = 5;
const REFRESH_POLL_MS = 500;

export type OAuthStore = Pick<
  typeof defaultStore,
  | 'getConnection'
  | 'getConnectionForAdmin'
  | 'upsertConnection'
  | 'deleteConnection'
  | 'claimRefresh'
  | 'commitRefresh'
  | 'releaseRefresh'
  | 'markConnectionError'
>;

export type RuntimeDeps = {
  store?: OAuthStore;
  fetchImpl?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  key?: Buffer;
};

function deps(input: RuntimeDeps = {}): Required<Pick<RuntimeDeps, 'store' | 'now' | 'sleep'>> & RuntimeDeps {
  return {
    store: input.store ?? defaultStore,
    fetchImpl: input.fetchImpl ?? fetch,
    now: input.now ?? (() => Date.now()),
    sleep: input.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
    key: input.key,
  };
}

/**
 * AAD de los tokens Google: ata el ciphertext a organización, proveedor y tipo
 * de token. Un cipher movido a otra fila/organización no descifra. DigitalOcean
 * conserva el formato previo (sin AAD).
 */
export function tokenAad(providerId: string, organizationId: string, kind: 'access' | 'refresh'): string | undefined {
  return providerId === 'google' ? `v1:${organizationId}:${providerId}:${kind}` : undefined;
}

/** Convierte un token en cipher listo para Convex. */
export function sealToken(token: string, key?: Buffer, aad?: string): SealedToken {
  return sealSecret(token, key, aad);
}

function openToken(sealed: SealedToken, key?: Buffer, aad?: string): string {
  try {
    return openSecret(sealed, key, aad);
  } catch (error) {
    if (error instanceof OAuthCryptoError) throw new OAuthRuntimeError(error.code, error.message);
    throw new OAuthRuntimeError('decrypt_failed', 'No se pudo descifrar el token OAuth.');
  }
}

/**
 * Devuelve un access token utilizable y el endpoint MCP de la conexión.
 * Refresca si está por expirar, con lease para no canjear dos veces el mismo
 * refresh token (DigitalOcean lo invalida al usarlo).
 */
export async function getOAuthAccessToken(
  input: { organizationId: string; provider: string; connection?: OAuthConnectionRow | null },
  runtime: RuntimeDeps = {},
): Promise<{ accessToken: string; endpointUrl: string; expiresAt: number; connection: OAuthConnectionRow }> {
  const { store, fetchImpl, now, sleep, key } = deps(runtime);
  const provider = input.provider;
  const connection = input.connection ?? (await store.getConnection(input.organizationId, provider));
  if (!connection) throw new OAuthRuntimeError('not_connected', 'La organización no tiene una conexión OAuth.');
  if (connection.status === 'revoked') throw new OAuthRuntimeError('connection_revoked', 'La conexión OAuth fue revocada.');
  if (connection.status === 'reauth_required') {
    throw new OAuthRuntimeError('reauth_required', 'La conexión OAuth necesita reconectarse (token caducado o revocado).');
  }
  if (!isProviderEndpoint(provider, connection.endpointUrl)) {
    throw new OAuthRuntimeError('endpoint_not_allowed', 'El endpoint de la conexión no pertenece al proveedor.');
  }
  const accessAad = tokenAad(provider, input.organizationId, 'access');
  const refreshAad = tokenAad(provider, input.organizationId, 'refresh');

  if (connection.expiresAt - now() > EXPIRY_SKEW_MS) {
    return {
      accessToken: openToken(connection.accessToken, key, accessAad),
      endpointUrl: connection.endpointUrl,
      expiresAt: connection.expiresAt,
      connection,
    };
  }

  const leaseId = randomToken(16);
  const claim = await store.claimRefresh(connection.connectionId, leaseId);
  if (!claim.claimed) {
    if (claim.code === 'refresh_in_progress') {
      for (let attempt = 0; attempt < REFRESH_POLL_ATTEMPTS; attempt += 1) {
        await sleep(REFRESH_POLL_MS);
        const fresh = await store.getConnection(input.organizationId, provider);
        if (fresh && fresh.expiresAt - now() > EXPIRY_SKEW_MS) {
          return {
            accessToken: openToken(fresh.accessToken, key, accessAad),
            endpointUrl: fresh.endpointUrl,
            expiresAt: fresh.expiresAt,
            connection: fresh,
          };
        }
      }
    }
    throw new OAuthRuntimeError(claim.code, 'No se pudo reclamar el refresh de la conexión OAuth.');
  }

  try {
    if (!connection.refreshToken) {
      await store.markConnectionError(connection.connectionId, 'refresh_token_missing');
      throw new OAuthRuntimeError('refresh_missing', 'La conexión no tiene refresh token; vuelve a conectar la cuenta.');
    }
    const refreshToken = openToken(connection.refreshToken, key, refreshAad);
    const config = getOAuthClientConfig(provider);
    const refreshed = await refreshAccessToken(config, refreshToken, fetchImpl);

    await store.commitRefresh({
      connectionId: connection.connectionId,
      leaseId,
      accessToken: sealToken(refreshed.accessToken, key, accessAad),
      ...(refreshed.refreshToken ? { refreshToken: sealToken(refreshed.refreshToken, key, refreshAad) } : {}),
      expiresAt: refreshed.expiresAt,
      ...(refreshed.scope ? { scope: refreshed.scope } : {}),
    });

    return {
      accessToken: refreshed.accessToken,
      endpointUrl: connection.endpointUrl,
      expiresAt: refreshed.expiresAt,
      connection: {
        ...connection,
        expiresAt: refreshed.expiresAt,
        status: 'active',
        ...(refreshed.scope ? { scope: refreshed.scope } : {}),
      },
    };
  } catch (error) {
    const code = error instanceof OAuthProviderError ? error.code : error instanceof OAuthRuntimeError ? error.code : 'refresh_failed';
    await store.releaseRefresh(connection.connectionId, leaseId, code).catch(() => {});
    if (error instanceof OAuthProviderError && ['invalid_grant', 'invalid_token', 'invalid_client'].includes(error.code)) {
      await store.markConnectionError(connection.connectionId, error.code).catch(() => {});
    }
    if (error instanceof OAuthRuntimeError) throw error;
    throw new OAuthRuntimeError('refresh_failed', 'No se pudo renovar el token de la conexión OAuth.');
  }
}

/**
 * Canjea el código, cifra los tokens y guarda la conexión de la organización.
 * Lo llama el callback tras verificar y consumir el state.
 */
export async function completeOAuthConnection(input: {
  provider: string;
  code: string;
  codeVerifier: string;
  redirectUri: string;
  organizationId: string;
  actorAddress: string;
  endpointUrl?: string | null;
  config?: OAuthClientConfig;
}, runtime: RuntimeDeps = {}): Promise<{ connectionId: string; created: boolean; accountLabel: string | null; scope: string }> {
  const { store, fetchImpl, key } = deps(runtime);
  const config = input.config ?? getOAuthClientConfig(input.provider);
  const provider = getOAuthProvider(input.provider);

  const tokens = await exchangeAuthorizationCode(
    config,
    { code: input.code, codeVerifier: input.codeVerifier, redirectUri: input.redirectUri },
    fetchImpl,
  );

  const endpointUrl = input.endpointUrl ?? config.endpointUrl ?? provider.defaultEndpointUrl;
  if (!isProviderEndpoint(input.provider, endpointUrl)) {
    throw new OAuthRuntimeError('endpoint_not_allowed', 'El endpoint configurado no pertenece al proveedor OAuth.');
  }

  let account: OAuthAccount = tokens.account;
  if (provider.accountKind === 'google' && (!account.id || !account.email)) {
    const fallback = await fetchGoogleAccount(tokens.accessToken, fetchImpl);
    account = { ...account, ...fallback };
  }
  const accountLabel = account.email || account.teamName || account.name || null;
  const accessAad = tokenAad(input.provider, input.organizationId, 'access');
  const refreshAad = tokenAad(input.provider, input.organizationId, 'refresh');
  const saved = await store.upsertConnection({
    organizationId: input.organizationId,
    provider: input.provider,
    actorAddress: input.actorAddress,
    ownerAddress: input.actorAddress,
    endpointUrl,
    scope: tokens.scope || config.scopes.join(' '),
    expiresAt: tokens.expiresAt,
    accessToken: sealToken(tokens.accessToken, key, accessAad),
    ...(tokens.refreshToken ? { refreshToken: sealToken(tokens.refreshToken, key, refreshAad) } : {}),
    ...(account.id ? { externalAccountId: account.id } : {}),
    ...((account.hostedDomain ?? account.teamId) ? { externalTeamId: account.hostedDomain ?? account.teamId } : {}),
    ...(accountLabel ? { accountLabel } : {}),
  });

  return { ...saved, accountLabel, scope: tokens.scope || config.scopes.join(' ') };
}

/**
 * Borra la conexión local e intenta revocar el token en el proveedor.
 * Devuelve si la revocación remota se completó: nunca lo da por hecho.
 */
export async function disconnectOAuthConnection(
  input: { organizationId: string; provider: string; actorAddress: string },
  runtime: RuntimeDeps = {},
): Promise<{ deleted: boolean; remoteRevoked: boolean }> {
  const { store, fetchImpl, key } = deps(runtime);
  // Rol admin antes de tocar el proveedor: la revocación remota no se dispara
  // con una simple membresía.
  const connection = await store.getConnectionForAdmin(input);
  if (!connection) return { deleted: false, remoteRevoked: false };

  const providerDef = getOAuthProvider(input.provider);
  let remoteRevoked = false;
  try {
    const tokenToRevoke =
      providerDef.revokeRefreshToken && connection.refreshToken
        ? openToken(connection.refreshToken, key, tokenAad(input.provider, input.organizationId, 'refresh'))
        : openToken(connection.accessToken, key, tokenAad(input.provider, input.organizationId, 'access'));
    remoteRevoked = await revokeAccessToken(input.provider, tokenToRevoke, fetchImpl);
  } catch {
    remoteRevoked = false;
  }

  const deleted = await store.deleteConnection(input);
  return { deleted, remoteRevoked };
}

/**
 * Meta-tools del Action Gateway que no se registran nunca: `action_invoke` puede
 * invocar cualquier herramienta (incluidas escrituras) y `action_code` ejecuta
 * código. Registrarlas como `read` abriría la puerta que el modo read-only cierra.
 */
export const OAUTH_META_TOOLS = new Set(['action_invoke', 'action_code']);

export type DiscoveredTool = { name: string; permission: 'read'; requiresHumanApproval: false };

/**
 * Solo tools explícitamente read-only. Sin `readOnlyHint: true` se asume write y
 * se descarta (fail-closed).
 */
export function selectReadOnlyTools(tools: McpTool[], allowlist?: readonly string[]): DiscoveredTool[] {
  const allowed = allowlist ? new Set(allowlist) : null;
  return tools
    .filter((tool) => typeof tool.name === 'string' && tool.name.trim() !== '')
    .filter((tool) => !OAUTH_META_TOOLS.has(tool.name))
    .filter((tool) => !allowed || allowed.has(tool.name))
    .filter((tool) => tool.annotations?.readOnlyHint === true && tool.annotations?.destructiveHint !== true)
    .map((tool) => ({ name: tool.name, permission: 'read' as const, requiresHumanApproval: false as const }));
}

export type ProviderServerDiscovery = {
  serverId: string;
  label: string;
  endpointUrl: string;
  tools: DiscoveredTool[];
  total: number;
  skipped?: 'missing_scopes' | 'error';
  missingScopes?: string[];
  error?: string;
};

/**
 * Descubre todos los MCP servers de un proveedor (Google tiene seis) con un
 * solo access token de la organización. Un server que falla no tumba el resto:
 * se reporta para que el admin vea el estado real.
 */
export async function discoverProviderServers(
  input: { organizationId: string; provider: string; timeoutMs?: number },
  runtime: RuntimeDeps & { connect?: typeof connectMcp } = {},
): Promise<{ servers: ProviderServerDiscovery[]; scope: string; endpointUrl: string }> {
  const { accessToken, connection } = await getOAuthAccessToken(input, runtime);
  const provider = getOAuthProvider(input.provider);
  const connect = runtime.connect ?? connectMcp;
  const timeoutMs = input.timeoutMs ?? 15_000;
  const servers: ProviderServerDiscovery[] = [];

  for (const server of provider.mcpServers) {
    const required = server.scopes ?? [];
    const missing = required.filter((scope) => !connection.scope.split(/[\s,]+/).filter(Boolean).includes(scope));
    if (missing.length) {
      servers.push({
        serverId: server.id,
        label: server.label,
        endpointUrl: server.endpointUrl,
        tools: [],
        total: 0,
        skipped: 'missing_scopes',
        missingScopes: missing,
      });
      continue;
    }

    try {
      const mcp = await connect(server.endpointUrl, timeoutMs, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!mcp.ok) {
        servers.push({
          serverId: server.id,
          label: server.label,
          endpointUrl: server.endpointUrl,
          tools: [],
          total: 0,
          skipped: 'error',
          error: `mcp_initialize_failed:${mcp.kind ?? 'error'}`,
        });
        continue;
      }
      const listed = await mcp.data.listTools();
      if (!listed.ok) {
        servers.push({
          serverId: server.id,
          label: server.label,
          endpointUrl: server.endpointUrl,
          tools: [],
          total: 0,
          skipped: 'error',
          error: `mcp_tools_failed:${listed.kind ?? 'error'}`,
        });
        continue;
      }
      servers.push({
        serverId: server.id,
        label: server.label,
        endpointUrl: server.endpointUrl,
        tools: selectReadOnlyTools(listed.data, server.readOnlyTools),
        total: listed.data.length,
      });
    } catch {
      servers.push({
        serverId: server.id,
        label: server.label,
        endpointUrl: server.endpointUrl,
        tools: [],
        total: 0,
        skipped: 'error',
        error: 'mcp_discovery_failed',
      });
    }
  }

  return { servers, scope: connection.scope, endpointUrl: connection.endpointUrl };
}

/** Conecta al MCP del proveedor con el bearer de la organización y lista tools. */
export async function discoverProviderTools(
  input: { organizationId: string; provider: string; timeoutMs?: number },
  runtime: RuntimeDeps & { connect?: typeof connectMcp } = {},
): Promise<{ tools: DiscoveredTool[]; endpointUrl: string; total: number }> {
  const { accessToken, endpointUrl } = await getOAuthAccessToken(input, runtime);
  const connect = runtime.connect ?? connectMcp;
  const connection = await connect(endpointUrl, input.timeoutMs ?? 15_000, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!connection.ok) {
    throw new OAuthRuntimeError(
      `mcp_initialize_failed:${connection.kind ?? 'error'}`,
      'No se pudo abrir el MCP del proveedor OAuth.',
    );
  }
  const listed = await connection.data.listTools();
  if (!listed.ok) {
    throw new OAuthRuntimeError(`mcp_tools_failed:${listed.kind ?? 'error'}`, 'El MCP no devolvió su catálogo.');
  }
  return {
    tools: selectReadOnlyTools(listed.data),
    endpointUrl,
    total: listed.data.length,
  };
}

/** Cabeceras MCP para una invocación OAuth. Nunca se registran ni se persisten. */
export function buildOAuthMcpHeaders(accessToken: string): Record<string, string> {
  if (!accessToken) throw new OAuthRuntimeError('missing_access_token', 'Falta el access token OAuth.');
  return { Authorization: `Bearer ${accessToken}` };
}

/**
 * El Action Gateway responde `requires_approval` cuando la política del endpoint
 * lo exige. Se detecta para cerrar la actividad como bloqueada, no como éxito.
 */
export function detectGatewayApprovalRequired(structured: unknown, text: string | null): boolean {
  const candidates: unknown[] = [];
  if (structured && typeof structured === 'object') {
    const record = structured as Record<string, unknown>;
    candidates.push(record, record._meta);
  }
  if (text) {
    try {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object') {
        candidates.push(parsed, parsed._meta);
        if (parsed.result && typeof parsed.result === 'object') {
          candidates.push(parsed.result, (parsed.result as Record<string, unknown>)._meta);
        }
      }
    } catch {
      // Texto libre: se busca la marca literal más abajo.
    }
  }
  if (candidates.some((candidate) => candidate && typeof candidate === 'object' && (candidate as Record<string, unknown>).status === 'requires_approval')) {
    return true;
  }
  return typeof text === 'string' && text.includes('requires_approval');
}

/** Genera state + PKCE para el inicio del flujo. */
export function createAuthorizationTransaction(): { state: string; verifier: string; challenge: string } {
  const { verifier, challenge } = createPkcePair();
  return { state: randomToken(32), verifier, challenge };
}

export type { OAuthTokenSet };
