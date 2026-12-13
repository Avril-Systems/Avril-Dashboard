/**
 * Conexiones OAuth por organización (server-only).
 *
 * Este módulo solo toca la base de datos: no descifra, no cifra y no hace
 * llamadas externas. El ciphertext lo produce y lo consume el servidor
 * (`src/lib/oauth/*`), que es el único que tiene la clave.
 *
 * Reglas:
 * - Todo exige `CONVEX_SERVER_SECRET`.
 * - Conectar/desconectar: admin u owner de la organización.
 * - Usar la conexión (leer ciphertext para el worker): solo el servidor.
 * - El ámbito es `(organizationId, provider)`; no hay conexiones globales.
 */

import { mutation, query } from './_generated/server';
import { ConvexError, v } from 'convex/values';
import { requireOrgRole } from './lib/extensionAccess';
import { isOAuthProviderId, normalizeProviderEndpoint } from './lib/oauthProviders';

const SERVER_SECRET_ENV = 'CONVEX_SERVER_SECRET';

function requireServerSecret(serverSecret: string | undefined) {
  const expected = process.env[SERVER_SECRET_ENV];
  if (!expected || serverSecret !== expected) {
    throw new Error('Unauthorized: invalid or missing server secret.');
  }
}

const cipherValidator = v.object({
  ciphertext: v.string(),
  iv: v.string(),
  tag: v.string(),
});

function nowIso() {
  return new Date().toISOString();
}

function assertProvider(provider: string) {
  if (!isOAuthProviderId(provider)) {
    throw new ConvexError({ code: 'unsupported_provider', message: `Proveedor OAuth no soportado: ${provider}.` });
  }
}

/**
 * Registra un state de un solo uso. El llamador envía el hash SHA-256; el state
 * en claro nunca se persiste. Aprovecha para limpiar states vencidos de la org.
 */
export const registerOAuthStateServer = mutation({
  args: {
    serverSecret: v.string(),
    stateHash: v.string(),
    organizationId: v.id('organizations'),
    provider: v.string(),
    actorAddress: v.string(),
    redirectUri: v.string(),
    expiresAt: v.number(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    assertProvider(args.provider);
    await requireOrgRole(ctx, args.organizationId, args.actorAddress, 'admin');

    const now = Date.now();
    if (!/^[a-f0-9]{64}$/.test(args.stateHash)) {
      throw new ConvexError({ code: 'invalid_state_hash', message: 'stateHash debe ser SHA-256 en hex.' });
    }
    if (args.expiresAt <= now || args.expiresAt > now + 15 * 60 * 1000) {
      throw new ConvexError({ code: 'invalid_expiry', message: 'El state debe expirar en los próximos 15 minutos.' });
    }

    const expired = await ctx.db
      .query('oauthStates')
      .withIndex('by_expires_at', (q) => q.lt('expiresAt', now))
      .take(20);
    for (const row of expired) await ctx.db.delete(row._id);

    const existing = await ctx.db
      .query('oauthStates')
      .withIndex('by_state_hash', (q) => q.eq('stateHash', args.stateHash))
      .first();
    if (existing) {
      throw new ConvexError({ code: 'state_reused', message: 'state duplicado.' });
    }

    await ctx.db.insert('oauthStates', {
      stateHash: args.stateHash,
      organizationId: args.organizationId,
      provider: args.provider,
      actorAddress: args.actorAddress.toLowerCase(),
      redirectUri: args.redirectUri,
      expiresAt: args.expiresAt,
      createdAt: now,
    });
    return { ok: true as const };
  },
});

/**
 * Consume un state de forma atómica (lo borra). Devuelve el contexto para que
 * el callback verifique organización, proveedor y redirect_uri antes de canjear
 * el código.
 */
export const consumeOAuthStateServer = mutation({
  args: {
    serverSecret: v.string(),
    stateHash: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);

    const row = await ctx.db
      .query('oauthStates')
      .withIndex('by_state_hash', (q) => q.eq('stateHash', args.stateHash))
      .first();
    if (!row) return { ok: false as const, code: 'state_not_found' as const };

    await ctx.db.delete(row._id);
    if (row.expiresAt <= Date.now()) {
      return { ok: false as const, code: 'state_expired' as const };
    }

    return {
      ok: true as const,
      organizationId: row.organizationId,
      provider: row.provider,
      actorAddress: row.actorAddress,
      redirectUri: row.redirectUri,
    };
  },
});

