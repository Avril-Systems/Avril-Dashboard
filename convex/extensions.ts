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
import { ConvexError, v } from 'convex/values';
import { requireOrgRole } from './lib/extensionAccess';
import { resolveExtensionExecutionLane, resolveExtensionHarnessType } from './lib/extensionAttribution';
import { buildExtensionIdempotencyKey } from './lib/activityIdempotency';
import { consumeIntegrationQuota, resolveDailyQuota } from './lib/integrationQuota';
import { isGatewayActorId, isGatewayEndpoint, isGatewayProviderId } from './lib/gatewayProviders';
import { isCredentialRefAllowed } from './lib/extensionCredentials';
import {
  EXTENSION_WRITE_PROPOSAL_TOOL,
  canonicalJson,
  validateExtensionApproval,
} from './lib/extensionApproval';
import {
  decideBudgetReservation,
  extractCostQuote,
  pickQuoteArgs,
  quoteArgsCanonical,
  quoteExpiresAt,
  utcDay,
} from './lib/extensionCosts';
import {
  decideExtensionInvocation,
  isSafeCredentialRef,
  isSafeAuthHeader,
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
  inputSchema: v.optional(v.any()),
  cost: v.optional(v.union(v.literal('none'), v.literal('metered'))),
  quoteToolId: v.optional(v.string()),
  quoteArgKeys: v.optional(v.array(v.string())),
  requiresCredential: v.optional(v.boolean()),
  quoteArgs: v.optional(v.any()),
});

function nowIso() {
  return new Date().toISOString();
}

