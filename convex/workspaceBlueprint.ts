/**
 * Company Blueprint (I03): una entidad por workspace.
 *
 * La unicidad se ancla en `organizations.blueprintId`: el upsert lee el puntero
 * y solo crea una fila si no existe. Convex serializa las mutaciones que tocan
 * el mismo documento de organización, así que dos altas concurrentes no dejan
 * dos Blueprints activos.
 *
 * Reglas de conocimiento:
 * - `confirmed`: solo lo escribe el usuario (ruta con rol operator+).
 * - `researched` / `hypothesis`: lo escribe el orquestador; queda pendiente de revisión.
 * - `unknown`: estado explícito, sin valores.
 * - El agente nunca sobrescribe una sección `confirmed`.
 */
import { mutation, query } from './_generated/server';
import { v } from 'convex/values';
import { requireOrgRole } from './lib/extensionAccess';
import {
  BLUEPRINT_SECTIONS,
  computeBlueprintGaps,
  emptyBlueprint,
  emptySections,
  isBlueprintSectionKey,
  isKnowledgeStatus,
  mergeAgentSection,
  mergeSources,
  normalizeAgentSectionInput,
  normalizeValues,
  upsertSection,
  validateSectionValues,
} from './lib/blueprint';
import type { BlueprintSection, WorkspaceBlueprint } from './lib/blueprint';

const SERVER_SECRET_ENV = 'CONVEX_SERVER_SECRET';

function requireServerSecret(serverSecret: string | undefined) {
  const expected = process.env[SERVER_SECRET_ENV];
  if (!expected || serverSecret !== expected) {
    throw new Error('Unauthorized: invalid or missing server secret.');
  }
}

function publicBlueprint(doc: any): WorkspaceBlueprint {
  return {
    organizationId: String(doc.organizationId),
    version: doc.version ?? 0,
    sections: (doc.sections ?? []) as BlueprintSection[],
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    updatedBy: doc.updatedBy,
  };
}

async function getOrganization(ctx: any, organizationId: any) {
  const org = await ctx.db.get(organizationId);
  if (!org) throw new Error('organization_not_found');
  return org;
}

/**
 * Upsert transaccional: si el workspace ya tiene Blueprint, lo devuelve; si no,
 * crea exactamente uno y lo enlaza en `organizations.blueprintId`.
 */
async function ensureBlueprint(ctx: any, organizationId: any, actor: string) {
  const org = await getOrganization(ctx, organizationId);
  if (org.blueprintId) {
    const existing = await ctx.db.get(org.blueprintId);
    if (existing) return existing;
  }

  const now = new Date().toISOString();
  const sections = emptySections(now);
  const blueprintId = await ctx.db.insert('workspaceBlueprints', {
    organizationId,
    version: 1,
    sections,
    createdAt: now,
    updatedAt: now,
    updatedBy: actor,
  });
  await ctx.db.patch(organizationId, { blueprintId });
  await ctx.db.insert('workspaceBlueprintRevisions', {
    organizationId,
    blueprintId,
    version: 1,
    action: 'created',
    actor,
    snapshot: { version: 1, sections },
    createdAt: now,
  });
  return await ctx.db.get(blueprintId);
}

/** Blueprint vigente del workspace (o uno vacío con las 8 secciones unknown). */
export const getBlueprintServer = query({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const org = await getOrganization(ctx, args.organizationId);
    const doc = org.blueprintId ? await ctx.db.get(org.blueprintId) : null;
    const now = new Date().toISOString();
    const blueprint = doc
      ? publicBlueprint(doc)
      : emptyBlueprint(String(args.organizationId), now);
    return {
      organizationName: org.name,
      blueprint,
      gaps: computeBlueprintGaps(blueprint.sections),
    };
  },
});

