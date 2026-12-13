/**
 * G5 — artefactos de capacidades externas en Convex Storage.
 *
 * El binario se sube con una URL de un solo uso generada por mutación; el
 * documento guarda metadata, hash y atribución completa. Las lecturas validan
 * organización y retención y devuelven una URL, nunca `storageId` ni base64.
 */

import { mutation, query } from './_generated/server';
import { v } from 'convex/values';
import { requireOrgRole } from './lib/extensionAccess';
import {
  MAX_ARTIFACT_BYTES,
  isAllowedArtifactMime,
  isArtifactExpired,
  sanitizeArtifactName,
  retentionUntil,
} from './lib/extensionArtifacts';

const SERVER_SECRET_ENV = 'CONVEX_SERVER_SECRET';

function requireServerSecret(serverSecret: string | undefined) {
  const expected = process.env[SERVER_SECRET_ENV];
  if (!expected || serverSecret !== expected) {
    throw new Error('Unauthorized: invalid or missing server secret.');
  }
}

function nowIso() {
  return new Date().toISOString();
}

function safeText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

/**
 * Crea la fila pendiente y una URL de subida de un solo uso. La llama el worker
 * cuando la tool devuelve un artefacto.
 */
export const createExtensionArtifactUploadServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    activityId: v.string(),
    sessionId: v.id('orchestrationSessions'),
    agentKey: v.string(),
    extensionKey: v.string(),
    toolId: v.string(),
    name: v.string(),
    mimeType: v.string(),
    bytes: v.number(),
    sha256: v.string(),
    retentionDays: v.number(),
    preview: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const activity = await ctx.db
      .query('harnessActivities')
      .withIndex('by_activity', (q) => q.eq('activityId', args.activityId))
      .first();
    if (!activity) throw new Error('activity_not_found');
    if (activity.status !== 'running') throw new Error('activity_not_running');
    if (
      String(activity.organizationId ?? '') !== String(args.organizationId) ||
      String(activity.sessionId ?? '') !== String(args.sessionId) ||
      String(activity.agentKey ?? '') !== args.agentKey
    ) {
      throw new Error('activity_scope_mismatch');
    }
    const activityInput = (activity.input ?? {}) as Record<string, unknown>;
    if (
      String(activityInput.extensionKey ?? '') !== args.extensionKey ||
      String(activityInput.toolId ?? '') !== args.toolId
    ) {
      throw new Error('activity_extension_mismatch');
    }
    if (!Number.isFinite(args.bytes) || args.bytes <= 0 || args.bytes > MAX_ARTIFACT_BYTES) {
      throw new Error('artifact_size_out_of_range');
    }
    if (!isAllowedArtifactMime(args.mimeType)) throw new Error('artifact_mime_not_allowed');
    if (!/^[a-f0-9]{64}$/i.test(args.sha256)) throw new Error('artifact_sha_invalid');

    const now = Date.now();
    const timestamp = nowIso();
    const artifactId = await ctx.db.insert('extensionArtifacts', {
      organizationId: args.organizationId,
      activityId: args.activityId,
      sessionId: args.sessionId,
      agentKey: args.agentKey,
      extensionKey: safeText(args.extensionKey, 80),
      toolId: safeText(args.toolId, 80),
      status: 'pending',
      name: sanitizeArtifactName(args.name, args.mimeType),
      mimeType: args.mimeType,
      bytes: args.bytes,
      sha256: args.sha256.toLowerCase(),
      ...(args.preview ? { preview: args.preview.slice(0, 2_000) } : {}),
      retentionUntil: retentionUntil(now, args.retentionDays),
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    const uploadUrl = await ctx.storage.generateUploadUrl();
    return { artifactId, uploadUrl };
  },
});

/** Cierra la subida: valida que el storage exista y publica la fila. */
export const finalizeExtensionArtifactServer = mutation({
  args: {
    serverSecret: v.string(),
    artifactId: v.id('extensionArtifacts'),
    storageId: v.string(),
    bytes: v.number(),
    sha256: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const artifact = await ctx.db.get(args.artifactId);
    if (!artifact) throw new Error('artifact_not_found');
    if (artifact.status !== 'pending') return { ok: true as const, idempotent: true as const };
    if (!Number.isFinite(args.bytes) || args.bytes <= 0 || args.bytes > MAX_ARTIFACT_BYTES) {
      throw new Error('artifact_size_out_of_range');
    }
    if (!/^[a-f0-9]{64}$/i.test(args.sha256)) throw new Error('artifact_sha_invalid');
    const url = await ctx.storage.getUrl(args.storageId as any);
    if (!url) throw new Error('storage_not_found');
    const timestamp = nowIso();
    await ctx.db.patch(artifact._id, {
      storageId: args.storageId,
      status: 'available',
      bytes: args.bytes,
      sha256: args.sha256.toLowerCase(),
      updatedAt: timestamp,
    });
    return { ok: true as const, idempotent: false as const, artifactId: artifact._id };
  },
});

