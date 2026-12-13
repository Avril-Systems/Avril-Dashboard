/**
 * Política de capacidades (P2): registro, asignación y autorización.
 *
 * Módulo puro, sin imports de Convex ni de servidor: lo comparten las funciones
 * de `convex/extensions.ts` y los tests (`script/extensions-policy-check.mjs`).
 *
 * Reglas:
 * - El aislamiento es por `(organizationId, sessionId, agentKey)`.
 * - Un MCP `http` exige un endpoint HTTPS válido (la protección SSRF ocurre al
 *   conectar). Un MCP `stdio` exige un servidor del registro allowlisted; el
 *   comando nunca viene de la organización.
 * - Una tool MCP solo es válida si está en la allowlist de tools.
 * - Toda tool `write` exige aprobación humana explícita.
 * - `decideExtensionInvocation` no ejecuta nada: solo decide.
 */

import { isOAuthProviderId, isProviderEndpoint } from './oauthProviders';
import { isGatewayActorId, isGatewayEndpoint, isGatewayProviderId } from './gatewayProviders';
import { isCredentialProvider } from './extensionCredentials';
import {
  EXTENSION_TRANSPORTS,
  getStdioServer,
  isExtensionTransport,
  isStdioServerAllowed,
  type ExtensionTransport,
} from './extensionServers';

export const EXTENSION_TYPES = ['mcp', 'api', 'tool', 'skill'] as const;
export type ExtensionType = (typeof EXTENSION_TYPES)[number];

export const TOOL_PERMISSIONS = ['read', 'write'] as const;
export type ToolPermission = (typeof TOOL_PERMISSIONS)[number];

/** Restricción de endpoints heredada de `sharedMcpToolExecutor` (S01). */
export const ALLOWED_MCP_ENDPOINTS = ['https://api.you.com/mcp/free'] as const;

/**
 * V1 P2: el endpoint ya no está limitado a una allowlist global. Cualquier
 * organización puede registrar un MCP HTTPS; la protección SSRF se hace al
 * conectar (DNS + IP pinneada) y el admin aprueba las tools descubiertas.
 */

/** Restricción de tools heredada de `sharedMcpToolExecutor` (S01). */
export const ALLOWED_MCP_TOOLS = ['you-search', 'you-extract', 'you-discover'] as const;

/** Modos de autenticación saliente. `oauth` usa una conexión por organización. */
export const MCP_AUTH_MODES = ['none', 'api_key', 'oauth', 'gateway'] as const;
export type McpAuthMode = (typeof MCP_AUTH_MODES)[number];

const SAFE_HEADER_NAME = /^[A-Za-z][A-Za-z0-9-]{1,63}$/;

export function isMcpAuthMode(value: unknown): value is McpAuthMode {
  return typeof value === 'string' && (MCP_AUTH_MODES as readonly string[]).includes(value);
}

export function isSafeAuthHeader(value: unknown): boolean {
  return typeof value === 'string' && SAFE_HEADER_NAME.test(value) && !/^(host|content-length|cookie|set-cookie)$/i.test(value);
}

/**
 * Capacidades nativas (sin endpoint externo): se ejecutan en el worker con
 * código nuestro. `web-fetch` reutiliza la validación anti-SSRF de Iván (PR #9).
 */
export const NATIVE_CAPABILITIES = {
  'web-fetch': { tools: ['fetch_url'] },
} as const;

export const ALLOWED_NATIVE_TOOLS = ['fetch_url'] as const;

export function isNativeCapability(key: unknown): boolean {
  return typeof key === 'string' && Object.keys(NATIVE_CAPABILITIES).includes(key);
}

const SAFE_NAME = /^[a-z0-9][a-z0-9._-]{1,63}$/;
const SAFE_KEY = /^[a-z0-9][a-z0-9-]{1,40}$/;
const SAFE_CREDENTIAL_REF = /^[A-Z][A-Z0-9_]{2,60}$/;

