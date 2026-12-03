/**
 * Registro de capacidades, asignación por agente y autorización server-side (P2).
 *
 * Alcance deliberado de este bloque:
 * - Declara qué capacidades existen y quién puede usarlas.
 * - Decide si una invocación está autorizada.
 * - NO ejecuta nada: no hay llamadas externas, ni cola, ni escrituras de negocio.
 *
 * El ejecutor se conectará en un bloque posterior; aquí no se toca el worker.
 */

import { mutation, query } from './_generated/server';
import { v } from 'convex/values';
import {
  decideExtensionInvocation,
  isSafeCredentialRef,
  normalizeEndpoint,
  sanitizeAllowedTools,
  validateExtensionDefinition,
} from './lib/extensionPolicy';

const SERVER_SECRET_ENV = 'CONVEX_SERVER_SECRET';

function requireServerSecret(serverSecret: string | undefined) {
  const expected = process.env[SERVER_SECRET_ENV];
  if (!expected || serverSecret !== expected) {
    throw new Error('Unauthorized: invalid or missing server secret.');
  }
}

const extensionTypeValidator = v.union(
  v.literal('mcp'),
  v.literal('api'),
  v.literal('tool'),
  v.literal('skill'),
);

const extensionToolValidator = v.object({
  name: v.string(),
  permission: v.union(v.literal('read'), v.literal('write')),
  requiresHumanApproval: v.boolean(),
});

function nowIso() {
  return new Date().toISOString();
}

/**
 * Crea o actualiza una capacidad de la organización. Valida contra la política
 * (endpoint allowlisted, tools permitidas, escrituras con aprobación).
 */
export const upsertExtensionServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    key: v.string(),
    name: v.string(),
    type: extensionTypeValidator,
    endpointUrl: v.optional(v.string()),
    config: v.optional(v.any()),
    tools: v.array(extensionToolValidator),
    defaultCredentialRef: v.optional(v.string()),
    enabled: v.boolean(),
    actor: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);

    const validation = validateExtensionDefinition({
      key: args.key,
      name: args.name,
      type: args.type,
      endpointUrl: args.endpointUrl,
      tools: args.tools,
    });
    if (!validation.ok) {
      throw new Error(`invalid_extension: ${validation.errors.join('; ')}`);
    }
    if (args.defaultCredentialRef && !isSafeCredentialRef(args.defaultCredentialRef)) {
      throw new Error('invalid_credential_ref');
    }

    const organization = await ctx.db.get(args.organizationId);
    if (!organization) {
      throw new Error('organization_not_found');
    }

    const endpointUrl = args.endpointUrl ? normalizeEndpoint(args.endpointUrl) ?? undefined : undefined;
    const timestamp = nowIso();

    const existing = await ctx.db
      .query('extensions')
      .withIndex('by_org_key', (q) => q.eq('organizationId', args.organizationId).eq('key', args.key))
      .first();

    if (existing) {
      await ctx.db.patch(existing._id, {
        name: args.name,
        type: args.type,
        endpointUrl,
        config: args.config,
        tools: args.tools,
        defaultCredentialRef: args.defaultCredentialRef,
        enabled: args.enabled,
        updatedAt: timestamp,
      });
      return { extensionId: existing._id, created: false };
    }

    const extensionId = await ctx.db.insert('extensions', {
      organizationId: args.organizationId,
      key: args.key,
      name: args.name,
      type: args.type,
      endpointUrl,
      config: args.config,
      tools: args.tools,
      defaultCredentialRef: args.defaultCredentialRef,
      enabled: args.enabled,
      createdBy: args.actor,
      createdAt: timestamp,
      updatedAt: timestamp,
    });

    return { extensionId, created: true };
  },
});

/** Catálogo de capacidades de una organización. */
export const listExtensionsServer = query({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);

    const rows = await ctx.db
      .query('extensions')
      .withIndex('by_org', (q) => q.eq('organizationId', args.organizationId))
      .collect();

    return rows.map((row) => ({
      extensionId: row._id,
      key: row.key,
      name: row.name,
      type: row.type,
      endpointUrl: row.endpointUrl,
      tools: row.tools,
      enabled: row.enabled,
      updatedAt: row.updatedAt,
    }));
  },
});

/**
 * Asigna una capacidad a un agente dentro de una sesión. Exige que la sesión
 * pertenezca a la organización y que el agente exista en esa sesión.
 */
