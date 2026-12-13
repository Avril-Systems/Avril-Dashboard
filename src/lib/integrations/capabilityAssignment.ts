/**
 * Habilita una capacidad granular para un agente concreto.
 *
 * - Sincroniza el endpoint solo si falta alguna tool.
 * - Crea una extensión granular por integración (no reutiliza la extensión
 *   ancha de 100 tools para no dar permisos de más).
 * - Fusiona `allowedTools` con la asignación previa; nunca borra ni amplía
 *   fuera del paquete de consulta.
 */
import { getGatewayTarget, listExtensions, listSessionExtensions, upsertExtension } from '../swarmyServer.ts';
import { assignExtensionToAgent } from '../swarmyServer.ts';
import { digitalOceanProviderInfo } from './status.ts';
import {
  capabilityExtensionKey,
  capabilityExtensionName,
  resolveCapabilityPack,
} from './capabilities.ts';
import { ensureEndpointTools } from '../gateway/endpointCapabilities.ts';

export class CapabilityAssignmentError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'CapabilityAssignmentError';
    this.code = code;
  }
}

export type CapabilityAssignmentResult = {
  assigned: boolean;
  extensionId: string | null;
  tools: string[];
  alreadyAssigned: boolean;
};

export async function ensureIntegrationCapability(input: {
  organizationId: string;
  actorAddress: string;
  sessionId: string;
  agentKey: string;
  source: 'digitalocean' | 'google';
  provider: string;
}): Promise<CapabilityAssignmentResult> {
  const extensions = await listExtensions(input.organizationId, input.actorAddress);
  const key = capabilityExtensionKey(input.source, input.provider);
  const existing = extensions.find((extension) => extension.key === key) ?? null;

  if (input.source === 'google') {
    const googleExtension =
      existing ??
      extensions.find(
        (extension) =>
          extension.authProvider === 'google' &&
          extension.tools.some((tool) => tool.name.startsWith(`${input.provider}_`)),
      ) ??
      null;
    if (!googleExtension) {
      throw new CapabilityAssignmentError(
        'CAPABILITY_NOT_REGISTERED',
        'Google Workspace no tiene una extensión registrada para este servicio.',
      );
    }
    return assignTools(googleExtension, input);
  }

  const target = await getGatewayTarget(input.organizationId, 'digitalocean');
  if (!target || !target.enabled) {
    throw new CapabilityAssignmentError('GATEWAY_NOT_PROVISIONED', 'Activa primero el gateway de la organización.');
  }

  const displayName = (await digitalOceanProviderInfo(input.provider).catch(() => null))?.displayName ?? input.provider;
  const currentTools = existing?.tools.map((tool) => tool.name) ?? [];
  const desired = resolveCapabilityPack('digitalocean', input.provider, currentTools);
  if (!desired.length) {
    throw new CapabilityAssignmentError('NO_CAPABILITY_TOOLS', 'No hay tools de consulta para esta integración.');
  }

  const synced = await ensureEndpointTools({
    endpointUrl: target.endpointUrl,
    actorId: target.actorId,
    desiredTools: desired,
  });

  let extension = existing;
  if (!extension) {
    const saved = await upsertExtension({
      organizationId: input.organizationId,
      key,
      name: capabilityExtensionName(displayName),
      type: 'mcp',
      endpointUrl: target.endpointUrl,
      authMode: 'gateway',
      authProvider: 'digitalocean',
      authActorId: target.actorId,
      tools: desired.map((name) => ({ name, permission: 'read' as const, requiresHumanApproval: false })),
      config: { dailyQuota: 50 },
      enabled: true,
      actorAddress: input.actorAddress,
    });
    extension = {
      extensionId: saved.extensionId,
      key,
      name: capabilityExtensionName(displayName),
      type: 'mcp',
      endpointUrl: target.endpointUrl,
      authMode: 'gateway',
      authProvider: 'digitalocean',
      authActorId: target.actorId,
      tools: desired.map((name) => ({ name, permission: 'read' as const, requiresHumanApproval: false })),
      enabled: true,
    };
  } else {
    const available = new Set(extension.tools.map((tool) => tool.name));
    const missing = desired.filter((tool) => !available.has(tool));
    if (missing.length) {
      const union = [...extension.tools.map((tool) => tool.name), ...missing];
      await upsertExtension({
        organizationId: input.organizationId,
        key: extension.key,
        name: extension.name,
        type: 'mcp',
        endpointUrl: target.endpointUrl,
        authMode: 'gateway',
        authProvider: 'digitalocean',
        authActorId: target.actorId,
        tools: union.map((name) => ({ name, permission: 'read' as const, requiresHumanApproval: false })),
        config: { dailyQuota: 50 },
        enabled: true,
        actorAddress: input.actorAddress,
      });
      extension = {
        ...extension,
        tools: union.map((name) => ({ name, permission: 'read' as const, requiresHumanApproval: false })),
        endpointUrl: target.endpointUrl,
      };
    }
  }

  void synced;
  return assignTools(extension, input);
}

