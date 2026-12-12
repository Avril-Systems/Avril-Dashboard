import {
  DIGITALOCEAN_ACTOR_ID,
  DIGITALOCEAN_MCP_ENDPOINT,
} from './digitalOceanOAuth.ts';
import { DIGITALOCEAN_READ_ONLY_TOOLS, isDigitalOceanInvocationArgs } from '../../convex/lib/extensionPolicy.ts';

type Authorization = { bearerToken: string; actorId: string; owner: string };
type Connect = (endpoint: string, timeoutMs: number, options: { headers: Record<string, string> }) => Promise<any>;
type Dependencies = {
  getAuthorization: (owner: string) => Promise<Authorization>;
  connectMcp: Connect;
};

function normalizedAddress(value: unknown): string | null {
  if (typeof value !== 'string' || !/^0x[a-fA-F0-9]{40}$/.test(value)) return null;
  return value.toLowerCase();
}

function withoutToken(value: unknown, token: string): unknown {
  if (typeof value === 'string') return token ? value.split(token).join('[REDACTED]') : value;
  if (Array.isArray(value)) return value.map((entry) => withoutToken(entry, token));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, withoutToken(entry, token)]));
  }
  return value;
}

export class DigitalOceanGatewayError extends Error {
  readonly runResult: Record<string, unknown>;
  readonly classification: string;
  readonly httpStatus?: number;

  constructor(toolId: string, classification: string, latencyMs = 0, httpStatus?: number) {
    super(`DigitalOcean Gateway ${classification}.`);
    this.name = 'DigitalOceanGatewayError';
    this.classification = classification;
    this.httpStatus = httpStatus;
    this.runResult = {
      summary: {
        provider: 'digitalocean',
        toolId,
        latencyMs,
        httpStatus: httpStatus ?? null,
        errorClassification: classification,
      },
    };
  }
}

async function authorizationHeaders(owner: string, actorAddress: string, getAuthorization: Dependencies['getAuthorization'], toolId: string) {
  const normalizedActor = normalizedAddress(actorAddress);
  const normalizedOwner = normalizedAddress(owner);
  if (!normalizedActor || !normalizedOwner || normalizedActor !== normalizedOwner) {
    throw new DigitalOceanGatewayError(toolId, 'actor_owner_mismatch');
  }
  let authorization: Authorization;
  try {
    authorization = await getAuthorization(normalizedOwner);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const classification = /connection is required/i.test(message)
      ? 'oauth_token_missing'
      : /refresh/i.test(message)
        ? 'oauth_refresh_failed'
        : 'oauth_credentials_unavailable';
    throw new DigitalOceanGatewayError(toolId, classification);
  }
  const storedOwner = normalizedAddress(authorization?.owner);
  if (
    !storedOwner || storedOwner !== normalizedActor ||
    authorization.actorId !== DIGITALOCEAN_ACTOR_ID ||
    typeof authorization.bearerToken !== 'string' || !authorization.bearerToken
  ) {
    throw new DigitalOceanGatewayError(toolId, 'actor_owner_mismatch');
  }
  return {
    token: authorization.bearerToken,
    headers: {
      Authorization: `Bearer ${authorization.bearerToken}`,
      'X-Actor-Id': DIGITALOCEAN_ACTOR_ID,
    },
  };
}

/** Select only tools actually returned by the fixed Gateway and explicitly allowed here. */
export function selectDigitalOceanDiscoveredTools(tools: unknown) {
  if (!Array.isArray(tools)) return [];
  return tools
    .filter((tool) => tool && typeof tool === 'object' && typeof tool.name === 'string' && DIGITALOCEAN_READ_ONLY_TOOLS.includes(tool.name) && tool.annotations?.readOnlyHint !== false && tool.annotations?.destructiveHint !== true)
    .map((tool) => ({ name: tool.name, permission: 'read' as const, requiresHumanApproval: false }));
}

