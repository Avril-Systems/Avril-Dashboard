/**
 * Creación manual de una sesión de trabajo (Flujo 03: "Create from scratch").
 *
 * Deliberadamente mínimo:
 * - verifica membresía y rol en servidor (operator+)
 * - crea chat + orchestrationSessions en la organización activa
 * - crea el orquestador nativo por defecto (idempotente)
 * - NO aprovisiona los cuatro arneses, NO compra infraestructura y NO invoca
 *   el launcher (no escribe spawnRequestId ni vpsRef)
 */

import { mutation } from './_generated/server';
import { v } from 'convex/values';
import { atLeast, resolveActorRole } from './lib/extensionAccess';
import { ensureWebFetchCapability } from './lib/onboarding';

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
      orchestratorAgentKey: 'swarm-strategy',
      createdAt: now,
      updatedAt: now,
    });

    // El orquestador nativo existe desde el primer momento. Es idempotente por
    // (sessionId, agentKey) y no aprovisiona los cuatro arneses.
    const existingOrchestrator = await ctx.db
      .query('orchestrationAgents')
      .withIndex('by_session_agentKey', (q) => q.eq('sessionId', sessionId).eq('agentKey', 'swarm-strategy'))
      .first();
    if (!existingOrchestrator) {
      await ctx.db.insert('orchestrationAgents', {
        sessionId,
        agentKey: 'swarm-strategy',
        name: 'Orquestador',
        role: 'orchestrator',
        status: 'idle',
        x: 420,
        y: 20,
        meta: { orchestrator: true },
        createdAt: now,
        updatedAt: now,
      });
    }

    // Capacidad de lectura web para investigar la URL inicial. Es una capacidad
    // existente de la organización; no se aprovisiona infraestructura.
    await ensureWebFetchCapability(
      ctx,
      args.organizationId,
      sessionId,
      'swarm-strategy',
      address,
      now
    );

    return { sessionId, chatId, orchestratorAgentKey: 'swarm-strategy' };
  },
});