export type ExtensionTool = {
  name: string;
  permission: ToolPermission;
  requiresHumanApproval: boolean;
  /** Esquema de argumentos declarado al registrar (evita red/spawn por turno). */
  inputSchema?: unknown;
  /** `metered` exige cotización y reserva de presupuesto. */
  cost?: 'none' | 'metered';
  /** Tool read de la misma capacidad que emite `cost_quote`. */
  quoteToolId?: string;
  /** Args que se reenvían a la tool de cotización (proyección declarada). */
  quoteArgKeys?: string[];
  /** `false` permite invocarla sin credencial (catálogo/cotización pública). */
  requiresCredential?: boolean;
  /** Args estáticos para la tool de cotización, derivados de esta operación. */
  quoteArgs?: Record<string, unknown>;
};

export type ExtensionDefinition = {
  key: string;
  name: string;
  type: ExtensionType;
  endpointUrl?: string;
  transport?: ExtensionTransport;
  /** Servidor del registro allowlisted; obligatorio para `transport=stdio`. */
  stdioServerId?: string;
  tools: ExtensionTool[];
  authMode?: McpAuthMode;
  /** Proveedor de credencial (api_key), OAuth o gateway. */
  authProvider?: string;
  /** Actor del endpoint de gateway; deriva de la organización, no del cliente. */
  authActorId?: string;
};

export type ExtensionRecord = ExtensionDefinition & { enabled: boolean; organizationId: string };

export type AssignmentRecord = {
  organizationId: string;
  sessionId: string;
  agentKey: string;
  enabled: boolean;
  allowedTools: string[];
};

export type InvocationContext = {
  organizationId: string;
  sessionId: string;
  agentKey: string;
  sessionBelongsToOrganization: boolean;
  agentExistsInSession: boolean;
};

export type InvocationDecision = {
  allowed: boolean;
  code:
    | 'allowed_read'
    | 'allowed_write_requires_proposal'
    | 'session_org_mismatch'
    | 'extension_org_mismatch'
    | 'agent_not_in_session'
    | 'extension_disabled'
    | 'not_assigned'
    | 'assignment_scope_mismatch'
    | 'assignment_disabled'
    | 'tool_not_registered'
    | 'tool_not_allowed'
    | 'endpoint_not_allowed'
    | 'stdio_server_not_allowed'
    | 'stdio_provider_mismatch'
    | 'oauth_provider_missing'
    | 'oauth_write_not_allowed'
    | 'gateway_provider_missing'
    | 'gateway_actor_missing'
    | 'gateway_write_not_allowed';
  requiresProposal: boolean;
  tool?: ExtensionTool;
};

export function isExtensionType(value: unknown): value is ExtensionType {
  return typeof value === 'string' && (EXTENSION_TYPES as readonly string[]).includes(value);
}

export function isToolPermission(value: unknown): value is ToolPermission {
  return typeof value === 'string' && (TOOL_PERMISSIONS as readonly string[]).includes(value);
}

export function isSafeCredentialRef(value: unknown): boolean {
  return typeof value === 'string' && SAFE_CREDENTIAL_REF.test(value);
}

/**
 * Normaliza un endpoint: exige https, rechaza credenciales embebidas, hash y
 * query, y elimina el slash final. Devuelve `null` si no es utilizable.
 */
export function normalizeEndpoint(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  if (url.search || url.hash) return null;
  const path = url.pathname.replace(/\/+$/, '');
  return `https://${url.host.toLowerCase()}${path}`;
}

export function isAllowedEndpoint(raw: unknown): boolean {
  // Solo sintaxis segura aquí; la validación de IP/DNS ocurre al conectar.
  return normalizeEndpoint(raw) !== null;
}

export function isAllowedMcpTool(name: unknown): boolean {
  return typeof name === 'string' && (ALLOWED_MCP_TOOLS as readonly string[]).includes(name);
}