/** Guarda una sección editada/confirmada por el usuario. */
export const saveSectionUserServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    actorAddress: v.string(),
    key: v.string(),
    values: v.array(v.string()),
    status: v.string(),
    notes: v.optional(v.string()),
    sourceUrl: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    await requireOrgRole(ctx, args.organizationId, args.actorAddress, 'operator');
    if (!isBlueprintSectionKey(args.key)) throw new Error('unknown_section');
    if (!isKnowledgeStatus(args.status)) throw new Error('unknown_status');

    const now = new Date().toISOString();
    const status = args.status;
    const values = status === 'unknown' ? [] : normalizeValues(args.values);
    const problem = validateSectionValues(status, values);
    if (problem) throw new Error(problem);

    const doc = await ensureBlueprint(ctx, args.organizationId, args.actorAddress.toLowerCase());
    const current = (doc.sections as BlueprintSection[]).find((section) => section.key === args.key);
    if (!current) throw new Error('section_not_found');

    const newSources = [
      ...(typeof args.sourceUrl === 'string' && /^https?:\/\//i.test(args.sourceUrl.trim())
        ? [{ kind: 'url' as const, label: args.sourceUrl.trim().slice(0, 300), url: args.sourceUrl.trim().slice(0, 500), at: now }]
        : []),
      { kind: 'user' as const, label: 'Usuario', at: now },
    ];

    const next: BlueprintSection = {
      ...current,
      values,
      status,
      sources: mergeSources(current.sources, newSources),
      ...(args.notes !== undefined ? { notes: String(args.notes).trim().slice(0, 1_000) } : {}),
      updatedAt: now,
      updatedBy: args.actorAddress.toLowerCase(),
    };
    const sections = upsertSection(doc.sections as BlueprintSection[], next);
    const version = doc.version + 1;

    await ctx.db.patch(doc._id, {
      version,
      sections,
      updatedAt: now,
      updatedBy: args.actorAddress.toLowerCase(),
    });
    await ctx.db.insert('workspaceBlueprintRevisions', {
      organizationId: args.organizationId,
      blueprintId: doc._id,
      version,
      action: 'user_save',
      actor: args.actorAddress.toLowerCase(),
      snapshot: { version, sections },
      createdAt: now,
    });

    return { blueprint: publicBlueprint({ ...doc, version, sections, updatedAt: now }), gaps: computeBlueprintGaps(sections) };
  },
});

/**
 * Investigaciones/hipótesis del orquestador. Se aplican directamente (sin
 * doble confirmación) pero quedan como `researched`/`hypothesis`; nunca
 * `confirmed` y nunca pisan una sección confirmada.
 */
export const saveAgentSectionsServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    agentKey: v.string(),
    sections: v.array(v.any()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const agentKey = args.agentKey.trim().slice(0, 128) || 'orchestrator';
    const now = new Date().toISOString();
    const doc = await ensureBlueprint(ctx, args.organizationId, `agent:${agentKey}`);
    let sections = doc.sections as BlueprintSection[];

    const applied: string[] = [];
    const skipped: Array<{ key: string; reason: string }> = [];

    for (const raw of args.sections) {
      const normalized = normalizeAgentSectionInput(raw, now);
      if (!normalized.ok) {
        const key = raw && typeof raw === 'object' && typeof (raw as any).key === 'string' ? (raw as any).key : '?';
        skipped.push({ key, reason: normalized.error });
        continue;
      }
      const incoming = normalized.section;
      const current = sections.find((section) => section.key === incoming.key);
      if (!current) {
        skipped.push({ key: incoming.key, reason: 'section_not_found' });
        continue;
      }
      if (current.status === 'confirmed') {
        skipped.push({ key: incoming.key, reason: 'confirmed_requires_user' });
        continue;
      }
      const merged = mergeAgentSection(current, incoming, `agent:${agentKey}`);
      sections = upsertSection(sections, merged);
      applied.push(incoming.key);
    }

    if (!applied.length) {
      return { blueprint: publicBlueprint(doc), applied, skipped, gaps: computeBlueprintGaps(sections) };
    }

    const version = doc.version + 1;
    await ctx.db.patch(doc._id, {
      version,
      sections,
      updatedAt: now,
      updatedBy: `agent:${agentKey}`,
    });
    await ctx.db.insert('workspaceBlueprintRevisions', {
      organizationId: args.organizationId,
      blueprintId: doc._id,
      version,
      action: 'agent_research',
      actor: `agent:${agentKey}`,
      snapshot: { version, sections },
      createdAt: now,
    });

    return {
      blueprint: publicBlueprint({ ...doc, version, sections, updatedAt: now }),
      applied,
      skipped,
      gaps: computeBlueprintGaps(sections),
    };
  },
});

/**
 * Importación manual y opcional desde el intake de Vibe Founding.
 * Solo rellena secciones `unknown`; nunca pisa información confirmada.
 */