/**
 * Crea o actualiza la conexión de la organización para un proveedor.
 * Recibe ciphertext ya cifrado; nunca tokens en claro.
 */
export const upsertOAuthConnectionServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    provider: v.string(),
    actorAddress: v.string(),
    ownerAddress: v.string(),
    endpointUrl: v.optional(v.string()),
    scope: v.string(),
    expiresAt: v.number(),
    accessToken: cipherValidator,
    refreshToken: v.optional(cipherValidator),
    externalAccountId: v.optional(v.string()),
    externalTeamId: v.optional(v.string()),
    accountLabel: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    assertProvider(args.provider);
    await requireOrgRole(ctx, args.organizationId, args.actorAddress, 'admin');

    if (!Number.isFinite(args.expiresAt) || args.expiresAt <= Date.now()) {
      throw new ConvexError({ code: 'invalid_expiry', message: 'expiresAt debe ser futuro.' });
    }
    for (const token of [args.accessToken, args.refreshToken]) {
      if (!token) continue;
      if (!token.ciphertext || !token.iv || !token.tag) {
        throw new ConvexError({ code: 'invalid_cipher', message: 'Cipher incompleto.' });
      }
    }

    const endpointUrl = normalizeProviderEndpoint(args.provider, args.endpointUrl ?? undefined);
    if (!endpointUrl) {
      throw new ConvexError({
        code: 'endpoint_not_allowed',
        message: 'El endpoint debe ser HTTPS del proveedor, sin credenciales, query ni hash.',
      });
    }

    const organization = await ctx.db.get(args.organizationId);
    if (!organization) throw new ConvexError({ code: 'organization_not_found', message: 'Organización inexistente.' });

    const timestamp = nowIso();
    const existing = await ctx.db
      .query('oauthConnections')
      .withIndex('by_org_provider', (q) =>
        q.eq('organizationId', args.organizationId).eq('provider', args.provider),
      )
      .first();

    /**
     * No se envían campos `undefined` al patch: en Convex eso borra el campo.
     * Google puede devolver `refresh_token` solo en el primer consentimiento;
     * al reconectar sin uno nuevo hay que conservar el anterior.
     */
    const base: {
      status: 'active';
      ownerAddress: string;
      externalAccountId?: string;
      externalTeamId?: string;
      accountLabel?: string;
      scope: string;
      endpointUrl: string;
      accessTokenIv: string;
      accessTokenTag: string;
      accessTokenCiphertext: string;
      refreshTokenIv?: string;
      refreshTokenTag?: string;
      refreshTokenCiphertext?: string;
      expiresAt: number;
      refreshLeaseId?: string;
      refreshLeaseExpiresAt?: number;
      lastError?: string;
      updatedBy: string;
      updatedAt: string;
    } = {
      status: 'active',
      ownerAddress: args.ownerAddress.toLowerCase(),
      scope: args.scope,
      endpointUrl,
      accessTokenIv: args.accessToken.iv,
      accessTokenTag: args.accessToken.tag,
      accessTokenCiphertext: args.accessToken.ciphertext,
      expiresAt: args.expiresAt,
      refreshLeaseId: undefined,
      refreshLeaseExpiresAt: undefined,
      lastError: undefined,
      updatedBy: args.actorAddress.toLowerCase(),
      updatedAt: timestamp,
    };
    if (args.externalAccountId !== undefined) base.externalAccountId = args.externalAccountId;
    if (args.externalTeamId !== undefined) base.externalTeamId = args.externalTeamId;
    if (args.accountLabel !== undefined) base.accountLabel = args.accountLabel;
    if (args.refreshToken) {
      base.refreshTokenIv = args.refreshToken.iv;
      base.refreshTokenTag = args.refreshToken.tag;
      base.refreshTokenCiphertext = args.refreshToken.ciphertext;
    }

    if (existing) {
      await ctx.db.patch(existing._id, base);
      return { connectionId: existing._id, created: false as const };
    }

    const connectionId = await ctx.db.insert('oauthConnections', {
      organizationId: args.organizationId,
      provider: args.provider,
      ...base,
      createdBy: args.actorAddress.toLowerCase(),
      createdAt: timestamp,
    });
    return { connectionId, created: true as const };
  },
});