type ExtensionRow = Awaited<ReturnType<typeof listExtensions>>[number];

async function assignTools(
  extension: ExtensionRow,
  input: {
    organizationId: string;
    actorAddress: string;
    sessionId: string;
    agentKey: string;
    source: 'digitalocean' | 'google';
    provider: string;
  },
): Promise<CapabilityAssignmentResult> {
  const available = extension.tools.map((tool) => tool.name);
  const desired = resolveCapabilityPack(input.source, input.provider, available).filter((tool) =>
    available.includes(tool),
  );
  if (!desired.length) {
    throw new CapabilityAssignmentError('CAPABILITY_TOOLS_MISSING', 'El endpoint no expone las tools de consulta.');
  }

  const assignments = await listSessionExtensions({
    sessionId: input.sessionId,
    agentKey: input.agentKey,
    actorAddress: input.actorAddress,
  });
  const current = assignments.find((row) => row.extensionId === extension.extensionId);
  const merged = Array.from(new Set([...(current?.allowedTools ?? []), ...desired]));
  const alreadyAssigned = Boolean(current && desired.every((tool) => current.allowedTools.includes(tool)));

  if (!alreadyAssigned) {
    await assignExtensionToAgent({
      sessionId: input.sessionId,
      agentKey: input.agentKey,
      extensionId: extension.extensionId,
      enabled: true,
      allowedTools: merged,
      actorAddress: input.actorAddress,
    });
  }

  return {
    assigned: true,
    extensionId: extension.extensionId,
    tools: merged,
    alreadyAssigned,
  };
}

export type CapabilityAssignmentStatus = {
  registered: boolean;
  assigned: boolean;
  canEnable: boolean;
  canRequestEnable: boolean;
  tools: string[];
};

/** Estado de habilitación para un agente concreto (sin mutar nada). */
export async function getCapabilityAssignmentStatus(input: {
  organizationId: string;
  actorAddress: string;
  sessionId?: string;
  agentKey?: string;
  source: 'digitalocean' | 'google';
  provider: string;
  role: 'owner' | 'admin' | 'operator' | 'viewer';
}): Promise<CapabilityAssignmentStatus> {
  const canConnect = input.role === 'owner' || input.role === 'admin';
  const base = {
    canEnable: false,
    canRequestEnable: input.role === 'operator',
  };

  const extensions = await listExtensions(input.organizationId, input.actorAddress).catch(() => []);
  const key = capabilityExtensionKey(input.source, input.provider);
  const extension =
    extensions.find((row) => row.key === key) ??
    (input.source === 'google'
      ? extensions.find(
          (row) =>
            row.authProvider === 'google' &&
            row.tools.some((tool) => tool.name.startsWith(`${input.provider}_`)),
        ) ?? null
      : null);

  if (!extension) {
    const desired = resolveCapabilityPack(input.source, input.provider, []);
    return { registered: false, assigned: false, tools: desired, ...base, canEnable: canConnect };
  }

  const available = extension.tools.map((tool) => tool.name);
  const desired = resolveCapabilityPack(input.source, input.provider, available).filter((tool) =>
    available.includes(tool),
  );
  if (!desired.length) {
    return { registered: true, assigned: false, tools: [], ...base, canEnable: false };
  }

  if (!input.sessionId || !input.agentKey) {
    return { registered: true, assigned: false, tools: desired, ...base, canEnable: canConnect };
  }

  const assignments = await listSessionExtensions({
    sessionId: input.sessionId,
    agentKey: input.agentKey,
    actorAddress: input.actorAddress,
  }).catch(() => []);
  const current = assignments.find((row) => row.extensionId === extension.extensionId);
  const assigned = Boolean(current && desired.every((tool) => current.allowedTools.includes(tool)));
  return {
    registered: true,
    assigned,
    tools: desired,
    canEnable: canConnect && !assigned,
    canRequestEnable: input.role === 'operator' && !assigned,
  };
}
