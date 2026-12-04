/**
 * Creación manual de una sesión de trabajo (Flujo 03: "Create from scratch").
 *
 * Deliberadamente mínimo:
 * - verifica membresía y rol en servidor (operator+)
 * - crea chat + orchestrationSessions en la organización activa
 * - NO genera blueprints, NO aprovisiona agentes, NO compra infraestructura,
 *   NO invoca el launcher (no escribe spawnRequestId ni vpsRef)
 */

import { mutation } from './_generated/server';
import { v } from 'convex/values';
import { atLeast, resolveActorRole } from './lib/extensionAccess';

const SERVER_SECRET_ENV = 'CONVEX_SERVER_SECRET';

function requireServerSecret(serverSecret: string | undefined) {
  const expected = process.env[SERVER_SECRET_ENV];
  if (!expected || serverSecret !== expected) {
    throw new Error('Unauthorized: invalid or missing server secret.');
  }
}

export const createSessionFromScratchServer = mutation({
  args: {
    serverSecret: v.string(),
    actorAddress: v.string(),
    organizationId: v.id('organizations'),
    name: v.string(),
    purpose: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);

    const address = args.actorAddress.trim().toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(address)) throw new Error('invalid_address');

    const role = await resolveActorRole(ctx, args.organizationId, address);
    if (!role) throw new Error('not_a_member');
    if (!atLeast(role, 'operator')) throw new Error('insufficient_role');

    const name = args.name.trim().slice(0, 80);
    if (name.length < 2) throw new Error('invalid_session_name');
    const purpose = args.purpose?.trim().slice(0, 280) || undefined;

    const now = new Date().toISOString();

    // Chat contenedor: sin `agentId`, para no crear agentes automáticamente.
    const chatId = await ctx.db.insert('chats', {
      title: name,
      organizationId: args.organizationId,
      createdAt: now,
      updatedAt: now,
    });

    const sessionId = await ctx.db.insert('orchestrationSessions', {
      organizationId: args.organizationId,
      chatId,
      companyName: name,
      purpose,
      status: 'active',
      createdAt: now,
      updatedAt: now,
    });

    return { sessionId, chatId };
  },
});
