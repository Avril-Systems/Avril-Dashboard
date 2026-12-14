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
      await ctx.db.patch(existing._id, { result: args.result, updatedAt: now });
      return existing._id;
    }
    return await ctx.db.insert('harnessTurns', {
      organizationId: args.organizationId,
      sessionId: args.sessionId,
      agentKey: args.agentKey,
      idempotencyKey: args.idempotencyKey,
      result: args.result,
      createdAt: now,
      updatedAt: now,
    });
  },
});