export async function discoverDigitalOceanGateway(owner: string, dependencies: Dependencies) {
  const { headers } = await authorizationHeaders(owner, owner, dependencies.getAuthorization, 'firecrawl_get_parse_formats');
  let connection: any;
  try {
    connection = await dependencies.connectMcp(DIGITALOCEAN_MCP_ENDPOINT, 12_000, { headers });
  } catch {
    throw new DigitalOceanGatewayError('firecrawl_get_parse_formats', 'gateway_unavailable');
  }
  if (!connection?.ok) {
    throw new DigitalOceanGatewayError(
      'firecrawl_get_parse_formats',
      connection?.kind === 'auth' ? 'gateway_auth' : 'gateway_unavailable',
      connection?.latencyMs ?? 0,
      connection?.httpStatus,
    );
  }
  let listed: any;
  try {
    listed = await connection.data.listTools();
  } catch {
    throw new DigitalOceanGatewayError('firecrawl_get_parse_formats', 'gateway_unavailable');
  }
  if (!listed?.ok) {
    throw new DigitalOceanGatewayError(
      'firecrawl_get_parse_formats',
      listed?.kind === 'auth' ? 'gateway_auth' : 'gateway_discovery_failed',
      listed?.latencyMs ?? 0,
      listed?.httpStatus,
    );
  }
  const tools = selectDigitalOceanDiscoveredTools(listed.data);
  if (!tools.length) throw new DigitalOceanGatewayError('firecrawl_get_parse_formats', 'tool_not_discovered', listed.latencyMs, listed.httpStatus);
  return { tools, httpStatus: listed.httpStatus, latencyMs: listed.latencyMs };
}

export async function invokeDigitalOceanReadTool(input: {
  actorAddress: string;
  oauthOwner: string;
  toolId: string;
  args: unknown;
}, dependencies: Dependencies) {
  if (!DIGITALOCEAN_READ_ONLY_TOOLS.includes(input.toolId as (typeof DIGITALOCEAN_READ_ONLY_TOOLS)[number]) || !isDigitalOceanInvocationArgs(input.args)) {
    throw new DigitalOceanGatewayError(input.toolId, 'tool_not_allowed');
  }
  const { token, headers } = await authorizationHeaders(input.oauthOwner, input.actorAddress, dependencies.getAuthorization, input.toolId);
  let connection: any;
  try {
    connection = await dependencies.connectMcp(DIGITALOCEAN_MCP_ENDPOINT, 30_000, { headers });
  } catch {
    throw new DigitalOceanGatewayError(input.toolId, 'gateway_unavailable');
  }
  if (!connection?.ok) {
    throw new DigitalOceanGatewayError(input.toolId, connection?.kind === 'auth' ? 'gateway_auth' : 'gateway_initialize_failed', connection?.latencyMs ?? 0, connection?.httpStatus);
  }
  let listed: any;
  try {
    listed = await connection.data.listTools();
  } catch {
    throw new DigitalOceanGatewayError(input.toolId, 'gateway_discovery_failed');
  }
  if (!listed?.ok) {
    throw new DigitalOceanGatewayError(input.toolId, listed?.kind === 'auth' ? 'gateway_auth' : 'gateway_discovery_failed', listed?.latencyMs ?? 0, listed?.httpStatus);
  }
  if (!listed.data.some((tool: { name?: string }) => tool?.name === input.toolId)) {
    throw new DigitalOceanGatewayError(input.toolId, 'tool_not_discovered', listed.latencyMs, listed.httpStatus);
  }
  let called: any;
  try {
    called = await connection.data.callTool(input.toolId, {}, listed.data);
  } catch {
    throw new DigitalOceanGatewayError(input.toolId, 'gateway_call_failed');
  }
  if (!called?.ok) {
    throw new DigitalOceanGatewayError(input.toolId, called?.kind === 'auth' ? 'gateway_auth' : `gateway_${called?.kind ?? 'call_failed'}`, called?.latencyMs ?? 0, called?.httpStatus);
  }
  const result = withoutToken(called.data?.structured ?? null, token);
  const text = withoutToken(typeof called.data?.text === 'string' ? called.data.text : null, token);
  return {
    summary: {
      provider: 'digitalocean',
      toolId: input.toolId,
      latencyMs: called.latencyMs ?? null,
      httpStatus: called.httpStatus ?? null,
      errorClassification: null,
    },
    result,
    ...(text ? { text } : {}),
  };
}
