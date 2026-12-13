/**
 * Adaptador de DigitalOcean Action Gateway (primer proveedor de gateway).
 *
 * Avril administra el gateway con un token de servicio y expone un endpoint por
 * organización. El cliente final no necesita cuenta de DigitalOcean: las
 * conexiones de proveedor las custodia el gateway.
 *
 * Este módulo es puro respecto a Convex: solo conoce el protocolo MCP y la
 * configuración del proveedor.
 */

import { connectMcp, type McpTool } from '../mcpClient.ts';
import {
  getGatewayProvider,
  isGatewayActorId,
  isGatewayEndpoint,
  isGatewayProviderId,
} from '../../../convex/lib/gatewayProviders.ts';

export const GATEWAY_TOKEN_ENV = 'DIGITALOCEAN_ACTION_GATEWAY_TOKEN';

/**
 * Meta-tools que nunca se registran: `action_invoke` puede invocar cualquier
 * herramienta (incluidas escrituras) y `action_code` ejecuta código.
 */
export const GATEWAY_META_TOOLS = new Set(['action_invoke', 'action_code']);

export class GatewayConfigError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'GatewayConfigError';
    this.code = code;
  }
}

export class GatewayRuntimeError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'GatewayRuntimeError';
    this.code = code;
  }
}

/** Token de servicio de Avril. Solo se lee en servidor/worker. */
export function getGatewayServiceToken(env: NodeJS.ProcessEnv = process.env): string {
  const token = (env[GATEWAY_TOKEN_ENV] ?? '').trim();
  if (!token) {
    throw new GatewayConfigError(
      'missing_service_token',
      `Falta ${GATEWAY_TOKEN_ENV} en el entorno del servidor.`,
    );
  }
  return token;
}

/** Cabeceras MCP del gateway. El actor va como verificación de binding. */
export function buildGatewayHeaders(input: { token: string; actorId: string }): Record<string, string> {
  if (typeof input.token !== 'string' || input.token.trim() === '') {
    throw new GatewayConfigError('missing_service_token', 'Falta el token de servicio del gateway.');
  }
  if (!isGatewayActorId(input.actorId)) {
    throw new GatewayConfigError('invalid_actor_id', 'El actor del gateway no es válido.');
  }
  return {
    Authorization: `Bearer ${input.token.trim()}`,
    'X-Actor-Id': input.actorId,
  };
}

export type GatewayTool = { name: string; permission: 'read'; requiresHumanApproval: false };

/**
 * Solo tools explícitamente read-only. Sin `readOnlyHint: true` se asume write
 * y se descarta (fail-closed). Los meta-tools quedan fuera siempre.
 */
export function selectGatewayReadOnlyTools(tools: McpTool[]): GatewayTool[] {
  return tools
    .filter((tool) => typeof tool.name === 'string' && tool.name.trim() !== '')
    .filter((tool) => !GATEWAY_META_TOOLS.has(tool.name))
    .filter((tool) => tool.annotations?.readOnlyHint === true && tool.annotations?.destructiveHint !== true)
    .map((tool) => ({ name: tool.name, permission: 'read' as const, requiresHumanApproval: false as const }));
}

/**
 * Conecta al endpoint MCP de la organización con el token de servicio y
 * devuelve las tools read-only. No ejecuta ninguna tool.
 */
export async function discoverGatewayTools(input: {
  provider: string;
  endpointUrl: string;
  actorId: string;
  timeoutMs?: number;
  token?: string;
  connect?: typeof connectMcp;
}): Promise<{ tools: GatewayTool[]; total: number; endpointUrl: string; provider: string }> {
  if (!isGatewayProviderId(input.provider)) {
    throw new GatewayConfigError('unsupported_provider', 'Proveedor de gateway no soportado.');
  }
  if (!isGatewayEndpoint(input.provider, input.endpointUrl)) {
    throw new GatewayConfigError('endpoint_not_allowed', 'El endpoint no pertenece al proveedor de gateway.');
  }
  if (!isGatewayActorId(input.actorId)) {
    throw new GatewayConfigError('invalid_actor_id', 'El actor del gateway no es válido.');
  }

  const token = input.token ?? getGatewayServiceToken();
  const headers = buildGatewayHeaders({ token, actorId: input.actorId });
  const connect = input.connect ?? connectMcp;
  const connection = await connect(input.endpointUrl, input.timeoutMs ?? 15_000, { headers });
  if (!connection.ok) {
    throw new GatewayRuntimeError(
      `initialize_failed:${connection.kind ?? 'error'}`,
      'No se pudo abrir el endpoint del gateway.',
    );
  }
  const listed = await connection.data.listTools();
  if (!listed.ok) {
    throw new GatewayRuntimeError(
      `tools_failed:${listed.kind ?? 'error'}`,
      'El gateway no devolvió su catálogo de tools.',
    );
  }
  return {
    tools: selectGatewayReadOnlyTools(listed.data),
    total: listed.data.length,
    endpointUrl: input.endpointUrl,
    provider: getGatewayProvider(input.provider).id,
  };
}