export const importFromFounderServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    actorAddress: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    await requireOrgRole(ctx, args.organizationId, args.actorAddress, 'operator');
    const doc = await ensureBlueprint(ctx, args.organizationId, args.actorAddress.toLowerCase());

    const idea = await ctx.db
      .query('founderIdeas')
      .withIndex('by_org_updatedAt', (q) => q.eq('organizationId', args.organizationId))
      .order('desc')
      .first();
    if (!idea) {
      return {
        blueprint: publicBlueprint(doc),
        imported: [] as string[],
        skipped: [] as string[],
        reason: 'no_founder_data',
        gaps: computeBlueprintGaps(doc.sections as BlueprintSection[]),
      };
    }

    const brief = await ctx.db
      .query('founderBriefs')
      .withIndex('by_idea', (q) => q.eq('ideaId', idea._id))
      .first();

    const now = new Date().toISOString();
    const candidates: Record<string, string[]> = {
      identity: normalizeValues([idea.title, idea.ideaText]),
      website: [],
      products_services: normalizeValues([brief?.likelyOfferType ?? '']),
      value_proposition: normalizeValues([brief?.businessSummary ?? '', brief?.clarifiedProblem ?? '']),
      ideal_customer: normalizeValues([brief?.targetCustomer ?? '', idea.targetUser ?? '']),
      business_model: normalizeValues([
        brief?.likelyRevenuePath ?? '',
        idea.businessModelPreference ?? '',
        idea.monetizationPreference ?? '',
      ]),
      channels: normalizeValues(idea.channelPreferences ?? []),
      resources_constraints: normalizeValues([
        ...(brief?.constraints ?? []),
        idea.skillsResources ?? '',
        idea.timeAvailable ?? '',
      ]),
    };

    let sections = doc.sections as BlueprintSection[];
    const imported: string[] = [];
    const skipped: string[] = [];

    for (const def of BLUEPRINT_SECTIONS) {
      const values = candidates[def.key] ?? [];
      const current = sections.find((section) => section.key === def.key);
      if (!current || current.status !== 'unknown' || current.values.length > 0) {
        skipped.push(def.key);
        continue;
      }
      if (!values.length) {
        skipped.push(def.key);
        continue;
      }
      const next: BlueprintSection = {
        ...current,
        values,
        status: 'hypothesis',
        sources: mergeSources(current.sources, [
          {
            kind: 'user',
            label: `Importado de Vibe Founding: ${idea.title}`.slice(0, 300),
            at: now,
          },
        ]),
        notes: 'Importado manualmente desde Vibe Founding; requiere revisión y confirmación.',
        updatedAt: now,
        updatedBy: args.actorAddress.toLowerCase(),
      };
      sections = upsertSection(sections, next);
      imported.push(def.key);
    }

    if (!imported.length) {
      return {
        blueprint: publicBlueprint(doc),
        imported,
        skipped,
        reason: 'nothing_to_import',
        gaps: computeBlueprintGaps(sections),
      };
    }

    const version = doc.version + 1;
    await ctx.db.patch(doc._id, {
      version,
      sections,
      updatedAt: now,
      updatedBy: args.actorAddress.toLowerCase(),
    });
    await ctx.db.insert('workspaceBlueprintRevisions', {
      organizationId: args.organizationId,
      blueprintId: doc._id,
      version,
      action: 'import',
      actor: args.actorAddress.toLowerCase(),
      snapshot: { version, sections, sourceIdeaId: String(idea._id) },
      createdAt: now,
    });

    return {
      blueprint: publicBlueprint({ ...doc, version, sections, updatedAt: now }),
      imported,
      skipped,
      ideaTitle: idea.title,
      gaps: computeBlueprintGaps(sections),
    };
  },
});

/** Integridad: cuántas filas de Blueprint existen para el workspace (debe ser 1). */
export const countBlueprintsServer = query({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const rows = await ctx.db
      .query('workspaceBlueprints')
      .withIndex('by_org', (q) => q.eq('organizationId', args.organizationId))
      .collect();
    return { count: rows.length };
  },
});

/** Historial de versiones (metadatos; sin snapshots completos). */
export const listBlueprintRevisionsServer = query({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const org = await getOrganization(ctx, args.organizationId);
    if (!org.blueprintId) return [];
    const take = Math.min(50, Math.max(1, Math.trunc(args.limit ?? 20)));
    const rows = await ctx.db
      .query('workspaceBlueprintRevisions')
      .withIndex('by_blueprint_version', (q) => q.eq('blueprintId', org.blueprintId))
      .order('desc')
      .take(take);
    return rows.map((row) => ({
      version: row.version,
      action: row.action,
      actor: row.actor,
      createdAt: row.createdAt,
    }));
  },
});
