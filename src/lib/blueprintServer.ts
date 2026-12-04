/**
 * Server-only: acceso al Company Blueprint (I03).
 *
 * El workspace sale siempre del servidor (cookie/ sesión), nunca del body.
 * Las mutaciones de usuario revalidan rol en Convex; las del agente solo
 * pueden escribir `researched`/`hypothesis`.
 */
import { ConvexHttpClient } from 'convex/browser';
import type {
  BlueprintGaps,
  BlueprintSection,
  KnowledgeStatus,
  WorkspaceBlueprint,
} from '@/convex/lib/blueprint';

const CONVEX_URL = process.env.NEXT_PUBLIC_CONVEX_URL || process.env.CONVEX_URL || '';
const SERVER_SECRET = process.env.CONVEX_SERVER_SECRET || '';

function client(): ConvexHttpClient {
  if (!CONVEX_URL) throw new Error('Missing CONVEX URL.');
  if (!SERVER_SECRET) throw new Error('Missing CONVEX_SERVER_SECRET.');
  return new ConvexHttpClient(CONVEX_URL);
}

export type WorkspaceBlueprintResponse = {
  organizationName: string;
  blueprint: WorkspaceBlueprint;
  gaps: BlueprintGaps;
};

export async function getWorkspaceBlueprint(args: {
  organizationId: string;
}): Promise<WorkspaceBlueprintResponse> {
  return await (client() as any).query('workspaceBlueprint:getBlueprintServer', {
    serverSecret: SERVER_SECRET,
    organizationId: args.organizationId,
  });
}

export async function saveBlueprintSection(args: {
  organizationId: string;
  actorAddress: string;
  key: string;
  values: string[];
  status: KnowledgeStatus;
  notes?: string;
  sourceUrl?: string;
}): Promise<{ blueprint: WorkspaceBlueprint; gaps: BlueprintGaps }> {
  return await (client() as any).mutation('workspaceBlueprint:saveSectionUserServer', {
    serverSecret: SERVER_SECRET,
    organizationId: args.organizationId,
    actorAddress: args.actorAddress,
    key: args.key,
    values: args.values,
    status: args.status,
    ...(args.notes !== undefined ? { notes: args.notes } : {}),
    ...(args.sourceUrl ? { sourceUrl: args.sourceUrl } : {}),
  });
}

export type AgentBlueprintSectionInput = {
  key: string;
  values: string[];
  status: 'researched' | 'hypothesis';
  sources: Array<{
    kind: 'user' | 'url' | 'tool' | 'activity' | 'inference';
    label: string;
    url?: string;
    tool?: string;
    activityId?: string;
    runId?: string;
  }>;
  notes?: string;
};

export async function saveAgentBlueprintSections(args: {
  organizationId: string;
  agentKey: string;
  sections: AgentBlueprintSectionInput[];
}): Promise<{
  blueprint: WorkspaceBlueprint;
  applied: string[];
  skipped: Array<{ key: string; reason: string }>;
  gaps: BlueprintGaps;
}> {
  return await (client() as any).mutation('workspaceBlueprint:saveAgentSectionsServer', {
    serverSecret: SERVER_SECRET,
    organizationId: args.organizationId,
    agentKey: args.agentKey,
    sections: args.sections,
  });
}

export async function importBlueprintFromFounder(args: {
  organizationId: string;
  actorAddress: string;
}): Promise<{
  blueprint: WorkspaceBlueprint;
  imported: string[];
  skipped: string[];
  reason?: string;
  ideaTitle?: string;
  gaps: BlueprintGaps;
}> {
  return await (client() as any).mutation('workspaceBlueprint:importFromFounderServer', {
    serverSecret: SERVER_SECRET,
    organizationId: args.organizationId,
    actorAddress: args.actorAddress,
  });
}

export async function listBlueprintRevisions(args: {
  organizationId: string;
  limit?: number;
}): Promise<Array<{ version: number; action: string; actor: string; createdAt: string }>> {
  return await (client() as any).query('workspaceBlueprint:listBlueprintRevisionsServer', {
    serverSecret: SERVER_SECRET,
    organizationId: args.organizationId,
    limit: args.limit,
  });
}

export type { BlueprintGaps, BlueprintSection, KnowledgeStatus, WorkspaceBlueprint };