/** Tope diario en USD: configuración de la capacidad o variable de entorno. */
function resolveUsdCap(config: unknown, fallback: string | undefined): number | null {
  const configured =
    config && typeof config === 'object' && !Array.isArray(config)
      ? (config as Record<string, unknown>).maxDailyUsd
      : undefined;
  const value = Number(configured ?? fallback ?? '');
  return Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * Crea o actualiza una capacidad de la organización. Valida contra la política
 * (endpoint allowlisted, tools permitidas, escrituras con aprobación).
 */
export const upsertExtensionServer = mutation({
  args: {
    serverSecret: v.string(),
    actorAddress: v.string(),
    organizationId: v.id('organizations'),
    key: v.string(),
    name: v.string(),
    type: extensionTypeValidator,
    endpointUrl: v.optional(v.string()),
    transport: v.optional(v.union(v.literal('http'), v.literal('stdio'))),
    stdioServerId: v.optional(v.string()),
    config: v.optional(v.any()),
    tools: v.array(extensionToolValidator),
    defaultCredentialRef: v.optional(v.string()),
    authMode: v.optional(v.union(v.literal('none'), v.literal('api_key'), v.literal('oauth'), v.literal('gateway'))),
    authProvider: v.optional(v.string()),
    authActorId: v.optional(v.string()),
    authHeaderName: v.optional(v.string()),
    enabled: v.boolean(),
    actor: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    await requireOrgRole(ctx, args.organizationId, args.actorAddress, 'admin');

    const validation = validateExtensionDefinition({
      key: args.key,
      name: args.name,
      type: args.type,
      endpointUrl: args.endpointUrl,
      transport: args.transport,
      stdioServerId: args.stdioServerId,
      tools: args.tools,
      authMode: args.authMode,
      authProvider: args.authProvider,
      authActorId: args.authActorId,
      authHeaderName: args.authHeaderName,
    });
    if (!validation.ok) {
      throw new Error(`invalid_extension: ${validation.errors.join('; ')}`);
    }
    if (args.defaultCredentialRef) {
      if (!isSafeCredentialRef(args.defaultCredentialRef)) {
        throw new Error('invalid_credential_ref');
      }
      // `api_key` solo puede resolver env vars del namespace del proveedor y,
      // cuando es específica, atadas a esta organización.
      if ((args.authMode ?? 'none') === 'api_key') {
        if (
          !isCredentialRefAllowed({
            provider: args.authProvider,
            credentialRef: args.defaultCredentialRef,
            organizationId: String(args.organizationId),
          })
        ) {
          throw new Error('credential_ref_not_allowed_for_provider_or_org');
        }
      }
    }
    if (args.authHeaderName && !isSafeAuthHeader(args.authHeaderName)) {
      throw new Error('invalid_auth_header');
    }

    const organization = await ctx.db.get(args.organizationId);
    if (!organization) {
      throw new Error('organization_not_found');
    }

    const endpointUrl = args.endpointUrl ? normalizeEndpoint(args.endpointUrl) ?? undefined : undefined;
    const timestamp = nowIso();

    if (args.authMode === 'gateway') {
      const target = await ctx.db
        .query('gatewayTargets')
        .withIndex('by_org_provider', (q) =>
          q.eq('organizationId', args.organizationId).eq('provider', args.authProvider ?? ''),
        )
        .first();
      if (!target || !target.enabled) throw new Error('gateway_target_not_configured');
      if (target.endpointUrl !== endpointUrl || target.actorId !== args.authActorId) {
        throw new Error('gateway_target_mismatch');
      }
    }

    const existing = await ctx.db
      .query('extensions')
      .withIndex('by_org_key', (q) => q.eq('organizationId', args.organizationId).eq('key', args.key))
      .first();

    if (existing) {
      await ctx.db.patch(existing._id, {
        name: args.name,
        type: args.type,
        endpointUrl,
        transport: args.transport ?? 'http',
        stdioServerId: (args.transport ?? 'http') === 'stdio' ? args.stdioServerId : undefined,
        config: args.config,
        tools: args.tools,
        defaultCredentialRef: args.defaultCredentialRef,
        authMode: args.authMode ?? 'none',
        authProvider: args.authMode && args.authMode !== 'none' ? args.authProvider : undefined,
        authActorId: args.authMode === 'gateway' ? args.authActorId : undefined,
        authHeaderName: args.authHeaderName,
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
      transport: args.transport ?? 'http',
      stdioServerId: (args.transport ?? 'http') === 'stdio' ? args.stdioServerId : undefined,
      config: args.config,
      tools: args.tools,
      defaultCredentialRef: args.defaultCredentialRef,
      authMode: args.authMode ?? 'none',
      authProvider: args.authMode && args.authMode !== 'none' ? args.authProvider : undefined,
      authActorId: args.authMode === 'gateway' ? args.authActorId : undefined,
      authHeaderName: args.authHeaderName,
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
    actorAddress: v.string(),
    organizationId: v.id('organizations'),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    await requireOrgRole(ctx, args.organizationId, args.actorAddress, 'operator');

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
      transport: row.transport ?? 'http',
      stdioServerId: row.stdioServerId ?? null,
      authMode: row.authMode ?? 'none',
      authProvider: row.authProvider ?? null,
      authActorId: row.authActorId ?? null,
      authHeaderName: row.authHeaderName ?? null,
      tools: row.tools,
      enabled: row.enabled,
      updatedAt: row.updatedAt,
    }));
  },
});

/**
 * Target autorizado por organización para un gateway gestionado.
 * El endpoint y el actor los fija un admin; el resto del sistema solo puede
 * usar exactamente esos valores.
 */
export const upsertGatewayTargetServer = mutation({
  args: {
    serverSecret: v.string(),
    actorAddress: v.string(),
    organizationId: v.id('organizations'),
    provider: v.string(),
    endpointUrl: v.string(),
    actorId: v.string(),
    enabled: v.boolean(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    await requireOrgRole(ctx, args.organizationId, args.actorAddress, 'admin');

    if (!isGatewayProviderId(args.provider)) throw new Error('unsupported_gateway_provider');
    if (!isGatewayEndpoint(args.provider, args.endpointUrl)) throw new Error('gateway_endpoint_not_allowed');
    if (!isGatewayActorId(args.actorId)) throw new Error('invalid_gateway_actor');

    const organization = await ctx.db.get(args.organizationId);
    if (!organization) throw new Error('organization_not_found');

    const endpointUrl = normalizeEndpoint(args.endpointUrl) ?? args.endpointUrl;
    const timestamp = nowIso();
    const existing = await ctx.db
      .query('gatewayTargets')
      .withIndex('by_org_provider', (q) =>
        q.eq('organizationId', args.organizationId).eq('provider', args.provider),
      )
      .first();

    if (existing) {
      await ctx.db.patch(existing._id, {
        endpointUrl,
        actorId: args.actorId,
        enabled: args.enabled,
        updatedAt: timestamp,
      });
      return { targetId: existing._id, created: false as const };
    }
    const targetId = await ctx.db.insert('gatewayTargets', {
      organizationId: args.organizationId,
      provider: args.provider,
      endpointUrl,
      actorId: args.actorId,
      enabled: args.enabled,
      createdBy: args.actorAddress.toLowerCase(),
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    return { targetId, created: true as const };
  },
});

/** Target autorizado (server-only). */
export const getGatewayTargetServer = query({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    provider: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const target = await ctx.db
      .query('gatewayTargets')
      .withIndex('by_org_provider', (q) =>
        q.eq('organizationId', args.organizationId).eq('provider', args.provider),
      )
      .first();
    if (!target) return null;
    return {
      targetId: target._id,
      organizationId: target.organizationId,
      provider: target.provider,
      endpointUrl: target.endpointUrl,
      actorId: target.actorId,
      enabled: target.enabled,
      updatedAt: target.updatedAt,
    };
  },
});

/** Comprueba rol admin antes de una operación con red (descubrimiento). */
export const assertExtensionAdminServer = query({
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
 * Asigna una capacidad a un agente dentro de una sesión. Exige que la sesión
 * pertenezca a la organización y que el agente exista en esa sesión.
 */
export const assignExtensionToAgentServer = mutation({
  args: {
    serverSecret: v.string(),
    actorAddress: v.string(),
    organizationId: v.optional(v.id('organizations')),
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
    if (args.organizationId && String(session.organizationId) !== String(args.organizationId)) {
      throw new Error('session_org_mismatch');
    }
    const organizationId = session.organizationId;
    await requireOrgRole(ctx, organizationId, args.actorAddress, 'admin');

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
    if (String(extension.organizationId) !== String(organizationId)) {
      throw new Error('extension_org_mismatch');
    }
    if (args.credentialRef && !isSafeCredentialRef(args.credentialRef)) {
      throw new Error('invalid_credential_ref');
    }
    if (args.credentialRef && (extension.authMode ?? 'none') === 'api_key') {
      if (
        !isCredentialRefAllowed({
          provider: extension.authProvider,
          credentialRef: args.credentialRef,
          organizationId: String(organizationId),
        })
      ) {
        throw new Error('credential_ref_not_allowed_for_provider_or_org');
      }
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
      organizationId,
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
    actorAddress: v.string(),
    organizationId: v.optional(v.id('organizations')),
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
    if (args.organizationId && String(assignment.organizationId) !== String(args.organizationId)) {
      throw new Error('assignment_org_mismatch');
    }
    await requireOrgRole(ctx, assignment.organizationId, args.actorAddress, 'admin');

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
    actorAddress: v.string(),
    organizationId: v.optional(v.id('organizations')),
    sessionId: v.id('orchestrationSessions'),
    agentKey: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);

    const session = await ctx.db.get(args.sessionId);
    if (!session) {
      throw new Error('session_not_found');
    }
    if (args.organizationId && String(session.organizationId) !== String(args.organizationId)) {
      throw new Error('session_org_mismatch');
    }
    await requireOrgRole(ctx, session.organizationId, args.actorAddress, 'operator');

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
        transport: extension.transport ?? 'http',
        stdioServerId: extension.stdioServerId ?? null,
        authMode: extension.authMode ?? 'none',
        authProvider: extension.authProvider ?? null,
        tools: extension.tools,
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
    actorAddress: v.string(),
    organizationId: v.id('organizations'),
    sessionId: v.id('orchestrationSessions'),
    agentKey: v.string(),
    extensionId: v.id('extensions'),
    toolId: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    await requireOrgRole(ctx, args.organizationId, args.actorAddress, 'operator');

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
        organizationId: String(extension.organizationId),
        key: extension.key,
        name: extension.name,
        type: extension.type,
        endpointUrl: extension.endpointUrl,
        transport: extension.transport ?? 'http',
        stdioServerId: extension.stdioServerId,
        tools: extension.tools,
        authMode: extension.authMode ?? 'none',
        authProvider: extension.authProvider,
        authActorId: extension.authActorId,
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

/**
 * Encola una invocación de capacidad reutilizando la cola existente
 * (`harnessActivities`) y el mismo contrato de eventos. No ejecuta nada:
 * el worker la recogerá y la ejecutará con su adaptador.
 *
 * Rechaza escrituras: en este bloque ninguna tool `write` puede solicitarse.
 */
export const enqueueExtensionInvocationServer = mutation({
  args: {
    serverSecret: v.string(),
    actorAddress: v.string(),
    tenantId: v.string(),
    workspaceId: v.string(),
    organizationId: v.optional(v.id('organizations')),
    sessionId: v.id('orchestrationSessions'),
    agentKey: v.string(),
    extensionId: v.id('extensions'),
    toolId: v.string(),
    args: v.optional(v.any()),
    /** Propuesta confirmada que autoriza esta escritura (G3). */
    approvalProposalId: v.optional(v.id('agentToolProposals')),
    /** G4 — actividad de cotización completada que autoriza el monto. */
    quoteActivityId: v.optional(v.string()),
    /** G4 — metadata de una actividad de cotización (solo server-side). */
    quoteForToolId: v.optional(v.string()),
    quoteForArgsCanonical: v.optional(v.string()),
    /** G4 — misión activa a la que se imputa el costo (opcional). */
    missionId: v.optional(v.id('agentMissions')),
    harnessType: v.optional(v.string()),
    /** Fuerza una ejecución nueva aunque exista una equivalente pendiente/en ejecución. */
    forceNew: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);

    const session = await ctx.db.get(args.sessionId);
    if (!session) {
      throw new Error('session_not_found');
    }
    if (args.organizationId && String(session.organizationId) !== String(args.organizationId)) {
      throw new Error('session_org_mismatch');
    }
    const organizationId = session.organizationId;
    await requireOrgRole(ctx, organizationId, args.actorAddress, 'operator');

    if (args.missionId) {
      const mission = await ctx.db.get(args.missionId);
      if (!mission) {
        throw new ConvexError({ code: 'mission_not_found', message: 'La misión no existe.' });
      }
      if (
        String(mission.organizationId) !== String(organizationId) ||
        String(mission.sessionId) !== String(args.sessionId)
      ) {
        throw new ConvexError({
          code: 'mission_scope_mismatch',
          message: 'La misión pertenece a otra organización o sesión.',
        });
      }
      if (mission.status !== 'active') {
        throw new ConvexError({ code: 'mission_not_active', message: 'La misión no está activa.' });
      }
    }

    const extension = await ctx.db.get(args.extensionId);
    if (!extension) {
      throw new ConvexError({ code: 'extension_not_found', message: 'La capacidad no existe.' });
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
        organizationId: String(organizationId),
        sessionId: String(args.sessionId),
        agentKey: args.agentKey,
        sessionBelongsToOrganization: true,
        agentExistsInSession: Boolean(agent),
      },
      extension: {
        organizationId: String(extension.organizationId),
        key: extension.key,
        name: extension.name,
        type: extension.type,
        endpointUrl: extension.endpointUrl,
        transport: extension.transport ?? 'http',
        stdioServerId: extension.stdioServerId,
        tools: extension.tools,
        authMode: extension.authMode ?? 'none',
        authProvider: extension.authProvider,
        authActorId: extension.authActorId,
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

    if (!decision.allowed) {
      throw new ConvexError({ code: 'extension_denied', message: `Invocación no autorizada: ${decision.code}.` });
    }

    // Metadata de cotización: solo una tool read puede declarar para qué
    // operación metered cotiza, y el target debe ser metered de esta capacidad.
    if (args.quoteForToolId || args.quoteForArgsCanonical) {
      if (decision.tool?.permission !== 'read') {
        throw new ConvexError({
          code: 'quote_metadata_not_allowed',
          message: 'Solo una tool de lectura puede emitir una cotización.',
        });
      }
      const quotedTarget = extension.tools.find((tool) => tool.name === args.quoteForToolId);
      if (
        !quotedTarget ||
        quotedTarget.cost !== 'metered' ||
        quotedTarget.quoteToolId !== args.toolId ||
        !args.quoteForArgsCanonical
      ) {
        throw new ConvexError({
          code: 'quote_metadata_invalid',
          message: 'La cotización no corresponde a una operación metered de esta capacidad.',
        });
      }
    }
    let approvedProposalId: typeof args.approvalProposalId | null = null;
    if (decision.requiresProposal) {
      if (!args.approvalProposalId) {
        throw new ConvexError({
          code: 'write_requires_proposal',
          message: 'Las escrituras externas requieren una propuesta confirmada (`propose_extension_action`).',
        });
      }
      const proposal = await ctx.db.get(args.approvalProposalId);
      const approval = validateExtensionApproval({
        proposal: proposal
          ? {
              status: proposal.status,
              organizationId: String(proposal.organizationId),
              sessionId: String(proposal.sessionId),
              agentKey: proposal.agentKey,
              tool: proposal.tool,
              args: proposal.args,
              expiresAt: proposal.expiresAt,
              approvalActivityId: proposal.approvalActivityId ?? null,
            }
          : null,
        context: {
          organizationId: String(organizationId),
          sessionId: String(args.sessionId),
          agentKey: args.agentKey,
          extensionKey: extension.key,
          toolId: args.toolId,
          args: args.args ?? {},
          now: Date.now(),
        },
      });
      if (!approval.ok) {
        throw new ConvexError({
          code: 'approval_rejected',
          message: `${approval.code}: ${approval.message}`,
        });
      }
      if (proposal) approvedProposalId = proposal._id;
    } else if (args.approvalProposalId) {
      throw new ConvexError({
        code: 'approval_not_applicable',
        message: 'Una lectura no consume aprobaciones de escritura.',
      });
    }

    const input = {
      extensionId: String(args.extensionId),
      extensionKey: extension.key,
      toolId: args.toolId,
      args: args.args ?? {},
      organizationId: String(organizationId),
      sessionId: String(args.sessionId),
      agentKey: args.agentKey,
      requestedBy: args.actorAddress.toLowerCase(),
      ...(decision.requiresProposal
        ? { nonRetryable: true, effect: 'external_write', approvalTool: EXTENSION_WRITE_PROPOSAL_TOOL }
        : {}),
      ...(args.approvalProposalId ? { approvalProposalId: String(args.approvalProposalId) } : {}),
      ...(args.quoteActivityId ? { quoteActivityId: String(args.quoteActivityId) } : {}),
      ...(args.quoteForToolId ? { quoteForToolId: String(args.quoteForToolId) } : {}),
      ...(args.quoteForArgsCanonical ? { quoteForArgsCanonical: String(args.quoteForArgsCanonical) } : {}),
    };
    const inputJson = JSON.stringify(input);
    if (inputJson.length > 32_000) {
      throw new ConvexError({ code: 'input_too_large', message: 'El input de la invocación es demasiado grande.' });
    }

    const harnessType = resolveExtensionHarnessType(args.harnessType, agent?.role);
    const executionHarnessType = resolveExtensionExecutionLane(args.harnessType, agent?.role);
    const idempotencyKey = buildExtensionIdempotencyKey({
      sessionId: String(args.sessionId),
      agentKey: args.agentKey,
      extensionId: String(args.extensionId),
      toolId: args.toolId,
      args: args.args ?? {},
    });
    const now = Date.now();
    const nowIso = new Date(now).toISOString();

    // Idempotencia: reutiliza una solicitud equivalente que siga pendiente o en
    // ejecución. Una solicitud terminada no bloquea una nueva ejecución; para
    // repetir mientras hay una activa, el solicitante usa forceNew.
    if (!args.forceNew) {
      const sameKey = await ctx.db
        .query('harnessActivities')
        .withIndex('by_tenant_idempotency', (q) =>
          q.eq('tenantId', args.tenantId).eq('idempotencyKey', idempotencyKey),
        )
        .order('desc')
        .take(20);
      const pending = sameKey.find((row) => row.status === 'queued' || row.status === 'running');
      if (pending) {
        return {
          activityId: pending.activityId,
          runId: pending.runId,
          status: pending.status,
          idempotent: true as const,
        };
      }
    }

    // Cuota interna Google: 100 llamadas/org/servicio/día por defecto. Se
    // consume antes de encolar y no aplica a DigitalOcean ni a MCP keyless.
    if ((extension.authMode ?? 'none') === 'oauth' && extension.authProvider === 'google') {
      const limit = resolveDailyQuota(extension.config, process.env.GOOGLE_MCP_DAILY_QUOTA);
      const quota = await consumeIntegrationQuota(ctx, {
        organizationId,
        provider: 'google',
        service: extension.key,
        limit,
      });
      if (!quota.allowed) {
        throw new ConvexError({
          code: 'quota_exceeded',
          message: `Cuota diaria agotada para ${extension.key}: ${quota.used}/${quota.limit} el ${quota.day} (UTC).`,
        });
      }
    }

    // Cuota del gateway gestionado: se consume antes de encolar, igual que Google.
    if ((extension.authMode ?? 'none') === 'gateway') {
      const limit = resolveDailyQuota(extension.config, process.env.DOAG_DAILY_QUOTA);
      const quota = await consumeIntegrationQuota(ctx, {
        organizationId,
        provider: extension.authProvider ?? 'gateway',
        service: extension.key,
        limit,
      });
      if (!quota.allowed) {
        throw new ConvexError({
          code: 'quota_exceeded',
          message: `Cuota diaria agotada para ${extension.key}: ${quota.used}/${quota.limit} el ${quota.day} (UTC).`,
        });
      }
    }

    // G4 — cotización verificada + reserva atómica contra el ledger diario.
    // La cotización es una actividad completada de la MISMA capacidad; su input
    // (server-side) vincula operación y args, así que el modelo no puede forjarla.
    let costReservation: {
      amountUsd: number;
      provider: string;
      service: string;
      day: string;
      quoteActivityId: string;
    } | null = null;
    if (decision.tool?.cost === 'metered') {
      const quoteActivityId = typeof args.quoteActivityId === 'string' ? args.quoteActivityId.trim() : '';
      if (!quoteActivityId) {
        throw new ConvexError({
          code: 'quote_required',
          message: 'La operación tiene costo: primero obtén una cotización y adjunta su activityId.',
        });
      }
      const quoteRow = await ctx.db
        .query('harnessActivities')
        .withIndex('by_tenant_activity', (q) =>
          q.eq('tenantId', args.tenantId).eq('activityId', quoteActivityId),
        )
        .first();
      if (!quoteRow || quoteRow.activity !== 'extension_invoke') {
        throw new ConvexError({ code: 'quote_not_found', message: 'La cotización no existe.' });
      }
      if (quoteRow.status !== 'completed') {
        throw new ConvexError({ code: 'quote_not_ready', message: 'La cotización aún no está completada.' });
      }
      const quoteInput = (quoteRow.input ?? {}) as Record<string, unknown>;
      if (
        String(quoteInput.organizationId ?? '') !== String(organizationId) ||
        String(quoteInput.sessionId ?? '') !== String(args.sessionId) ||
        String(quoteInput.agentKey ?? '') !== args.agentKey
      ) {
        throw new ConvexError({
          code: 'quote_scope_mismatch',
          message: 'La cotización pertenece a otra organización, sesión o agente.',
        });
      }
      if (
        String(quoteInput.extensionId ?? '') !== String(args.extensionId) ||
        String(quoteInput.toolId ?? '') !== String(decision.tool.quoteToolId)
      ) {
        throw new ConvexError({ code: 'quote_tool_mismatch', message: 'La cotización es de otra herramienta.' });
      }
      if (
        String(quoteInput.quoteForToolId ?? '') !== args.toolId ||
        String(quoteInput.quoteForArgsCanonical ?? '') !== quoteArgsCanonical(args.args ?? {})
      ) {
        throw new ConvexError({
          code: 'quote_operation_mismatch',
          message: 'La cotización fue emitida para otra operación o argumentos.',
        });
      }
      const expectedQuoteArgs = pickQuoteArgs(args.args ?? {}, decision.tool.quoteArgKeys);
      // La cotización puede llevar campos propios (p. ej. media_type); solo se
      // comparan las claves declaradas para la operación.
      const quotedProjection = pickQuoteArgs(quoteInput.args ?? {}, decision.tool.quoteArgKeys);
      if (canonicalJson(quotedProjection) !== canonicalJson(expectedQuoteArgs)) {
        throw new ConvexError({
          code: 'quote_args_mismatch',
          message: 'Los argumentos cotizados no coinciden con la operación.',
        });
      }
      const quote = extractCostQuote(quoteRow.result);
      if (!quote) {
        throw new ConvexError({
          code: 'quote_invalid',
          message: 'La cotización no expone cost_quote con un monto USD válido.',
        });
      }
      if (quoteExpiresAt(quote, quoteRow.finishedAt) <= now) {
        throw new ConvexError({ code: 'quote_expired', message: 'La cotización expiró.' });
      }

      const provider = String(extension.authProvider ?? extension.key).slice(0, 64);
      const service = extension.key;
      const day = utcDay(now);
      const usage = await ctx.db
        .query('integrationUsage')
        .withIndex('by_org_provider_service_day', (q) =>
          q
            .eq('organizationId', organizationId)
            .eq('provider', provider)
            .eq('service', service)
            .eq('day', day),
        )
        .first();
      const cap = resolveUsdCap(extension.config, process.env.EXTENSION_DAILY_USD_CAP);
      const budget = decideBudgetReservation({
        capUsd: cap,
        reservedUsd: usage?.reservedCostUsd ?? 0,
        settledUsd: usage?.settledCostUsd ?? 0,
        amountUsd: quote.amountUsd,
      });
      if (!budget.ok) {
        throw new ConvexError({ code: budget.code, message: budget.message });
      }
      const globalCap = resolveUsdCap(null, process.env.EXTENSION_GLOBAL_DAILY_USD_CAP);
      if (globalCap !== null) {
        const rows = await ctx.db
          .query('integrationUsage')
          .withIndex('by_provider_day', (q) => q.eq('provider', provider).eq('day', day))
          .collect();
        const used = rows.reduce(
          (sum, row) => sum + (row.reservedCostUsd ?? 0) + (row.settledCostUsd ?? 0),
          0,
        );
        if (used + quote.amountUsd > globalCap + 1e-9) {
          throw new ConvexError({
            code: 'global_budget_exceeded',
            message: 'La operación excede el presupuesto diario global del proveedor.',
          });
        }
      }
      const timestamp = new Date(now).toISOString();
      if (usage) {
        await ctx.db.patch(usage._id, {
          reservedCostUsd: (usage.reservedCostUsd ?? 0) + quote.amountUsd,
          updatedAt: timestamp,
        });
      } else {
        await ctx.db.insert('integrationUsage', {
          organizationId,
          provider,
          service,
          day,
          count: 0,
          reservedCostUsd: quote.amountUsd,
          settledCostUsd: 0,
          createdAt: timestamp,
          updatedAt: timestamp,
        });
      }
      costReservation = {
        amountUsd: quote.amountUsd,
        provider,
        service,
        day,
        quoteActivityId,
      };
    }

    const storedKey = idempotencyKey;
    const suffix = Math.random().toString(36).slice(2, 8);
    const activityId = `act_${now.toString(36)}_${suffix}`;
    const runId = `run_${harnessType}_${now.toString(36)}_${suffix}`;

    await ctx.db.insert('harnessActivities', {
      tenantId: args.tenantId,
      workspaceId: args.workspaceId,
      activityId,
      runId,
      harnessType,
      executionHarnessType,
      agentKey: args.agentKey,
      idempotencyKey: storedKey,
      activity: 'extension_invoke',
      title: `Invocar ${extension.name}: ${args.toolId}`.slice(0, 120),
      input,
      status: 'queued',
      organizationId,
      sessionId: args.sessionId,
      createdBy: args.actorAddress.toLowerCase().slice(0, 80),
      createdAt: nowIso,
      updatedAt: nowIso,
      ...(args.missionId ? { missionId: args.missionId } : {}),
      ...(costReservation
        ? {
            budgetEstimatedUsd: costReservation.amountUsd,
            budgetReservedUsd: costReservation.amountUsd,
            budgetSettlementState: 'reserved' as const,
            budgetQuoteActivityId: costReservation.quoteActivityId,
            budgetDay: costReservation.day,
            budgetProvider: costReservation.provider,
            budgetService: costReservation.service,
          }
        : {}),
    });

    if (approvedProposalId) {
      // Un solo uso: si otra ejecución intenta la misma propuesta, la
      // validación ya no la verá disponible.
      await ctx.db.patch(approvedProposalId, { approvalActivityId: activityId });
    }

    await ctx.db.insert('orchestratorEvents', {
      version: 'v1.0',
      tenantId: args.tenantId,
      workspaceId: args.workspaceId,
      runId,
      eventType: 'activity.assigned',
      payload: {
        activityId,
        harnessType,
        executionHarnessType,
        activity: 'extension_invoke',
        title: `Invocar ${extension.name}: ${args.toolId}`,
        input,
        extensionId: String(args.extensionId),
        extensionKey: extension.key,
        toolId: args.toolId,
        agentKey: args.agentKey,
        sessionId: String(args.sessionId),
        isMock: false,
      },
      ack: true,
      idempotencyKey: `activity_${activityId}_assigned`,
      timestamp: now,
      humanApprovalRequired: false,
    });

    return { activityId, runId, status: 'queued' as const, idempotent: false as const };
  },
});

/**
 * Resuelve en ejecución el endpoint y la tool de una actividad `extension_invoke`.
 * El worker lo usa para revalidar que la asignación sigue vigente antes de llamar
 * al MCP. No ejecuta ni escribe nada.
 */
export const resolveExtensionInvocationServer = query({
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
    const extension = await ctx.db.get(args.extensionId);
    if (!extension) {
      return { allowed: false as const, code: 'extension_not_found' as const };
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
        sessionBelongsToOrganization:
          Boolean(session) && String(session?.organizationId) === String(args.organizationId),
        agentExistsInSession: Boolean(agent),
      },
      extension: {
        organizationId: String(extension.organizationId),
        key: extension.key,
        name: extension.name,
        type: extension.type,
        endpointUrl: extension.endpointUrl,
        transport: extension.transport ?? 'http',
        stdioServerId: extension.stdioServerId,
        tools: extension.tools,
        authMode: extension.authMode ?? 'none',
        authProvider: extension.authProvider,
        authActorId: extension.authActorId,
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

    if (!decision.allowed) {
      return { allowed: false as const, code: decision.code };
    }

    if ((extension.authMode ?? 'none') === 'gateway') {
      const target = await ctx.db
        .query('gatewayTargets')
        .withIndex('by_org_provider', (q) =>
          q.eq('organizationId', extension.organizationId).eq('provider', extension.authProvider ?? ''),
        )
        .first();
      if (
        !target ||
        !target.enabled ||
        String(target.endpointUrl) !== String(extension.endpointUrl) ||
        String(target.actorId) !== String(extension.authActorId)
      ) {
        return { allowed: false as const, code: 'gateway_target_mismatch' as const };
      }
    }

    return {
      allowed: true as const,
      code: decision.code,
      kind:
        extension.type === 'tool'
          ? ('native' as const)
          : extension.type === 'api'
            ? ('api' as const)
            : ('mcp' as const),
      extensionKey: extension.key,
      extensionName: extension.name,
      endpointUrl: extension.endpointUrl ?? null,
      transport: extension.transport ?? 'http',
      stdioServerId: extension.stdioServerId ?? null,
      authMode: extension.authMode ?? 'none',
      authProvider: extension.authProvider ?? null,
      authActorId: extension.authActorId ?? null,
      authHeaderName: extension.authHeaderName ?? null,
      credentialRef: assignment?.credentialRef ?? extension.defaultCredentialRef ?? null,
      requiresCredential: decision.tool?.requiresCredential !== false,
      artifactRetentionDays:
        extension.config && typeof extension.config === 'object' && !Array.isArray(extension.config)
          ? Number((extension.config as Record<string, unknown>).artifactRetentionDays) || null
          : null,
      toolId: args.toolId,
      permission: decision.tool?.permission ?? 'read',
    };
  },
});

/**
 * Capacidades de la organización vistas desde un agente: incluye las asignadas
 * y las no asignadas, para que la UI pueda habilitar/deshabilitar.
 */
export const listAgentCapabilitiesServer = query({
  args: {
    serverSecret: v.string(),
    actorAddress: v.string(),
    sessionId: v.id('orchestrationSessions'),
    agentKey: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);

    const session = await ctx.db.get(args.sessionId);
    if (!session) throw new Error('session_not_found');
    await requireOrgRole(ctx, session.organizationId, args.actorAddress, 'operator');

    const agent = await ctx.db
      .query('orchestrationAgents')
      .withIndex('by_session_agentKey', (q) => q.eq('sessionId', args.sessionId).eq('agentKey', args.agentKey))
      .first();
    if (!agent) throw new Error('agent_not_in_session');

    const extensions = await ctx.db
      .query('extensions')
      .withIndex('by_org', (q) => q.eq('organizationId', session.organizationId))
      .collect();

    const assignments = await ctx.db
      .query('agentExtensionAssignments')
      .withIndex('by_session_agent', (q) => q.eq('sessionId', args.sessionId).eq('agentKey', args.agentKey))
      .collect();
    const byExtension = new Map(assignments.map((assignment) => [String(assignment.extensionId), assignment]));

    return extensions.map((extension) => {
      const assignment = byExtension.get(String(extension._id));
      return {
        extensionId: extension._id,
        assignmentId: assignment?._id ?? null,
        key: extension.key,
        name: extension.name,
        type: extension.type,
        transport: extension.transport ?? 'http',
        tools: extension.tools,
        extensionEnabled: extension.enabled,
        assigned: Boolean(assignment),
        assignmentEnabled: assignment?.enabled ?? false,
        allowedTools: assignment?.allowedTools ?? [],
        updatedAt: assignment?.updatedAt ?? extension.updatedAt,
      };
    });
  },
});

/**
 * Construye la propuesta de escritura desde una cotización completada.
 *
 * El modelo solo aporta `quoteActivityId`: la operación y sus args se recuperan
 * del input server-side de la actividad de cotización. Así no puede cambiar
 * formato, aspect ratio ni ningún otro parámetro después de cotizar.
 */
export async function buildExtensionProposalFromQuote(
  ctx: any,
  input: {
    organizationId: string;
    sessionId: string;
    agentKey: string;
    quoteActivityId: string;
  },
) {
  const quoteActivityId = String(input.quoteActivityId || '').trim();
  if (!quoteActivityId) {
    throw new ConvexError({ code: 'quote_required', message: 'Falta quoteActivityId.' });
  }
  const quoteRow = await ctx.db
    .query('harnessActivities')
    .withIndex('by_activity', (q: any) => q.eq('activityId', quoteActivityId))
    .first();
  if (!quoteRow || quoteRow.activity !== 'extension_invoke') {
    throw new ConvexError({ code: 'quote_not_found', message: 'La cotización no existe.' });
  }
  if (quoteRow.status !== 'completed') {
    throw new ConvexError({ code: 'quote_not_ready', message: 'La cotización aún no está completada.' });
  }
  const quoteInput = (quoteRow.input ?? {}) as Record<string, unknown>;
  if (
    String(quoteInput.organizationId ?? '') !== String(input.organizationId) ||
    String(quoteInput.sessionId ?? '') !== String(input.sessionId) ||
    String(quoteInput.agentKey ?? '') !== input.agentKey
  ) {
    throw new ConvexError({
      code: 'quote_scope_mismatch',
      message: 'La cotización pertenece a otra organización, sesión o agente.',
    });
  }
  const targetToolId = String(quoteInput.quoteForToolId ?? '');
  const canonical = String(quoteInput.quoteForArgsCanonical ?? '');
  const extensionId = String(quoteInput.extensionId ?? '');
  if (!targetToolId || !canonical || !extensionId) {
    throw new ConvexError({
      code: 'quote_operation_invalid',
      message: 'La cotización no está vinculada a una operación.',
    });
  }
  let args: unknown;
  try {
    args = JSON.parse(canonical);
  } catch {
    throw new ConvexError({ code: 'quote_operation_invalid', message: 'Los args cotizados no son JSON válido.' });
  }
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    throw new ConvexError({ code: 'quote_operation_invalid', message: 'Los args cotizados deben ser un objeto.' });
  }

  const extension = await ctx.db.get(extensionId as any);
  if (!extension || String(extension.organizationId) !== String(input.organizationId)) {
    throw new ConvexError({ code: 'quote_extension_missing', message: 'La capacidad de la cotización no existe.' });
  }
  if (!extension.enabled) {
    throw new ConvexError({ code: 'extension_disabled', message: 'La capacidad está deshabilitada.' });
  }
  const assignment = await ctx.db
    .query('agentExtensionAssignments')
    .withIndex('by_scope_extension', (q: any) =>
      q
        .eq('sessionId', input.sessionId as any)
        .eq('agentKey', input.agentKey)
        .eq('extensionId', extension._id),
    )
    .first();
  if (
    !assignment ||
    String(assignment.organizationId) !== String(input.organizationId) ||
    !assignment.enabled
  ) {
    throw new ConvexError({
      code: 'not_assigned',
      message: 'La capacidad no está asignada o habilitada para este agente.',
    });
  }
  if (!assignment.allowedTools.includes(targetToolId)) {
    throw new ConvexError({ code: 'tool_not_allowed', message: 'La tool no está permitida para este agente.' });
  }
  const targetTool = (extension.tools ?? []).find((tool: any) => tool.name === targetToolId);
  if (!targetTool || targetTool.cost !== 'metered' || targetTool.permission !== 'write') {
    throw new ConvexError({
      code: 'quote_operation_invalid',
      message: 'La cotización no corresponde a una operación metered de escritura.',
    });
  }
  if (String(targetTool.quoteToolId ?? '') !== String(quoteInput.toolId ?? '')) {
    throw new ConvexError({
      code: 'quote_tool_mismatch',
      message: 'La cotización no fue emitida por la herramienta declarada.',
    });
  }
  const expectedQuoteArgs = pickQuoteArgs(args, targetTool.quoteArgKeys);
  const quotedProjection = pickQuoteArgs(quoteInput.args ?? {}, targetTool.quoteArgKeys);
  if (canonicalJson(quotedProjection) !== canonicalJson(expectedQuoteArgs)) {
    throw new ConvexError({
      code: 'quote_args_mismatch',
      message: 'Los argumentos cotizados no coinciden con la operación.',
    });
  }
  const quote = extractCostQuote(quoteRow.result);
  if (!quote) {
    throw new ConvexError({ code: 'quote_invalid', message: 'La cotización no expone un monto USD válido.' });
  }
  if (quoteExpiresAt(quote, quoteRow.finishedAt) <= Date.now()) {
    throw new ConvexError({ code: 'quote_expired', message: 'La cotización expiró.' });
  }
  return {
    extensionId: String(extension._id),
    extensionKey: extension.key as string,
    extensionName: extension.name as string,
    toolId: targetToolId,
    args,
    quoteActivityId,
    estimatedCostUsd: quote.amountUsd,
  };
}

/**
 * Lectura server-only del ledger diario de una capacidad con costo (G4).
 * No devuelve datos de otras organizaciones.
 */
export const getExtensionUsageServer = query({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    provider: v.string(),
    service: v.string(),
    day: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const row = await ctx.db
      .query('integrationUsage')
      .withIndex('by_org_provider_service_day', (q) =>
        q
          .eq('organizationId', args.organizationId)
          .eq('provider', args.provider)
          .eq('service', args.service)
          .eq('day', args.day),
      )
      .first();
    if (!row) return null;
    return {
      provider: row.provider,
      service: row.service,
      day: row.day,
      count: row.count,
      reservedCostUsd: row.reservedCostUsd ?? 0,
      settledCostUsd: row.settledCostUsd ?? 0,
    };
  },
});

/**
 * Ejecuciones reales de capacidades para un agente: actividades `extension_invoke`
 * de la cola durable, con su estado y su resultado resumido.
 */
export const listExtensionRunsServer = query({
  args: {
    serverSecret: v.string(),
    actorAddress: v.string(),
    tenantId: v.string(),
    sessionId: v.id('orchestrationSessions'),
    agentKey: v.string(),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);

    const session = await ctx.db.get(args.sessionId);
    if (!session) throw new Error('session_not_found');
    await requireOrgRole(ctx, session.organizationId, args.actorAddress, 'operator');

    const limit = Math.min(50, Math.max(1, Math.trunc(args.limit ?? 20)));
    const rows = await ctx.db
      .query('harnessActivities')
      .withIndex('by_tenant_createdAt', (q) => q.eq('tenantId', args.tenantId))
      .order('desc')
      .take(limit * 5);

    const sessionId = String(args.sessionId);
    return rows
      .filter((row) => {
        if (row.activity !== 'extension_invoke') return false;
        const input = (row.input ?? {}) as Record<string, unknown>;
        return String(input.sessionId ?? '') === sessionId && String(input.agentKey ?? '') === args.agentKey;
      })
      .slice(0, limit)
      .map((row) => {
        const input = (row.input ?? {}) as Record<string, unknown>;
        const result = (row.result ?? null) as Record<string, unknown> | null;
        return {
          activityId: row.activityId,
          runId: row.runId,
          status: row.status,
          toolId: String(input.toolId ?? ''),
          extensionKey: String(input.extensionKey ?? ''),
          createdAt: row.createdAt,
          finishedAt: row.finishedAt ?? null,
          error: row.error ?? null,
          summary: (result?.summary ?? null) as Record<string, unknown> | null,
          estimatedUsd: row.budgetEstimatedUsd ?? null,
          reservedUsd: row.budgetReservedUsd ?? null,
          settledUsd: row.budgetSettledUsd ?? null,
          commercialUsd: row.budgetCommercialUsd ?? null,
          costSource: row.budgetCostSource ?? null,
          settlementState: row.budgetSettlementState ?? null,
          quoteActivityId: row.budgetQuoteActivityId ?? null,
          artifacts: Array.isArray(result?.artifacts) ? result.artifacts : [],
          artifactErrors: Array.isArray(result?.artifactErrors) ? result.artifactErrors : [],
        };
      });
  },
});

/**
 * Resuelve la capacidad de búsqueda habilitada para una actividad operativa.
 *
 * Es una lectura server-only para el worker: no confía en IDs que mande el
 * modelo. Elige de forma determinista entre las asignaciones activas del agente,
 * priorizando `web_search_exa` y luego `you-search`. No devuelve credenciales.
 */
const SEARCH_TOOL_PRIORITY = ['web_search_exa', 'you-search', 'web_search_advanced_exa'] as const;
const FETCH_TOOL_PRIORITY = ['web_fetch_exa', 'you-extract'] as const;

export const resolveSearchCapabilityServer = query({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    sessionId: v.id('orchestrationSessions'),
    agentKey: v.optional(v.string()),
    preferredKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);

    const session = await ctx.db.get(args.sessionId);
    if (!session) return { allowed: false as const, code: 'session_not_found' as const };
    if (String(session.organizationId) !== String(args.organizationId)) {
      return { allowed: false as const, code: 'session_org_mismatch' as const };
    }

    const assignments = args.agentKey
      ? await ctx.db
          .query('agentExtensionAssignments')
          .withIndex('by_session_agent', (q) => q.eq('sessionId', args.sessionId).eq('agentKey', args.agentKey!))
          .collect()
      : (await ctx.db
          .query('agentExtensionAssignments')
          .withIndex('by_org', (q) => q.eq('organizationId', args.organizationId))
          .collect()).filter((row) => String(row.sessionId) === String(args.sessionId));

    const candidates: Array<{
      extensionId: string;
      extensionKey: string;
      extensionName: string;
      endpointUrl: string;
      authMode: 'none' | 'api_key' | 'oauth';
      searchTool: string;
      fetchTool: string | null;
      priority: number;
    }> = [];

    for (const assignment of assignments) {
      if (!assignment.enabled) continue;
      const extension = await ctx.db.get(assignment.extensionId);
      if (!extension || !extension.enabled || extension.type !== 'mcp' || !extension.endpointUrl) continue;
      const allowed = new Set(assignment.allowedTools);
      const readTools = extension.tools.filter((tool) => tool.permission === 'read' && allowed.has(tool.name));
      const search = readTools
        .map((tool) => ({ name: tool.name, priority: SEARCH_TOOL_PRIORITY.indexOf(tool.name as (typeof SEARCH_TOOL_PRIORITY)[number]) }))
        .filter((tool) => tool.priority >= 0)
        .sort((a, b) => a.priority - b.priority)[0];
      if (!search) continue;
      const fetch = readTools
        .map((tool) => ({ name: tool.name, priority: FETCH_TOOL_PRIORITY.indexOf(tool.name as (typeof FETCH_TOOL_PRIORITY)[number]) }))
        .filter((tool) => tool.priority >= 0)
        .sort((a, b) => a.priority - b.priority)[0];
      candidates.push({
        extensionId: String(extension._id),
        extensionKey: extension.key,
        extensionName: extension.name,
        endpointUrl: extension.endpointUrl,
        authMode: extension.authMode === 'oauth' ? 'oauth' : extension.authMode === 'api_key' ? 'api_key' : 'none',
        searchTool: search.name,
        fetchTool: fetch?.name ?? null,
        priority: search.priority,
      });
    }

    if (!candidates.length) {
      return {
        allowed: false as const,
        code: 'search_capability_unavailable' as const,
        message: 'El agente no tiene una capacidad de búsqueda habilitada (web_search_exa o you-search).',
      };
    }

    const preferred = args.preferredKey?.trim()
      ? candidates.filter((row) => row.extensionKey === args.preferredKey?.trim())
      : [];
    const chosen = (preferred.length ? preferred : candidates).sort(
      (a, b) => a.priority - b.priority || a.extensionKey.localeCompare(b.extensionKey),
    )[0];

    if (chosen.authMode !== 'none') {
      return {
        allowed: false as const,
        code: 'search_auth_required' as const,
        message: `La capacidad ${chosen.extensionKey} requiere autenticación (${chosen.authMode}); usa una fuente keyless o configura el gestor de secretos.`,
      };
    }

    return {
      allowed: true as const,
      extensionId: chosen.extensionId,
      extensionKey: chosen.extensionKey,
      extensionName: chosen.extensionName,
      endpointUrl: chosen.endpointUrl,
      searchTool: chosen.searchTool,
      fetchTool: chosen.fetchTool,
    };
  },
});
