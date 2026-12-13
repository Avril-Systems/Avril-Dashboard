/**
 * V3 — estado de trabajos asíncronos de capacidades externas.
 *
 * El `queue_id` es del proveedor y `download_url` es una URL pre-firmada
 * temporal. Ninguno de los dos se devuelve al modelo: el resultado de la tool
 * solo expone un `jobId` opaco (Id de Convex) y metadata segura.
 */

import { mutation, query } from './_generated/server';
import { v } from 'convex/values';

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

export const registerExtensionJobServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    sessionId: v.id('orchestrationSessions'),
    agentKey: v.string(),
    extensionKey: v.string(),
    toolId: v.string(),
    providerJobId: v.string(),
    model: v.string(),
    downloadUrl: v.optional(v.string()),
    activityId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const existing = await ctx.db
      .query('extensionJobs')
      .withIndex('by_provider_job', (q) => q.eq('providerJobId', args.providerJobId))
      .first();
    if (existing) {
      if (String(existing.organizationId) !== String(args.organizationId)) {
        throw new Error('job_org_mismatch');
      }
      return { jobId: existing._id, idempotent: true as const };
    }
    const timestamp = nowIso();
    const jobId = await ctx.db.insert('extensionJobs', {
      organizationId: args.organizationId,
      sessionId: args.sessionId,
      agentKey: args.agentKey,
      extensionKey: args.extensionKey.slice(0, 80),
      toolId: args.toolId.slice(0, 80),
      providerJobId: args.providerJobId.slice(0, 200),
      model: args.model.slice(0, 120),
      ...(args.downloadUrl ? { downloadUrl: args.downloadUrl.slice(0, 2_000) } : {}),
      status: 'queued',
      ...(args.activityId ? { activityId: args.activityId } : {}),
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    return { jobId, idempotent: false as const };
  },
});

export const getExtensionJobServer = query({
  args: {
    serverSecret: v.string(),
    jobId: v.id('extensionJobs'),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const job = await ctx.db.get(args.jobId);
    if (!job) return null;
    return {
      jobId: job._id,
      organizationId: job.organizationId,
      sessionId: job.sessionId,
      agentKey: job.agentKey,
      extensionKey: job.extensionKey,
      toolId: job.toolId,
      providerJobId: job.providerJobId,
      model: job.model,
      downloadUrl: job.downloadUrl ?? null,
      status: job.status,
      error: job.error ?? null,
      activityId: job.activityId ?? null,
    };
  },
});

export const updateExtensionJobStatusServer = mutation({
  args: {
    serverSecret: v.string(),
    jobId: v.id('extensionJobs'),
    status: v.union(
      v.literal('queued'),
      v.literal('processing'),
      v.literal('completed'),
      v.literal('failed'),
    ),
    error: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const job = await ctx.db.get(args.jobId);
    if (!job) return { ok: false as const, reason: 'not_found' as const };
    await ctx.db.patch(job._id, {
      status: args.status,
      ...(args.error ? { error: args.error.slice(0, 500) } : {}),
      updatedAt: nowIso(),
    });
    return { ok: true as const };
  },
});