function publicArtifact(row: any, url: string | null) {
  return {
    artifactId: row._id,
    activityId: row.activityId,
    extensionKey: row.extensionKey,
    toolId: row.toolId,
    name: row.name,
    mimeType: row.mimeType,
    bytes: row.bytes,
    sha256: row.sha256,
    preview: row.preview ?? null,
    url,
    createdAt: row.createdAt,
    retentionUntil: row.retentionUntil,
    sessionId: row.sessionId,
    agentKey: row.agentKey,
  };
}

/**
 * Artefactos de la organización. Cualquier agente autorizado de la misma
 * organización puede listarlos y reutilizarlos; no se limita a su actividad.
 */
export const listExtensionArtifactsServer = query({
  args: {
    serverSecret: v.string(),
    actorAddress: v.string(),
    organizationId: v.id('organizations'),
    sessionId: v.optional(v.id('orchestrationSessions')),
    agentKey: v.optional(v.string()),
    activityId: v.optional(v.string()),
    extensionKey: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    await requireOrgRole(ctx, args.organizationId, args.actorAddress, 'operator');
    const take = Math.max(1, Math.min(args.limit ?? 20, 100));
    const rows = args.activityId
      ? await ctx.db
          .query('extensionArtifacts')
          .withIndex('by_org_activity', (q) =>
            q.eq('organizationId', args.organizationId).eq('activityId', args.activityId as string),
          )
          .order('desc')
          .take(take * 3)
      : await ctx.db
          .query('extensionArtifacts')
          .withIndex('by_org_createdAt', (q) => q.eq('organizationId', args.organizationId))
          .order('desc')
          .take(take * 5);

    const now = Date.now();
    const filtered = rows
      .filter((row) => row.status === 'available' && !isArtifactExpired(row, now))
      .filter((row) => (args.sessionId ? String(row.sessionId) === String(args.sessionId) : true))
      .filter((row) => (args.agentKey ? row.agentKey === args.agentKey : true))
      .filter((row) => (args.extensionKey ? row.extensionKey === args.extensionKey : true))
      .slice(0, take);

    const out = [];
    for (const row of filtered) {
      const url = row.storageId ? await ctx.storage.getUrl(row.storageId as any) : null;
      out.push(publicArtifact(row, url));
    }
    return out;
  },
});

/** Metadata + URL de un artefacto de la misma organización (autorizado). */
export const getExtensionArtifactServer = query({
  args: {
    serverSecret: v.string(),
    actorAddress: v.string(),
    artifactId: v.id('extensionArtifacts'),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const artifact = await ctx.db.get(args.artifactId);
    if (!artifact) return null;
    await requireOrgRole(ctx, artifact.organizationId, args.actorAddress, 'operator');
    if (artifact.status !== 'available' || isArtifactExpired(artifact)) return null;
    const url = artifact.storageId ? await ctx.storage.getUrl(artifact.storageId as any) : null;
    return publicArtifact(artifact, url);
  },
});

/**
 * Purga de retención. No se ejecuta automáticamente desde una lectura: la
 * llamada un script operativo y borra el binario y la referencia.
 */
export const purgeExpiredExtensionArtifactsServer = mutation({
  args: {
    serverSecret: v.string(),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const take = Math.max(1, Math.min(args.limit ?? 50, 200));
    const now = Date.now();
    const rows = await ctx.db
      .query('extensionArtifacts')
      .withIndex('by_retention', (q) => q.lt('retentionUntil', now))
      .take(take);
    let purged = 0;
    for (const row of rows) {
      if (row.status !== 'available' && row.status !== 'expired') continue;
      if (row.storageId) {
        try {
          await ctx.storage.delete(row.storageId as any);
        } catch {
          // El binario ya no existe: se limpia la referencia igualmente.
        }
      }
      await ctx.db.patch(row._id, {
        status: 'deleted',
        storageId: undefined,
        updatedAt: nowIso(),
      });
      purged += 1;
    }
    return { purged };
  },
});