/**
 * Lectura server-side del ciphertext. La usan el servidor Next y el worker.
 * No devuelve nada al navegador: exige el secreto de servidor.
 */
export const getOAuthConnectionServer = query({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    provider: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);

    const row = await ctx.db
      .query('oauthConnections')
      .withIndex('by_org_provider', (q) =>
        q.eq('organizationId', args.organizationId).eq('provider', args.provider),
      )
      .first();
    if (!row) return null;

    return {
      connectionId: row._id,
      organizationId: row.organizationId,
      provider: row.provider,
      status: row.status,
      endpointUrl: row.endpointUrl,
      scope: row.scope,
      expiresAt: row.expiresAt,
      accessToken: {
        ciphertext: row.accessTokenCiphertext,
        iv: row.accessTokenIv,
        tag: row.accessTokenTag,
      },
      refreshToken: row.refreshTokenCiphertext
        ? {
            ciphertext: row.refreshTokenCiphertext,
            iv: row.refreshTokenIv ?? '',
            tag: row.refreshTokenTag ?? '',
          }
        : null,
      refreshLeaseId: row.refreshLeaseId ?? null,
      refreshLeaseExpiresAt: row.refreshLeaseExpiresAt ?? null,
      lastRefreshedAt: row.lastRefreshedAt ?? null,
      lastError: row.lastError ?? null,
    };
  },
});

/** Comprueba rol admin antes de una operación OAuth costosa o con red. */
export const assertOAuthAdminServer = query({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    actorAddress: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const role = await requireOrgRole(ctx, args.organizationId, args.actorAddress, 'admin');
    return { ok: true as const, role };
  },
});

/**
 * Lectura con rol: la usa la desconexión para revocar en el proveedor solo si el
 * actor es admin. Evita que un miembro sin permiso dispare una revocación.
 */
export const getOAuthConnectionForAdminServer = query({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    provider: v.string(),
    actorAddress: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    await requireOrgRole(ctx, args.organizationId, args.actorAddress, 'admin');

    const row = await ctx.db
      .query('oauthConnections')
      .withIndex('by_org_provider', (q) =>
        q.eq('organizationId', args.organizationId).eq('provider', args.provider),
      )
      .first();
    if (!row) return null;
    return {
      connectionId: row._id,
      endpointUrl: row.endpointUrl,
      status: row.status,
      accessToken: {
        ciphertext: row.accessTokenCiphertext,
        iv: row.accessTokenIv,
        tag: row.accessTokenTag,
      },
      refreshToken: row.refreshTokenCiphertext
        ? {
            ciphertext: row.refreshTokenCiphertext,
            iv: row.refreshTokenIv ?? '',
            tag: row.refreshTokenTag ?? '',
          }
        : null,
    };
  },
});

/**
 * Reclama el refresh de una conexión. Si otro proceso tiene un lease vigente,
 * no se reclama: el refresh token de DigitalOcean es de un solo uso.
 */
export const claimOAuthRefreshServer = mutation({
  args: {
    serverSecret: v.string(),
    connectionId: v.id('oauthConnections'),
    leaseId: v.string(),
    leaseMs: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);

    const row = await ctx.db.get(args.connectionId);
    if (!row) return { claimed: false as const, code: 'not_found' as const };
    if (row.status === 'revoked') return { claimed: false as const, code: 'revoked' as const };
    if (row.status === 'reauth_required') return { claimed: false as const, code: 'reauth_required' as const };

    const now = Date.now();
    const leaseMs = Math.min(60_000, Math.max(5_000, Math.trunc(args.leaseMs ?? 20_000)));
    if (row.refreshLeaseId && row.refreshLeaseId !== args.leaseId && (row.refreshLeaseExpiresAt ?? 0) > now) {
      return { claimed: false as const, code: 'refresh_in_progress' as const, retryAt: row.refreshLeaseExpiresAt ?? now };
    }

    await ctx.db.patch(row._id, {
      refreshLeaseId: args.leaseId,
      refreshLeaseExpiresAt: now + leaseMs,
      updatedAt: nowIso(),
    });
    return { claimed: true as const, expiresAt: row.expiresAt };
  },
});