export const assignExtensionToAgentServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    sessionId: v.id('orchestrationSessions'),
    agentKey: v.string(),
    extensionId: v.id('extensions'),
    enabled: v.boolean(),
    allowedTools: v.array(v.string()),
    credentialRef: v.optional(v.string()),
    actor: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);

    const session = await ctx.db.get(args.sessionId);
    if (!session) {
      throw new Error('session_not_found');
    }
    if (String(session.organizationId) !== String(args.organizationId)) {
      throw new Error('session_org_mismatch');
    }

    const agent = await ctx.db
      .query('orchestrationAgents')
      .withIndex('by_session_agentKey', (q) => q.eq('sessionId', args.sessionId).eq('agentKey', args.agentKey))
      .first();
    if (!agent) {
      throw new Error('agent_not_in_session');
    }

    const extension = await ctx.db.get(args.extensionId);
    if (!extension) {
      throw new Error('extension_not_found');
    }
    if (String(extension.organizationId) !== String(args.organizationId)) {
      throw new Error('extension_org_mismatch');
    }
    if (args.credentialRef && !isSafeCredentialRef(args.credentialRef)) {
      throw new Error('invalid_credential_ref');
    }

    const allowedTools = sanitizeAllowedTools(
      { key: extension.key, name: extension.name, type: extension.type, endpointUrl: extension.endpointUrl, tools: extension.tools },
      args.allowedTools,
    );
    if (allowedTools.length === 0) {
      throw new Error('no_allowed_tools');
    }

    const timestamp = nowIso();
    const existing = await ctx.db
      .query('agentExtensionAssignments')
      .withIndex('by_scope_extension', (q) =>
        q.eq('sessionId', args.sessionId).eq('agentKey', args.agentKey).eq('extensionId', args.extensionId),
      )
      .first();

    if (existing) {
      await ctx.db.patch(existing._id, {
        enabled: args.enabled,
        allowedTools,
        credentialRef: args.credentialRef,
        updatedBy: args.actor,
        updatedAt: timestamp,
      });
      return { assignmentId: existing._id, created: false, allowedTools };
    }

    const assignmentId = await ctx.db.insert('agentExtensionAssignments', {
      organizationId: args.organizationId,
      sessionId: args.sessionId,
      agentKey: args.agentKey,
      extensionId: args.extensionId,
      enabled: args.enabled,
      allowedTools,
      credentialRef: args.credentialRef,
      updatedBy: args.actor,
      createdAt: timestamp,
      updatedAt: timestamp,
    });

    return { assignmentId, created: true, allowedTools };
  },
});

/** Habilita o deshabilita una asignación existente. */
export const setAssignmentEnabledServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    assignmentId: v.id('agentExtensionAssignments'),
    enabled: v.boolean(),
    actor: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);

    const assignment = await ctx.db.get(args.assignmentId);
    if (!assignment) {
      throw new Error('assignment_not_found');
    }
    if (String(assignment.organizationId) !== String(args.organizationId)) {
      throw new Error('assignment_org_mismatch');
    }

    await ctx.db.patch(args.assignmentId, {
      enabled: args.enabled,
      updatedBy: args.actor,
      updatedAt: nowIso(),
    });

    return { assignmentId: args.assignmentId, enabled: args.enabled };
  },
});

/** Capacidades asignadas a un agente concreto de una sesión. */
export const listSessionExtensionsServer = query({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    sessionId: v.id('orchestrationSessions'),
    agentKey: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);

    const session = await ctx.db.get(args.sessionId);
    if (!session || String(session.organizationId) !== String(args.organizationId)) {
      throw new Error('session_not_found');
    }

    const assignments = await ctx.db
      .query('agentExtensionAssignments')
      .withIndex('by_session_agent', (q) => q.eq('sessionId', args.sessionId).eq('agentKey', args.agentKey))
      .collect();

    const results = [];
    for (const assignment of assignments) {
      const extension = await ctx.db.get(assignment.extensionId);
      if (!extension) continue;
      results.push({
        assignmentId: assignment._id,
        extensionId: extension._id,
        key: extension.key,
        name: extension.name,
        type: extension.type,
        endpointUrl: extension.endpointUrl,
        extensionEnabled: extension.enabled,
        assignmentEnabled: assignment.enabled,
        allowedTools: assignment.allowedTools,
      });
    }
    return results;
  },
});

/**
 * Decide si `(agentKey, extensionId, toolId)` está autorizado en una sesión.
 * Es una query sin efectos: no encola, no ejecuta y no escribe nada.
 */
export const authorizeExtensionInvocationServer = query({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    sessionId: v.id('orchestrationSessions'),
    agentKey: v.string(),
    extensionId: v.id('extensions'),
    toolId: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);

    const session = await ctx.db.get(args.sessionId);
    const sessionBelongsToOrganization =
      Boolean(session) && String(session?.organizationId) === String(args.organizationId);

    const extension = await ctx.db.get(args.extensionId);
    if (!extension) {
      return { allowed: false as const, code: 'extension_not_found' as const, requiresProposal: false };
    }

    const agent = await ctx.db
      .query('orchestrationAgents')
      .withIndex('by_session_agentKey', (q) => q.eq('sessionId', args.sessionId).eq('agentKey', args.agentKey))
      .first();

    const assignment = await ctx.db
      .query('agentExtensionAssignments')
      .withIndex('by_scope_extension', (q) =>
        q.eq('sessionId', args.sessionId).eq('agentKey', args.agentKey).eq('extensionId', args.extensionId),
      )
      .first();

    const decision = decideExtensionInvocation({
      context: {
        organizationId: String(args.organizationId),
        sessionId: String(args.sessionId),
        agentKey: args.agentKey,
        sessionBelongsToOrganization,
        agentExistsInSession: Boolean(agent),
      },
      extension: {
        key: extension.key,
        name: extension.name,
        type: extension.type,
        endpointUrl: extension.endpointUrl,
        tools: extension.tools,
        enabled: extension.enabled,
      },
      assignment: assignment
        ? {
            organizationId: String(assignment.organizationId),
            sessionId: String(assignment.sessionId),
            agentKey: assignment.agentKey,
            enabled: assignment.enabled,
            allowedTools: assignment.allowedTools,
          }
        : null,
      toolId: args.toolId,
    });

    return decision;
  },
});
