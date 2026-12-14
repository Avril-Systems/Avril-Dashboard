/**
 * P2 — idempotencia persistente de turnos del kernel.
 *
 * Una fila por (organización, sesión, agente, idempotencyKey). Solo se accede
 * con el secreto de servidor; el kernel la usa para devolver un resultado ya
 * producido sin re-ejecutar el turno.
 */
import { mutation, query } from './_generated/server';
import { v } from 'convex/values';

function requireServerSecret(serverSecret: string | undefined): void {
  const expected = process.env.CONVEX_SERVER_SECRET;
  if (!expected || serverSecret !== expected) {
    throw new Error('Unauthorized: invalid or missing server secret.');
  }
}

export const getTurnResultServer = query({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    sessionId: v.string(),
    agentKey: v.string(),
    idempotencyKey: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const row = await ctx.db
      .query('harnessTurns')
      .withIndex('by_scope_key', (q) =>
        q
          .eq('organizationId', args.organizationId)
          .eq('sessionId', args.sessionId)
          .eq('agentKey', args.agentKey)
          .eq('idempotencyKey', args.idempotencyKey),
      )
      .first();
    return row ? { result: row.result } : null;
  },
});

export const claimTurnServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    sessionId: v.string(),
    agentKey: v.string(),
    idempotencyKey: v.string(),
    owner: v.string(),
    leaseMs: v.number(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const now = Date.now();
    const existing = await ctx.db
      .query('harnessTurns')
      .withIndex('by_scope_key', (q) =>
        q
          .eq('organizationId', args.organizationId)
          .eq('sessionId', args.sessionId)
          .eq('agentKey', args.agentKey)
          .eq('idempotencyKey', args.idempotencyKey),
      )
      .first();
    if (existing?.status === 'completed') {
      return { status: 'completed' as const, result: existing.result ?? null };
    }
    if (existing?.status === 'running' && (existing.leaseExpiresAt ?? 0) > now) {
      return { status: 'in_progress' as const };
    }
    const updatedAt = new Date(now).toISOString();
    if (existing) {
      await ctx.db.patch(existing._id, {
        status: 'running',
        claimedBy: args.owner,
        leaseExpiresAt: now + args.leaseMs,
        updatedAt,
      });
    } else {
      await ctx.db.insert('harnessTurns', {
        organizationId: args.organizationId,
        sessionId: args.sessionId,
        agentKey: args.agentKey,
        idempotencyKey: args.idempotencyKey,
        status: 'running',
        claimedBy: args.owner,
        leaseExpiresAt: now + args.leaseMs,
        createdAt: updatedAt,
        updatedAt,
      });
    }
    return { status: 'claimed' as const };
  },
});

export const releaseTurnClaimServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    sessionId: v.string(),
    agentKey: v.string(),
    idempotencyKey: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const existing = await ctx.db
      .query('harnessTurns')
      .withIndex('by_scope_key', (q) =>
        q
          .eq('organizationId', args.organizationId)
          .eq('sessionId', args.sessionId)
          .eq('agentKey', args.agentKey)
          .eq('idempotencyKey', args.idempotencyKey),
      )
      .first();
    if (existing) {
      await ctx.db.patch(existing._id, {
        status: 'failed',
        claimedBy: undefined,
        leaseExpiresAt: 0,
        updatedAt: new Date().toISOString(),
      });
    }
    return existing?._id ?? null;
  },
});

export const saveTurnResultServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    sessionId: v.string(),
    agentKey: v.string(),
    idempotencyKey: v.string(),
    result: v.any(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const now = new Date().toISOString();
    const existing = await ctx.db
      .query('harnessTurns')
      .withIndex('by_scope_key', (q) =>
        q
          .eq('organizationId', args.organizationId)
          .eq('sessionId', args.sessionId)
          .eq('agentKey', args.agentKey)
          .eq('idempotencyKey', args.idempotencyKey),
      )
      .first();
    if (existing) {
      await ctx.db.patch(existing._id, {
        result: args.result,
        status: 'completed',
        claimedBy: undefined,
        leaseExpiresAt: 0,
        updatedAt: now,
      });
      return existing._id;
    }
    return await ctx.db.insert('harnessTurns', {
      organizationId: args.organizationId,
      sessionId: args.sessionId,
      agentKey: args.agentKey,
      idempotencyKey: args.idempotencyKey,
      status: 'completed',
      result: args.result,
      createdAt: now,
      updatedAt: now,
    });
  },
});