/** Confirma el refresh: valida el lease y guarda el nuevo par de tokens cifrado. */
export const commitOAuthRefreshServer = mutation({
  args: {
    serverSecret: v.string(),
    connectionId: v.id('oauthConnections'),
    leaseId: v.string(),
    accessToken: cipherValidator,
    refreshToken: v.optional(cipherValidator),
    expiresAt: v.number(),
    scope: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);

    const row = await ctx.db.get(args.connectionId);
    if (!row) throw new ConvexError({ code: 'not_found', message: 'Conexión inexistente.' });
    if (row.refreshLeaseId !== args.leaseId) {
      throw new ConvexError({ code: 'lease_lost', message: 'El lease de refresh ya no es válido.' });
    }
    if (!Number.isFinite(args.expiresAt) || args.expiresAt <= Date.now()) {
      throw new ConvexError({ code: 'invalid_expiry', message: 'expiresAt debe ser futuro.' });
    }

    await ctx.db.patch(row._id, {
      status: 'active',
      accessTokenIv: args.accessToken.iv,
      accessTokenTag: args.accessToken.tag,
      accessTokenCiphertext: args.accessToken.ciphertext,
      ...(args.refreshToken
        ? {
            refreshTokenIv: args.refreshToken.iv,
            refreshTokenTag: args.refreshToken.tag,
            refreshTokenCiphertext: args.refreshToken.ciphertext,
          }
        : {}),
      ...(args.scope ? { scope: args.scope } : {}),
      expiresAt: args.expiresAt,
      refreshLeaseId: undefined,
      refreshLeaseExpiresAt: undefined,
      lastRefreshedAt: nowIso(),
      lastError: undefined,
      updatedBy: 'system:refresh',
      updatedAt: nowIso(),
    });
    return { ok: true as const };
  },
});

/** Libera el lease sin cambiar tokens (fallo de red, respuesta inválida). */
export const releaseOAuthRefreshServer = mutation({
  args: {
    serverSecret: v.string(),
    connectionId: v.id('oauthConnections'),
    leaseId: v.string(),
    error: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);

    const row = await ctx.db.get(args.connectionId);
    if (!row || row.refreshLeaseId !== args.leaseId) return { ok: false as const };
    await ctx.db.patch(row._id, {
      refreshLeaseId: undefined,
      refreshLeaseExpiresAt: undefined,
      ...(args.error ? { lastError: args.error.slice(0, 300) } : {}),
      updatedAt: nowIso(),
    });
    return { ok: true as const };
  },
});

/** Marca la conexión como inválida (refresh rechazado por el proveedor). */
export const markOAuthConnectionErrorServer = mutation({
  args: {
    serverSecret: v.string(),
    connectionId: v.id('oauthConnections'),
    error: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);

    const row = await ctx.db.get(args.connectionId);
    if (!row) return { ok: false as const };
    const needsReconnect = /invalid_grant|invalid_token|refresh_token_missing|token_expired|reauth/i.test(args.error);
    await ctx.db.patch(row._id, {
      status: needsReconnect ? 'reauth_required' : 'error',
      lastError: args.error.slice(0, 300),
      refreshLeaseId: undefined,
      refreshLeaseExpiresAt: undefined,
      updatedAt: nowIso(),
    });
    return { ok: true as const };
  },
});

/** Elimina la conexión de la organización. El borrado remoto lo hace la ruta. */
export const deleteOAuthConnectionServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    provider: v.string(),
    actorAddress: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    assertProvider(args.provider);
    await requireOrgRole(ctx, args.organizationId, args.actorAddress, 'admin');

    const row = await ctx.db
      .query('oauthConnections')
      .withIndex('by_org_provider', (q) =>
        q.eq('organizationId', args.organizationId).eq('provider', args.provider),
      )
      .first();
    if (!row) return { deleted: false as const };
    await ctx.db.delete(row._id);
    return { deleted: true as const };
  },
});

/** Estado de conexión para la UI: sin ciphertext. */
export const listOAuthConnectionsServer = query({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    actorAddress: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    await requireOrgRole(ctx, args.organizationId, args.actorAddress, 'operator');

    const rows = await ctx.db
      .query('oauthConnections')
      .withIndex('by_org', (q) => q.eq('organizationId', args.organizationId))
      .collect();

    return rows.map((row) => ({
      provider: row.provider,
      status: row.status,
      accountLabel: row.accountLabel ?? null,
      scope: row.scope,
      endpointUrl: row.endpointUrl,
      expiresAt: row.expiresAt,
      updatedAt: row.updatedAt,
      lastError: row.lastError ?? null,
    }));
  },
});