function isSafeToolName(name: unknown): name is string {
  return typeof name === 'string' && SAFE_NAME.test(name);
}

export type ValidationResult = { ok: boolean; errors: string[] };

export function validateExtensionDefinition(input: {
  key: unknown;
  name: unknown;
  type: unknown;
  endpointUrl?: unknown;
  transport?: unknown;
  stdioServerId?: unknown;
  tools: unknown;
  authMode?: unknown;
  authProvider?: unknown;
  authActorId?: unknown;
  authHeaderName?: unknown;
}): ValidationResult {
  const errors: string[] = [];

  if (typeof input.key !== 'string' || !SAFE_KEY.test(input.key)) {
    errors.push('key: debe coincidir con ^[a-z0-9][a-z0-9-]{1,40}$');
  }
  if (typeof input.name !== 'string' || input.name.trim().length < 2 || input.name.trim().length > 80) {
    errors.push('name: longitud entre 2 y 80 caracteres');
  }
  if (!isExtensionType(input.type)) {
    errors.push(`type: debe ser uno de ${EXTENSION_TYPES.join(', ')}`);
  }

  const transport = input.transport ?? 'http';
  if (!isExtensionTransport(transport)) {
    errors.push(`transport: debe ser ${EXTENSION_TRANSPORTS.join(' | ')}`);
  }
  if (input.type !== 'mcp' && transport !== 'http') {
    errors.push('transport: solo aplica a type=mcp');
  }

  if (input.type === 'tool') {
    if (!isNativeCapability(input.key)) {
      errors.push(`key: capacidad nativa desconocida para type=tool (${input.key})`);
    }
    if (input.endpointUrl !== undefined && input.endpointUrl !== null) {
      errors.push('endpointUrl: no aplica a una capacidad nativa');
    }
  } else if (input.type === 'mcp' && transport === 'stdio') {
    if (input.endpointUrl !== undefined && input.endpointUrl !== null) {
      errors.push('endpointUrl: no aplica a transport=stdio');
    }
    if (typeof input.stdioServerId !== 'string' || !input.stdioServerId) {
      errors.push('stdioServerId: obligatorio para transport=stdio');
    } else if (!getStdioServer(input.stdioServerId)) {
      errors.push('stdioServerId: servidor desconocido');
    } else if (!isStdioServerAllowed(input.stdioServerId)) {
      errors.push('stdioServerId: servidor no autorizado en este entorno');
    }
  } else if (input.type === 'mcp') {
    if (input.endpointUrl === undefined || input.endpointUrl === null) {
      errors.push('endpointUrl: obligatorio para type=mcp');
    } else if (!isAllowedEndpoint(input.endpointUrl)) {
      errors.push(`endpointUrl: no permitido (${ALLOWED_MCP_ENDPOINTS.join(', ')})`);
    }
    if (input.stdioServerId !== undefined && input.stdioServerId !== null) {
      errors.push('stdioServerId: solo aplica a transport=stdio');
    }
  } else if (input.endpointUrl !== undefined && input.endpointUrl !== null && !isAllowedEndpoint(input.endpointUrl)) {
    errors.push('endpointUrl: no permitido');
  }

  if (input.type === 'mcp') {
    const authMode = input.authMode ?? 'none';
    if (!isMcpAuthMode(authMode)) errors.push(`authMode: debe ser ${MCP_AUTH_MODES.join(' | ')}`);
    if (transport === 'stdio') {
      const server = typeof input.stdioServerId === 'string' ? getStdioServer(input.stdioServerId) : null;
      if (authMode === 'oauth' || authMode === 'gateway') {
        errors.push('authMode: oauth y gateway solo aplican a transport=http');
      } else if (authMode === 'api_key') {
        if (!isCredentialProvider(input.authProvider)) {
          errors.push('authProvider: proveedor de credencial desconocido para api_key');
        } else if (server && input.authProvider !== server.provider) {
          errors.push('authProvider: no coincide con el proveedor del servidor stdio');
        }
        if (!server?.credentialEnv) {
          errors.push('stdioServerId: el servidor no acepta credencial');
        }
        if (input.authHeaderName !== undefined && input.authHeaderName !== null) {
          errors.push('authHeaderName: no aplica a transport=stdio');
        }
      } else if (input.authHeaderName !== undefined && input.authHeaderName !== null) {
        errors.push('authHeaderName: solo aplica a authMode=api_key');
      }
    } else if (authMode === 'api_key') {
      if (!isCredentialProvider(input.authProvider)) {
        errors.push('authProvider: proveedor de credencial desconocido para api_key');
      }
      if (input.authHeaderName !== undefined && !isSafeAuthHeader(input.authHeaderName)) {
        errors.push('authHeaderName: header inválido para api_key');
      }
    } else if (authMode === 'oauth') {
      if (!isOAuthProviderId(input.authProvider)) {
        errors.push('authProvider: proveedor OAuth desconocido');
      } else if (!isProviderEndpoint(input.authProvider, input.endpointUrl)) {
        errors.push('endpointUrl: no pertenece al proveedor OAuth');
      }
      if (input.authHeaderName !== undefined && input.authHeaderName !== null) {
        errors.push('authHeaderName: no aplica a authMode=oauth');
      }
    } else if (authMode === 'gateway') {
      if (!isGatewayProviderId(input.authProvider)) {
        errors.push('authProvider: proveedor de gateway desconocido');
      } else if (!isGatewayEndpoint(input.authProvider, input.endpointUrl)) {
        errors.push('endpointUrl: no pertenece al proveedor de gateway');
      }
      if (!isGatewayActorId(input.authActorId)) {
        errors.push('authActorId: actor de gateway inválido');
      }
      if (input.authHeaderName !== undefined && input.authHeaderName !== null) {
        errors.push('authHeaderName: no aplica a authMode=gateway');
      }
    } else if (input.authHeaderName !== undefined && input.authHeaderName !== null) {
      errors.push('authHeaderName: solo aplica a authMode=api_key');
    }
  }

  if (!Array.isArray(input.tools) || input.tools.length === 0) {
    errors.push('tools: al menos una tool');
    return { ok: errors.length === 0, errors };
  }

  const seen = new Set<string>();
  for (const raw of input.tools) {
    if (!raw || typeof raw !== 'object') {
      errors.push('tools: entrada inválida');
      continue;
    }
    const tool = raw as Record<string, unknown>;
    const name = tool.name;
    if (!isSafeToolName(name)) {
      errors.push('tools[].name: nombre inválido');
      continue;
    }
    if (seen.has(name)) {
      errors.push(`tools[].name: duplicado (${name})`);
      continue;
    }
    seen.add(name);

    if (!isToolPermission(tool.permission)) {
      errors.push(`tools[${name}].permission: debe ser read o write`);
      continue;
    }
    if (tool.permission === 'write' && tool.requiresHumanApproval !== true) {
      errors.push(`tools[${name}]: una tool write exige requiresHumanApproval=true`);
    }
    if (tool.cost !== undefined && tool.cost !== 'none' && tool.cost !== 'metered') {
      errors.push(`tools[${name}].cost: debe ser none o metered`);
    }
    if (tool.quoteToolId !== undefined && (typeof tool.quoteToolId !== 'string' || !tool.quoteToolId)) {
      errors.push(`tools[${name}].quoteToolId: debe ser un nombre de tool`);
    }
    if (tool.quoteArgKeys !== undefined) {
      if (!Array.isArray(tool.quoteArgKeys) || tool.quoteArgKeys.length > 20) {
        errors.push(`tools[${name}].quoteArgKeys: máximo 20 claves`);
      } else if (tool.quoteArgKeys.some((key) => typeof key !== 'string' || !key.trim())) {
        errors.push(`tools[${name}].quoteArgKeys: claves inválidas`);
      }
    }
    if (tool.cost !== 'metered' && (tool.quoteToolId !== undefined || tool.quoteArgKeys !== undefined)) {
      errors.push(`tools[${name}]: quoteToolId/quoteArgKeys solo aplican a cost=metered`);
    }
    if (tool.requiresCredential !== undefined && typeof tool.requiresCredential !== 'boolean') {
      errors.push(`tools[${name}].requiresCredential: debe ser boolean`);
    }
    if (tool.quoteArgs !== undefined) {
      if (tool.cost !== 'metered') {
        errors.push(`tools[${name}]: quoteArgs solo aplica a cost=metered`);
      } else if (!tool.quoteArgs || typeof tool.quoteArgs !== 'object' || Array.isArray(tool.quoteArgs)) {
        errors.push(`tools[${name}].quoteArgs: debe ser un objeto`);
      } else {
        try {
          if (JSON.stringify(tool.quoteArgs).length > 2_000) {
            errors.push(`tools[${name}].quoteArgs: excede 2k caracteres`);
          }
        } catch {
          errors.push(`tools[${name}].quoteArgs: no serializable`);
        }
      }
    }
    if (tool.inputSchema !== undefined && tool.inputSchema !== null) {
      if (typeof tool.inputSchema !== 'object' || Array.isArray(tool.inputSchema)) {
        errors.push(`tools[${name}].inputSchema: debe ser un objeto`);
      } else {
        try {
          if (JSON.stringify(tool.inputSchema).length > 20_000) {
            errors.push(`tools[${name}].inputSchema: excede 20k caracteres`);
          }
        } catch {
          errors.push(`tools[${name}].inputSchema: no serializable`);
        }
      }
    }
    if ((input.authMode ?? 'none') === 'oauth' && tool.permission !== 'read') {
      errors.push(`tools[${name}]: una capacidad OAuth solo admite tools read`);
    }
    if ((input.authMode ?? 'none') === 'gateway' && tool.permission !== 'read') {
      errors.push(`tools[${name}]: una capacidad de gateway solo admite tools read`);
    }
      if (input.type === 'tool' && !(ALLOWED_NATIVE_TOOLS as readonly string[]).includes(name)) {
      errors.push(`tools[${name}]: tool nativa no permitida (${ALLOWED_NATIVE_TOOLS.join(', ')})`);
    }
  }

  if (errors.length === 0 && Array.isArray(input.tools)) {
    const byName = new Map<string, Record<string, unknown>>();
    for (const raw of input.tools) {
      if (raw && typeof raw === 'object') {
        const tool = raw as Record<string, unknown>;
        if (typeof tool.name === 'string') byName.set(tool.name, tool);
      }
    }
    for (const [name, tool] of byName) {
      if (tool.cost !== 'metered') continue;
      const quoteToolId = tool.quoteToolId;
      if (typeof quoteToolId !== 'string' || !quoteToolId) {
        errors.push(`tools[${name}]: una tool metered exige quoteToolId`);
        continue;
      }
      const quoteTool = byName.get(quoteToolId);
      if (!quoteTool) {
        errors.push(`tools[${name}].quoteToolId: no existe en la capacidad`);
      } else if (quoteTool.permission !== 'read') {
        errors.push(`tools[${name}].quoteToolId: debe ser una tool read`);
      } else if (quoteToolId === name) {
        errors.push(`tools[${name}].quoteToolId: no puede ser la misma tool`);
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

/** Interseca las tools pedidas con las registradas, conservando el orden del registro. */
export function sanitizeAllowedTools(extension: ExtensionDefinition, requested: unknown): string[] {
  const requestedSet = new Set(
    Array.isArray(requested) ? requested.filter((value): value is string => typeof value === 'string') : [],
  );
  return extension.tools.filter((tool) => requestedSet.has(tool.name)).map((tool) => tool.name);
}

/**
 * Decide si una invocación está autorizada. No ejecuta ni escribe nada.
 * El orden de las comprobaciones es intencional: primero el aislamiento,
 * después el estado y por último la tool.
 */
export function decideExtensionInvocation(input: {
  context: InvocationContext;
  extension: ExtensionRecord;
  assignment: AssignmentRecord | null;
  toolId: unknown;
}): InvocationDecision {
  const { context, extension, assignment, toolId } = input;

  if (!context.sessionBelongsToOrganization) {
    return { allowed: false, code: 'session_org_mismatch', requiresProposal: false };
  }
  if (extension.organizationId !== context.organizationId) {
    return { allowed: false, code: 'extension_org_mismatch', requiresProposal: false };
  }
  if (!context.agentExistsInSession) {
    return { allowed: false, code: 'agent_not_in_session', requiresProposal: false };
  }
  if (!extension.enabled) {
    return { allowed: false, code: 'extension_disabled', requiresProposal: false };
  }
  if (!assignment) {
    return { allowed: false, code: 'not_assigned', requiresProposal: false };
  }
  if (
    assignment.organizationId !== context.organizationId ||
    assignment.sessionId !== context.sessionId ||
    assignment.agentKey !== context.agentKey
  ) {
    return { allowed: false, code: 'assignment_scope_mismatch', requiresProposal: false };
  }
  if (!assignment.enabled) {
    return { allowed: false, code: 'assignment_disabled', requiresProposal: false };
  }

  const tool = extension.tools.find((candidate) => candidate.name === toolId);
  if (!tool) {
    return { allowed: false, code: 'tool_not_registered', requiresProposal: false };
  }
  if (!assignment.allowedTools.includes(tool.name)) {
    return { allowed: false, code: 'tool_not_allowed', requiresProposal: false };
  }
  if (extension.type === 'mcp' && extension.authMode === 'oauth') {
    if (!isOAuthProviderId(extension.authProvider)) {
      return { allowed: false, code: 'oauth_provider_missing', requiresProposal: false };
    }
    if (!isProviderEndpoint(extension.authProvider, extension.endpointUrl)) {
      return { allowed: false, code: 'endpoint_not_allowed', requiresProposal: false };
    }
    if (tool.permission !== 'read') {
      return { allowed: false, code: 'oauth_write_not_allowed', requiresProposal: false };
    }
  }
  if (extension.type === 'mcp' && extension.authMode === 'gateway') {
    if (!isGatewayProviderId(extension.authProvider)) {
      return { allowed: false, code: 'gateway_provider_missing', requiresProposal: false };
    }
    if (!isGatewayActorId(extension.authActorId)) {
      return { allowed: false, code: 'gateway_actor_missing', requiresProposal: false };
    }
    if (!isGatewayEndpoint(extension.authProvider, extension.endpointUrl)) {
      return { allowed: false, code: 'endpoint_not_allowed', requiresProposal: false };
    }
    if (tool.permission !== 'read') {
      return { allowed: false, code: 'gateway_write_not_allowed', requiresProposal: false };
    }
  }
  if (extension.type === 'mcp' && (extension.transport ?? 'http') === 'stdio') {
    const server = getStdioServer(extension.stdioServerId);
    if (!server || !isStdioServerAllowed(extension.stdioServerId)) {
      return { allowed: false, code: 'stdio_server_not_allowed', requiresProposal: false };
    }
    if (extension.authMode === 'api_key' && extension.authProvider !== server.provider) {
      return { allowed: false, code: 'stdio_provider_mismatch', requiresProposal: false };
    }
  } else if (extension.type === 'mcp' && !isAllowedEndpoint(extension.endpointUrl)) {
    return { allowed: false, code: 'endpoint_not_allowed', requiresProposal: false };
  }
  if (tool.permission === 'write') {
    return {
      allowed: true,
      code: 'allowed_write_requires_proposal',
      requiresProposal: true,
      tool,
    };
  }
  return { allowed: true, code: 'allowed_read', requiresProposal: false, tool };
}
