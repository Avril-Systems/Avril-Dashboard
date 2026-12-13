/**
 * Aprovisionamiento de un endpoint de DigitalOcean Action Gateway por organización.
 *
 * El actor y el nombre del endpoint se derivan del `organizationId` server-side;
 * el cliente nunca los elige. Idempotente: si ya existe target para la
 * organización, no crea nada.
 */

import {
  gatewayActorForOrganization,
  gatewayEndpointName,
} from '../../../convex/lib/gatewayProviders.ts';
import {
  buildGatewayPolicy,
  type GatewayEndpoint,
} from './digitalOceanControlPlane.ts';

export const GATEWAY_PROVIDER = 'digitalocean';
export const GATEWAY_EXTENSION_KEY = 'digitalocean-action-gateway';
export const GATEWAY_EXTENSION_NAME = 'DigitalOcean Action Gateway';
export const GATEWAY_DEFAULT_DAILY_QUOTA = 50;

export class GatewayProvisionError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'GatewayProvisionError';
    this.code = code;
  }
}

export type GatewayTool = { name: string; permission: 'read'; requiresHumanApproval: false };

export type ProvisionStore = {
  getTarget(
    organizationId: string,
    provider: string,
  ): Promise<{ endpointUrl: string; actorId: string; enabled: boolean } | null>;
  upsertTarget(input: {
    organizationId: string;
    provider: string;
    endpointUrl: string;
    actorId: string;
    enabled: boolean;
    actorAddress: string;
  }): Promise<unknown>;
  upsertExtension(input: {
    organizationId: string;
    key: string;
    name: string;
    type: 'mcp';
    endpointUrl: string;
    authMode: 'gateway';
    authProvider: string;
    authActorId: string;
    tools: GatewayTool[];
    config: { dailyQuota: number };
    enabled: boolean;
    actorAddress: string;
  }): Promise<{ extensionId: string; created: boolean }>;
};

export type ProvisionControl = {
  findEndpointByName(name: string): Promise<GatewayEndpoint | null>;
  createEndpoint(input: {
    name: string;
    actorId: string;
    tools: string[];
    preloadTools: string[];
    policy: ReturnType<typeof buildGatewayPolicy>;
  }): Promise<GatewayEndpoint>;
  listReadOnlyCatalogTools(): Promise<Array<{ name: string; provider: string }>>;
};

export type ProvisionDiscover = (input: {
  provider: string;
  endpointUrl: string;
  actorId: string;
}) => Promise<{ tools: GatewayTool[]; total: number }>;

export type ProvisionResult = {
  created: boolean;
  endpointUrl: string;
  actorId: string;
  provider: string;
  tools: number;
  extensionId: string | null;
};

export async function provisionGateway(input: {
  organizationId: string;
  actorAddress: string;
  store: ProvisionStore;
  control: ProvisionControl;
  discover: ProvisionDiscover;
}): Promise<ProvisionResult> {
  const { organizationId, actorAddress } = input;

  const existing = await input.store.getTarget(organizationId, GATEWAY_PROVIDER);
  if (existing && existing.enabled) {
    return {
      created: false,
      endpointUrl: existing.endpointUrl,
      actorId: existing.actorId,
      provider: GATEWAY_PROVIDER,
      tools: 0,
      extensionId: null,
    };
  }

  const actorId = gatewayActorForOrganization(organizationId);
  const name = gatewayEndpointName(organizationId);

  const selected = await input.control.listReadOnlyCatalogTools();
  const toolNames = Array.from(new Set(selected.map((tool) => tool.name)));
  if (!toolNames.length) {
    throw new GatewayProvisionError('no_read_only_tools', 'El catálogo no expuso tools read-only.');
  }

  let endpoint = await input.control.findEndpointByName(name);
  const createdEndpoint = !endpoint;
  if (!endpoint) {
    endpoint = await input.control.createEndpoint({
      name,
      actorId,
      tools: toolNames,
      preloadTools: toolNames,
      policy: buildGatewayPolicy(toolNames),
    });
  }
  if (endpoint.actorId && endpoint.actorId !== actorId) {
    throw new GatewayProvisionError(
      'endpoint_actor_mismatch',
      'El endpoint existente pertenece a otro actor; no se reutiliza.',
    );
  }

  const discovered = await input.discover({
    provider: GATEWAY_PROVIDER,
    endpointUrl: endpoint.mcpUrl,
    actorId,
  });
  if (!discovered.tools.length) {
    throw new GatewayProvisionError('no_read_only_tools', 'El endpoint no expuso tools read-only.');
  }

  await input.store.upsertTarget({
    organizationId,
    provider: GATEWAY_PROVIDER,
    endpointUrl: endpoint.mcpUrl,
    actorId,
    enabled: true,
    actorAddress,
  });

  const saved = await input.store.upsertExtension({
    organizationId,
    key: GATEWAY_EXTENSION_KEY,
    name: GATEWAY_EXTENSION_NAME,
    type: 'mcp',
    endpointUrl: endpoint.mcpUrl,
    authMode: 'gateway',
    authProvider: GATEWAY_PROVIDER,
    authActorId: actorId,
    tools: discovered.tools,
    config: { dailyQuota: GATEWAY_DEFAULT_DAILY_QUOTA },
    enabled: true,
    actorAddress,
  });

  return {
    created: createdEndpoint,
    endpointUrl: endpoint.mcpUrl,
    actorId,
    provider: GATEWAY_PROVIDER,
    tools: discovered.tools.length,
    extensionId: saved.extensionId,
  };
}
