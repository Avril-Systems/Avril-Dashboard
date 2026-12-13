/**
 * Enriquecimiento de acciones propuestas por el modelo (solo servidor).
 *
 * El modelo elige `kind` + source/provider; aquí se valida contra el registro,
 * se calculan estado/permisos reales, se genera el `actionId` y se expira.
 * El bloque resultante es el único que se persiste y renderiza.
 */
import { randomBytes } from 'node:crypto';
import {
  actionBlockSchema,
  genUiBlockSchema,
  parseGenUiDocument,
  type ActionBlock,
  type GenUiBlock,
  type GenUiDocument,
  type GenUiModelBlock,
} from '../../modules/generativeUi/schema.ts';
import type { OrgRole } from '../sessionAuth.ts';
import { getIntegrationState } from './status.ts';
import { getCapabilityAssignmentStatus } from './capabilityAssignment.ts';

export const ACTION_TTL_MS = 15 * 60 * 1000;

export type ActionContinuation = { activityId?: string; runId?: string };

function newActionId(): string {
  return `act_${randomBytes(9).toString('hex')}`;
}

export async function enrichActionBlocks(input: {
  blocks: GenUiModelBlock[];
  organizationId: string;
  actorAddress: string;
  role: OrgRole;
  sessionId?: string;
  agentKey?: string;
  continuation?: ActionContinuation;
  now?: number;
}): Promise<{ blocks: GenUiBlock[]; rejected: number }> {
  const blocks: GenUiBlock[] = [];
  let rejected = 0;
  const now = input.now ?? Date.now();

  for (const block of input.blocks) {
    if (block.type !== 'action') {
      const parsed = genUiBlockSchema.safeParse(block);
      if (parsed.success) blocks.push(parsed.data);
      else rejected += 1;
      continue;
    }

    const built = await buildConnectActionBlock({
      id: block.id,
      source: block.props.source,
      provider: block.props.provider,
      organizationId: input.organizationId,
      actorAddress: input.actorAddress,
      role: input.role,
      ...(input.sessionId ? { sessionId: input.sessionId } : {}),
      ...(input.agentKey ? { agentKey: input.agentKey } : {}),
      ...(input.continuation ? { continuation: input.continuation } : {}),
      ...(block.sources ? { sources: block.sources } : {}),
      ...(now ? { now } : {}),
    });
    if (built) blocks.push(built);
    else rejected += 1;
  }

  return { blocks, rejected };
}

/** Construye una acción de conexión/habilitación enriquecida (servidor). */
export async function buildConnectActionBlock(input: {
  id: string;
  source: 'digitalocean' | 'google';
  provider: string;
  organizationId: string;
  actorAddress: string;
  role: OrgRole;
  sessionId?: string;
  agentKey?: string;
  continuation?: ActionContinuation;
  sources?: Array<{ label: string }>;
  now?: number;
}): Promise<ActionBlock | null> {
  const state = await getIntegrationState({
    source: input.source,
    provider: input.provider,
    organizationId: input.organizationId,
    actorAddress: input.actorAddress,
    role: input.role,
  }).catch(() => null);
  if (!state || state.status === 'blocked') return null;

  const capability = await getCapabilityAssignmentStatus({
    organizationId: input.organizationId,
    actorAddress: input.actorAddress,
    ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    ...(input.agentKey ? { agentKey: input.agentKey } : {}),
    source: state.source,
    provider: state.provider,
    role: input.role,
  }).catch(() => null);

  const now = input.now ?? Date.now();
  const parsed = actionBlockSchema.safeParse({
    id: input.id,
    ...(input.sources ? { sources: input.sources } : {}),
    type: 'action',
    props: {
      kind: 'connect_integration',
      source: state.source,
      provider: state.provider,
      displayName: state.displayName,
      status: state.status,
      ...(state.scopes.length ? { scopes: state.scopes } : {}),
      canConnect: state.canConnect,
      canRequest: state.canRequest,
      requiresRole: state.requiresRole,
      assigned: capability?.assigned ?? false,
      canEnable: capability?.canEnable ?? false,
      canRequestEnable: capability?.canRequestEnable ?? false,
      actionId: newActionId(),
      expiresAt: now + ACTION_TTL_MS,
      ...(state.reason ? { reason: state.reason } : {}),
      ...(input.continuation ? { continuation: input.continuation } : {}),
    },
  });
  return parsed.success ? parsed.data : null;
}

/** Busca la acción persistida en `messages.meta.genui`. */
export function findPersistedAction(
  genui: unknown,
  actionId: string,
): { doc: GenUiDocument; block: ActionBlock } | null {
  const parsed = parseGenUiDocument(genui);
  if (!parsed.ok) return null;
  const block = parsed.value.blocks.find(
    (candidate): candidate is ActionBlock => candidate.type === 'action' && candidate.props.actionId === actionId,
  );
  return block ? { doc: parsed.value, block } : null;
}

export function isActionExpired(block: ActionBlock, now = Date.now()): boolean {
  return now > block.props.expiresAt;
}
