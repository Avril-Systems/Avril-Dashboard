/**
 * Ejecución server-only de las tools de lectura del orquestador (S02a).
 *
 * Todo sale de fuentes reales:
 *   - Swarmy (`swarmyServer`): eventos por run, actividades de la cola, heartbeats.
 *   - Convex de la app (`convexServer`): agentes de la sesión.
 *
 * Nunca hay side effects: no asigna actividades, no pausa/detiene agentes.
 * Si falta configuración o el backend falla, devuelve un error explícito
 * (la UI/modelo lo dice tal cual; no se inventan datos).
 */
import { isHarnessType } from '@/convex/lib/harnessActivities';
import {
  BLUEPRINT_SECTIONS,
  getSectionDef,
  normalizeAgentSectionInput,
  STATUS_LABELS,
} from '@/convex/lib/blueprint';
import { getWorkspaceBlueprint, saveAgentBlueprintSections } from '@/src/lib/blueprintServer';
import { assessHarnessContractsForSession } from '@/src/modules/harness/readinessServer';
import { isHarnessKey } from '@/convex/lib/harnessContracts';
import type { OrchestratorRequirement } from '@/src/modules/harness/readiness';
import { connectMcp } from '@/src/lib/mcpClient';
import type { McpTool } from '@/src/lib/mcpClient';
import {
  getSessionIntentions,
  listOrchestrationAgents,
  setSessionHarnessIntention,
  setSessionStrategy,
} from '@/src/lib/convexServer';
import { HarnessInputError, normalizeActivityInput } from '@/src/lib/harnessInput';
import {
  assignHarnessActivity,
  enqueueExtensionInvocation,
  getHarnessActivityResult,
  getHarnessConnections,
  getRunEvents,
  isSafeId,
  listSessionExtensions,
  listTenantActivities,
  sendRunCommand,
  SwarmyConfigError,
} from '@/src/lib/swarmyServer';
import type { HarnessActivityRow } from '@/src/lib/swarmyServer';
import { normalizeHarnessIntentions } from './intentionArgs';
import { getAgentTool } from './toolCatalog';
import type { ToolCall } from './toolProtocol';

export type AgentToolOutcome =
  | { tool: string; ok: true; data: unknown }
  | { tool: string; ok: false; error: string };

const MAX_ITEMS = 20;
const STALE_MS = 60_000;
const MAX_INTENTION_CHARS = 600;
const ACTIVITY_STATUSES = ['queued', 'running', 'completed', 'failed', 'blocked', 'cancelled'] as const;

type ActivityStatus = (typeof ACTIVITY_STATUSES)[number];

/** Espera máxima al worker cuando el agente invoca una capacidad. */
const CAPABILITY_WAIT_MS = 8_000;
/** Espera máxima permitida en get_activity_result.waitMs. */
const ACTIVITY_MAX_WAIT_MS = 10_000;
const ACTIVITY_POLL_MS = 400;
const TERMINAL_ACTIVITY_STATUSES = new Set<ActivityStatus>(['completed', 'failed', 'blocked', 'cancelled']);
/** Caché corta de tools/list por endpoint mientras sirve el proceso. */
const EXTENSION_TOOLS_CACHE_MS = 5 * 60_000;
const MAX_EXTENSION_TOOLS = 6;
const MAX_TOOL_SCHEMA_CHARS = 4_000;

const extensionToolsCache = new Map<string, { at: number; tools: McpTool[] }>();

type NativeToolSchema = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown> | null;
};

/**
 * Esquemas de las tools nativas (se ejecutan con código propio, sin MCP).
 * Debe coincidir con `script/harness-activity-adapters.mjs`.
 */
const NATIVE_TOOLS: Record<string, NativeToolSchema> = {
  fetch_url: {
    name: 'fetch_url',
    description:
      'Descarga una URL pública http(s), valida que no sea privada y devuelve el texto visible de la página.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'URL pública http(s) a leer.' },
        max_length: { type: 'number', description: 'Máximo de caracteres del texto devuelto.' },
      },
      required: ['url'],
      additionalProperties: false,
    },
  },
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function asWaitMs(value: unknown, fallback = 0): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(ACTIVITY_MAX_WAIT_MS, Math.max(0, Math.trunc(n)));
}

/** Sondea una actividad hasta que termina o vence la espera (sin side effects). */
async function waitForActivity(
  activityId: string,
  waitMs: number
): Promise<{ row: HarnessActivityRow | null; waitedMs: number }> {
  const started = Date.now();
  let row = await getHarnessActivityResult({ activityId });
  while (
    row &&
    !TERMINAL_ACTIVITY_STATUSES.has(row.status) &&
    Date.now() - started < waitMs
  ) {
    await sleep(ACTIVITY_POLL_MS);
    row = await getHarnessActivityResult({ activityId });
  }
  return { row, waitedMs: Date.now() - started };
}

function compactSchema(schema: Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  if (!schema) return null;
  if (JSON.stringify(schema).length <= MAX_TOOL_SCHEMA_CHARS) return schema;
  return {
    type: schema.type ?? 'object',
    properties: schema.properties ?? {},
    required: schema.required ?? [],
    note: 'Esquema truncado por tamaño; usa los nombres de argumentos listados.',
  };
}

function compactMcpTool(tool: McpTool) {
  return {
    name: tool.name,
    ...(tool.title ? { title: tool.title } : {}),
    description: String(tool.description ?? '').replace(/\s+/g, ' ').trim().slice(0, 400),
    inputSchema: compactSchema(tool.inputSchema as Record<string, unknown> | undefined),
    ...(tool.annotations?.readOnlyHint === true ? { readOnly: true } : {}),
  };
}

async function listEndpointTools(endpoint: string): Promise<{ ok: true; tools: McpTool[] } | { ok: false; error: string }> {
  const cached = extensionToolsCache.get(endpoint);
  if (cached && Date.now() - cached.at < EXTENSION_TOOLS_CACHE_MS) {
    return { ok: true, tools: cached.tools };
  }

  const connection = await connectMcp(endpoint, 8_000);
  if (!connection.ok) {
    return { ok: false, error: `MCP ${connection.kind ?? 'error'}: ${connection.message}` };
  }
  const listed = await connection.data.listTools();
  if (!listed.ok) {
    return { ok: false, error: `tools/list ${listed.kind ?? 'error'}: ${listed.message}` };
  }
  extensionToolsCache.set(endpoint, { at: Date.now(), tools: listed.data });
  return { ok: true, tools: listed.data };
}

function asString(value: unknown, max = 256): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
}

function asLimit(value: unknown, fallback = 20): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(50, Math.max(1, Math.trunc(n)));
}

function compactActivity(row: HarnessActivityRow) {
  return {
    activityId: row.activityId,
    runId: row.runId,
    harnessType: row.harnessType,
    activity: row.activity,
    title: row.title,
    status: row.status,
    error: row.error ?? null,
    createdAt: row.createdAt,
    finishedAt: row.finishedAt ?? null,
  };
}

async function runOverview(runId: string) {
  const [events, activities] = await Promise.all([
    getRunEvents(runId),
    listTenantActivities({ runId, includeResult: false, limit: MAX_ITEMS }),
  ]);

  const eventsByType: Record<string, number> = {};
  for (const event of events) {
    eventsByType[event.type] = (eventsByType[event.type] ?? 0) + 1;
  }

  const recentErrors = events
    .filter((event) => event.type === 'error.reported')
    .slice(-5)
    .map((event) => ({ at: event.createdAt, payload: event.payload ?? null }));

  return {
    runId,
    eventCount: events.length,
    firstAt: events[0]?.createdAt ?? null,
    lastAt: events[events.length - 1]?.createdAt ?? null,
    lastType: events[events.length - 1]?.type ?? null,
    eventsByType,
    recentErrors,
    activities: activities.slice(0, MAX_ITEMS).map(compactActivity),
  };
}

async function listActivities(args: Record<string, unknown>, scopeHarness: string | null = null) {
  const runId = asString(args.runId);
  if (runId !== undefined && !isSafeId(runId)) {
    throw new Error('runId inválido.');
  }

  const requestedHarness = asString(args.harnessType);
  if (requestedHarness !== undefined && !isHarnessType(requestedHarness)) {
    throw new Error('harnessType inválido (support | b2b | prospecting | marketing).');
  }
  if (scopeHarness && requestedHarness && requestedHarness !== scopeHarness) {
    throw new Error('Solo puedes consultar actividades de tu propio arnés.');
  }
  const harnessType = scopeHarness ?? requestedHarness;

  const statusRaw = asString(args.status);
  if (statusRaw !== undefined && !ACTIVITY_STATUSES.includes(statusRaw as ActivityStatus)) {
    throw new Error(`status inválido (${ACTIVITY_STATUSES.join(' | ')}).`);
  }

  const rows = await listTenantActivities({
    ...(runId ? { runId } : {}),
    ...(harnessType ? { harnessType } : {}),
    ...(statusRaw ? { status: statusRaw as ActivityStatus } : {}),
    includeResult: false,
    limit: asLimit(args.limit),
  });

  return {
    count: rows.length,
    activities: rows.map(compactActivity),
  };
}

async function harnessHealth() {
  const connections = await getHarnessConnections();
  const now = Date.now();

  const harnesses = connections.map((connection) => {
    const meta =
      connection.meta && typeof connection.meta === 'object' && !Array.isArray(connection.meta)
        ? (connection.meta as Record<string, unknown>)
        : {};
    const lastHeartbeat = typeof meta.lastHeartbeatAt === 'number' ? meta.lastHeartbeatAt : null;

    return {
      agentKey: connection.agentKey,
      harness: connection.name,
      status: connection.status,
      connected: typeof meta.connected === 'boolean' ? meta.connected : null,
      executing: typeof meta.executing === 'boolean' ? meta.executing : null,
      lastHeartbeatAt: lastHeartbeat !== null ? new Date(lastHeartbeat).toISOString() : null,
      stale: lastHeartbeat !== null ? now - lastHeartbeat > STALE_MS : null,
      isMock: typeof meta.isMock === 'boolean' ? meta.isMock : null,
    };
  });

  return {
    checkedAt: new Date(now).toISOString(),
    staleAfterMs: STALE_MS,
    count: harnesses.length,
    harnesses,
  };
}

async function listAgents(sessionId: string) {
  const rows = await listOrchestrationAgents({ sessionId });
  const agents = (rows ?? []).map((agent: any) => ({
    agentKey: agent.agentKey,
    name: agent.name,
    role: agent.role ?? null,
    status: agent.status,
    parentAgentKey: agent.parentAgentKey ?? null,
    updatedAt: agent.updatedAt ?? null,
  }));

  return { sessionId, count: agents.length, agents };
}

async function getActivityResult(args: Record<string, unknown>, scopeHarness: string | null) {
  const activityId = asString(args.activityId);
  if (!isSafeId(activityId)) throw new Error('activityId inválido o ausente.');

  const waitMs = asWaitMs(args.waitMs, 0);
  const { row, waitedMs } = await waitForActivity(activityId, waitMs);
  if (!row) throw new Error('Actividad no encontrada.');

  if (scopeHarness && row.harnessType !== scopeHarness) {
    throw new Error('Solo puedes consultar resultados de tu propio arnés.');
  }

  return {
    activityId: row.activityId,
    runId: row.runId,
    harnessType: row.harnessType,
    activity: row.activity,
    title: row.title,
    status: row.status,
    error: row.error ?? null,
    createdAt: row.createdAt,
    finishedAt: row.finishedAt ?? null,
    summary: row.summary ?? null,
    result: row.result ?? null,
    resultChars: JSON.stringify(row.result ?? null).length,
    waitedMs,
  };
}

/**
 * Tools reales de las capacidades asignadas al agente.
 *
 * - MCP: `tools/list` en vivo contra el endpoint registrado (caché corta).
 * - Nativas: esquema declarado en `NATIVE_TOOLS`.
 *
 * Nunca ejecuta nada; solo describe lo que el agente ya tiene permitido.
 */
async function listExtensionTools(
  context: {
    sessionId: string;
    agentKey?: string;
    actorAddress?: string | null;
  },
  args: Record<string, unknown>
) {
  if (!context.actorAddress) {
    throw new Error('Esta herramienta requiere sesión de operador verificada.');
  }

  const rows = await listSessionExtensions({
    sessionId: context.sessionId,
    agentKey: context.agentKey ?? 'agent',
    actorAddress: context.actorAddress,
  });

  const requested = asString(args.extensionKey, 64);
  const selected = requested ? rows.filter((row) => row.key === requested) : rows;
  if (requested && selected.length === 0) {
    throw new Error(`La capacidad '${requested}' no está asignada a este agente.`);
  }

  const extensions = [];
  for (const row of selected.slice(0, MAX_EXTENSION_TOOLS)) {
    const enabled = row.extensionEnabled && row.assignmentEnabled;
    const base = {
      key: row.key,
      name: row.name,
      type: row.type,
      enabled,
      allowedTools: row.allowedTools,
    };

    if (!enabled) {
      extensions.push({ ...base, tools: [], note: 'Capacidad deshabilitada; no se puede invocar.' });
      continue;
    }

    if (row.type === 'tool') {
      const tools = row.allowedTools.slice(0, MAX_EXTENSION_TOOLS).map(
        (name) =>
          NATIVE_TOOLS[name] ?? {
            name,
            description: 'Tool nativa sin esquema registrado en el servidor.',
            inputSchema: null,
          }
      );
      extensions.push({ ...base, transport: 'native', tools });
      continue;
    }

    if (!row.endpointUrl) {
      extensions.push({ ...base, transport: 'mcp', tools: [], error: 'La capacidad no tiene endpoint configurado.' });
      continue;
    }

    const listed = await listEndpointTools(row.endpointUrl);
    if (!listed.ok) {
      extensions.push({ ...base, transport: 'mcp', tools: [], error: listed.error });
      continue;
    }

    const allowed = new Set(row.allowedTools);
    const tools = listed.tools
      .filter((tool) => allowed.has(tool.name))
      .slice(0, MAX_EXTENSION_TOOLS)
      .map(compactMcpTool);
    extensions.push({ ...base, transport: 'mcp', tools });
  }

  return {
    count: extensions.length,
    extensions,
    ...(extensions.length
      ? {}
      : { note: 'No tienes capacidades asignadas en esta sesión. No inventes capacidades ni resultados.' }),
  };
}

/** Ejecuta una tool de LECTURA ya validada por `parseToolCall`. Las de escritura se rechazan. */
export async function executeAgentTool(
  call: ToolCall,
  context: {
    sessionId: string;
    harnessType?: string | null;
    agentKey?: string;
    actorAddress?: string | null;
    organizationId?: string | null;
  }
): Promise<AgentToolOutcome> {
  const def = getAgentTool(call.tool);
  if (!def) {
    return { tool: String(call.tool), ok: false, error: `Herramienta desconocida: ${String(call.tool)}.` };
  }
  if (def.kind !== 'read') {
    return {
      tool: call.tool,
      ok: false,
      error: `La herramienta ${call.tool} requiere confirmación explícita del operador.`,
    };
  }

  try {
    switch (call.tool) {
      case 'run_overview': {
        const runId = asString(call.args.runId);
        if (!isSafeId(runId)) throw new Error('runId inválido o ausente.');
        return { tool: call.tool, ok: true, data: await runOverview(runId) };
      }
      case 'get_intentions':
        return {
          tool: call.tool,
          ok: true,
          data: await getSessionIntentions({ sessionId: context.sessionId }),
        };
      case 'get_my_intention': {
        if (!context.harnessType) throw new Error('Solo un agente de arnés tiene intención particular.');
        const all = await getSessionIntentions({ sessionId: context.sessionId });
        return {
          tool: call.tool,
          ok: true,
          data: {
            strategic: all.strategic,
            particular: all.harness[context.harnessType] ?? null,
          },
        };
      }
      case 'get_activity_result':
        return {
          tool: call.tool,
          ok: true,
          data: await getActivityResult(call.args, context.harnessType ?? null),
        };
      case 'list_activities':
        return {
          tool: call.tool,
          ok: true,
          data: await listActivities(call.args, context.harnessType ?? null),
        };
      case 'harness_health':
        return { tool: call.tool, ok: true, data: await harnessHealth() };
      case 'list_extensions': {
        if (!context.actorAddress) {
          return { tool: call.tool, ok: false, error: 'Esta herramienta requiere sesión de operador verificada.' };
        }
        const rows = await listSessionExtensions({
            sessionId: context.sessionId,
            agentKey: context.agentKey ?? 'agent',
            actorAddress: context.actorAddress,
          });
          return {
            tool: call.tool,
            ok: true,
            data: {
              extensions: rows.slice(0, MAX_ITEMS).map((row) => ({
                key: row.key,
                name: row.name,
                type: row.type,
                enabled: row.extensionEnabled && row.assignmentEnabled,
                allowedTools: row.allowedTools,
              })),
            },
          };
      }
      case 'list_extension_tools':
        return {
          tool: call.tool,
          ok: true,
          data: await listExtensionTools(
            {
              sessionId: context.sessionId,
              agentKey: context.agentKey,
              actorAddress: context.actorAddress,
            },
            call.args
          ),
        };
      case 'invoke_extension': {
        if (!context.actorAddress) {
          return { tool: call.tool, ok: false, error: 'Esta herramienta requiere sesión de operador verificada.' };
        }
        const extensionKey = asString(call.args.extensionKey, 64);
        const toolId = asString(call.args.toolId, 64);
        if (!extensionKey || !toolId) {
          return { tool: call.tool, ok: false, error: 'Faltan extensionKey y toolId.' };
        }
        const rows = await listSessionExtensions({
            sessionId: context.sessionId,
            agentKey: context.agentKey ?? 'agent',
            actorAddress: context.actorAddress,
          });
          const extension = rows.find((row) => row.key === extensionKey);
          if (!extension) {
            return { tool: call.tool, ok: false, error: `La capacidad '${extensionKey}' no está asignada a este agente.` };
          }
          if (!extension.extensionEnabled || !extension.assignmentEnabled) {
            return { tool: call.tool, ok: false, error: `La capacidad '${extensionKey}' está deshabilitada.` };
          }
          if (!extension.allowedTools.includes(toolId)) {
            return { tool: call.tool, ok: false, error: `La tool '${toolId}' no está permitida para '${extensionKey}'.` };
          }
          const queued = await enqueueExtensionInvocation({
            sessionId: context.sessionId,
            agentKey: context.agentKey ?? 'agent',
            extensionId: extension.extensionId,
            toolId,
            args: (call.args.args as Record<string, unknown>) ?? {},
            actorAddress: context.actorAddress,
            harnessType: context.harnessType ?? undefined,
          });

          // La capacidad se ejecuta en la cola durable. Esperamos un poco al worker
          // para devolver el resultado real en el mismo turno; si no llega, el
          // agente puede consultarlo con get_activity_result.
          const { row, waitedMs } = await waitForActivity(queued.activityId, CAPABILITY_WAIT_MS);
          const status = row?.status ?? 'queued';

          if (row && status === 'completed') {
            return {
              tool: call.tool,
              ok: true,
              data: {
                ...queued,
                extensionKey,
                toolId,
                status,
                waitedMs,
                summary: row.summary ?? null,
                result: row.result ?? null,
                note: 'Capacidad ejecutada por el worker. Este es el resultado real.',
              },
            };
          }

          if (row && TERMINAL_ACTIVITY_STATUSES.has(status)) {
            return {
              tool: call.tool,
              ok: false,
              error: `La capacidad ${extensionKey}/${toolId} terminó en ${status}${
                row.error ? `: ${row.error}` : ''
              }.`,
            };
          }

          return {
            tool: call.tool,
            ok: true,
            data: {
              ...queued,
              extensionKey,
              toolId,
              status,
              waitedMs,
              note: 'En cola: la ejecuta el worker. Consulta el resultado con get_activity_result usando este activityId.',
            },
          };
      }
      case 'get_company_blueprint': {
        if (!context.organizationId) throw new Error('Falta la organización de la sesión.');
        return {
          tool: call.tool,
          ok: true,
          data: await getWorkspaceBlueprint({ organizationId: context.organizationId }),
        };
      }
      case 'get_harness_contract': {
        if (!context.organizationId) throw new Error('Falta la organización de la sesión.');
        if (!context.actorAddress) throw new Error('Esta herramienta requiere sesión de operador verificada.');

        const requestedHarness = asString(call.args.harnessType, 40);
        if (requestedHarness && !isHarnessKey(requestedHarness)) {
          throw new Error('harnessType inválido (marketing | prospecting | b2b | support).');
        }
        if (context.harnessType && requestedHarness && requestedHarness !== context.harnessType) {
          throw new Error('Solo puedes consultar el contrato de tu propio arnés.');
        }
        const harnessTypes = context.harnessType
          ? [context.harnessType as 'marketing' | 'prospecting' | 'b2b' | 'support']
          : requestedHarness
            ? [requestedHarness as 'marketing' | 'prospecting' | 'b2b' | 'support']
            : (['marketing', 'prospecting', 'b2b', 'support'] as const);

        const rawExtras = Array.isArray(call.args.additionalRequirements) ? call.args.additionalRequirements : [];
        const extras: OrchestratorRequirement[] = [];
        for (const entry of rawExtras.slice(0, 8)) {
          if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
          const record = entry as Record<string, unknown>;
          const kind = record.kind;
          if (kind !== 'knowledge' && kind !== 'capability' && kind !== 'input') continue;
          const key = asString(record.key, 80);
          if (!key) continue;
          extras.push({
            kind,
            key,
            ...(asString(record.label, 200) ? { label: asString(record.label, 200) } : {}),
            ...(asString(record.reason, 300) ? { reason: asString(record.reason, 300) } : {}),
            ...(asString(record.activity, 80) ? { activity: asString(record.activity, 80) } : {}),
            ...(record.required === true ? { required: true } : {}),
          });
        }
        if (extras.length && harnessTypes.length > 1) {
          throw new Error('Para additionalRequirements indica un harnessType concreto.');
        }

        const activity = asString(call.args.activity, 80);
        const harnesses = await assessHarnessContractsForSession({
          sessionId: context.sessionId,
          organizationId: context.organizationId,
          actorAddress: context.actorAddress,
          harnessTypes: [...harnessTypes],
          ...(extras.length ? { additionalRequirements: extras } : {}),
          ...(activity ? { requestedActivity: activity } : {}),
        });
        return {
          tool: call.tool,
          ok: true,
          data: { harnesses, scope: { harnessTypes, activity: activity ?? null, additionalRequirements: extras } },
        };
      }
      case 'list_agents': {
        if (!isSafeId(context.sessionId)) throw new Error('Sesión inválida.');
        return { tool: call.tool, ok: true, data: await listAgents(context.sessionId) };
      }
      default:
        return { tool: call.tool, ok: false, error: 'Herramienta no implementada.' };
    }
  } catch (err) {
    if (err instanceof SwarmyConfigError) {
      return {
        tool: call.tool,
        ok: false,
        error: `Configuración de Swarmy incompleta: faltan ${err.missing.join(', ')}.`,
      };
    }
    const message = err instanceof Error ? err.message : 'Error ejecutando la herramienta.';
    return { tool: call.tool, ok: false, error: message.slice(0, 500) };
  }
}

/** Resumen determinista y fiel de una tool de lectura (no pasa por el modelo). */
export function summarizeToolOutcome(outcome: AgentToolOutcome): string {
  if (!outcome.ok) return `No pude completar la consulta (${outcome.tool}): ${outcome.error}`;

  const data = outcome.data as any;

  const statusBreakdown = (rows: any[]) => {
    const byStatus: Record<string, number> = {};
    for (const row of rows) byStatus[row.status] = (byStatus[row.status] ?? 0) + 1;
    return Object.entries(byStatus)
      .map(([status, n]) => `${n} ${status}`)
      .join(', ');
  };

  switch (outcome.tool) {
    case 'run_overview': {
      const acts = Array.isArray(data.activities) ? data.activities : [];
      const types = Object.entries(data.eventsByType ?? {})
        .sort((a: any, b: any) => b[1] - a[1])
        .slice(0, 5)
        .map(([type, n]) => `${type}×${n}`)
        .join(', ');
      return [
        `Run ${data.runId}: ${data.eventCount} evento(s) (${data.firstAt ?? '—'} → ${data.lastAt ?? '—'}).`,
        types ? `Tipos de evento: ${types}.` : '',
        `Actividades: ${acts.length}${acts.length ? ` (${statusBreakdown(acts)})` : ''}.`,
        `Errores recientes: ${Array.isArray(data.recentErrors) ? data.recentErrors.length : 0}.`,
      ]
        .filter(Boolean)
        .join('\n');
    }
    case 'get_intentions': {
      const entries = Object.entries(data.harness ?? {});
      return [
        `Intención general: ${data.strategic ?? 'sin definir'}`,
        entries.length
          ? `Particulares:\n${entries.map(([harness, body]) => `- ${harness}: ${body}`).join('\n')}`
          : 'Sin intenciones particulares.',
      ].join('\n');
    }
    case 'get_my_intention':
      return [
        `Intención general: ${data.strategic ?? 'sin definir'}`,
        `Tu intención particular: ${data.particular ?? 'sin definir'}`,
      ].join('\n');
    case 'get_activity_result': {
      const preview = JSON.stringify(data.result ?? null);
      const short = preview.length > 1500 ? `${preview.slice(0, 1500)}…` : preview;
      return [
        `Actividad ${data.activityId} (${data.harnessType}/${data.activity}) · ${data.status}.`,
        `Resumen: ${data.summary ? JSON.stringify(data.summary) : '—'}`,
        `Resultado: ${short}`,
      ].join('\n');
    }
    case 'get_company_blueprint': {
      const sections = Array.isArray(data.blueprint?.sections) ? data.blueprint.sections : [];
      const lines = sections.map((section: any) => {
        const label = getSectionDef(section.key).label;
        const values = Array.isArray(section.values) && section.values.length ? section.values.join(' · ') : '—';
        const sources = Array.isArray(section.sources) && section.sources.length
          ? ` [fuentes: ${section.sources
              .slice(0, 3)
              .map((source: any) => source.url || source.activityId || source.tool || source.label)
              .join(', ')}]`
          : '';
        return `- ${label} [${STATUS_LABELS[section.status as keyof typeof STATUS_LABELS] ?? section.status}]: ${values}${sources}`;
      });
      const gaps = data.gaps ?? {};
      const gapLabels = (keys: string[]) =>
        (keys ?? []).map((key) => (BLUEPRINT_SECTIONS.find((entry) => entry.key === key)?.short ?? key)).join(', ');
      return [
        `Company Blueprint v${data.blueprint?.version ?? 0} (${data.organizationName ?? 'workspace'}).`,
        ...lines,
        `Faltan (desconocidas): ${gapLabels(gaps.missing) || '—'}.`,
        `Pendientes de revisión: ${gapLabels(gaps.pendingReview) || '—'}.`,
      ].join('\n');
    }
    case 'get_harness_contract': {
      const harnesses = Array.isArray(data.harnesses) ? data.harnesses : [];
      if (!harnesses.length) return 'No hay contratos de arnés para evaluar.';
      const labels = (entries: any[], limit = 5) =>
        entries
          .slice(0, limit)
          .map((entry: any) => entry.label ?? entry.key)
          .join(', ');
      return harnesses
        .map((harness: any) => {
          const startable = (harness.startable ?? []).map(
            (activity: any) =>
              `${activity.activity} (${activity.status}${activity.countsAsReal ? '' : ', sin datos reales'})`
          );
          const human = (harness.needsHuman ?? []).map((entry: any) => entry.humanAction ?? entry.label);
          const future = (harness.expansion ?? []).map((entry: any) => entry.label);
          return [
            `${harness.label} [${harness.status}] — ${harness.summary?.headline ?? ''}`,
            startable.length ? `  Puede empezar: ${startable.join('; ')}.` : '  No hay actividad startable.',
            (harness.researchable ?? []).length
              ? `  Investigable: ${labels(harness.researchable)}.`
              : '',
            human.length ? `  Necesita humano: ${human.slice(0, 5).join('; ')}.` : '',
            (harness.missing ?? []).length ? `  Falta: ${labels(harness.missing)}.` : '',
            (harness.hypothesis ?? []).length ? `  Hipótesis (no confirmado): ${labels(harness.hypothesis)}.` : '',
            future.length ? `  Capacidades futuras: ${future.slice(0, 6).join(', ')}.` : '',
          ]
            .filter(Boolean)
            .join('\n');
        })
        .join('\n\n');
    }
    case 'list_extensions': {
      const rows = Array.isArray(data.extensions) ? data.extensions : [];
      if (!rows.length) return 'No tienes capacidades asignadas en esta sesión.';
      return [
        `Capacidades asignadas: ${rows.length}.`,
        ...rows.map(
          (row: any) =>
            `- ${row.key} (${row.type})${row.enabled ? '' : ' · deshabilitada'} · tools: ${
              Array.isArray(row.allowedTools) && row.allowedTools.length ? row.allowedTools.join(', ') : 'ninguna'
            }`,
        ),
      ].join('\n');
    }
    case 'list_extension_tools': {
      const rows = Array.isArray(data.extensions) ? data.extensions : [];
      if (!rows.length) return data.note ?? 'No tienes capacidades asignadas en esta sesión.';
      const lines = rows.map((row: any) => {
        const tools = Array.isArray(row.tools)
          ? row.tools
              .map((tool: any) => {
                const required = Array.isArray(tool.inputSchema?.required) ? tool.inputSchema.required : [];
                const props = Object.keys(tool.inputSchema?.properties ?? {});
                const args = props.length
                  ? props.map((name) => `${name}${required.includes(name) ? '*' : ''}`).join(', ')
                  : 'sin argumentos';
                return `${tool.name}(${args})`;
              })
              .join(', ')
          : 'ninguna';
        return `- ${row.key} (${row.transport ?? row.type}): ${tools}${row.error ? ` · error: ${row.error}` : ''}`;
      });
      return [`Tools de capacidades (* obligatorio):`, ...lines].join('\n');
    }
    case 'invoke_extension': {
      const state = data.status ?? 'queued';
      const summary = data.summary ? JSON.stringify(data.summary) : '—';
      const preview = JSON.stringify(data.result ?? null);
      const short = preview.length > 1500 ? `${preview.slice(0, 1500)}…` : preview;
      return [
        `Capacidad ${data.extensionKey}/${data.toolId} · ${state}${
          typeof data.waitedMs === 'number' ? ` (espera ${data.waitedMs} ms)` : ''
        }.`,
        `activityId: ${data.activityId} · runId: ${data.runId}.`,
        `Resumen: ${summary}`,
        state === 'completed' ? `Resultado: ${short}` : data.note ?? '',
      ]
        .filter(Boolean)
        .join('\n');
    }
    case 'list_activities': {
      const rows = Array.isArray(data.activities) ? data.activities : [];
      const recent = rows
        .slice(0, 5)
        .map(
          (row: any) =>
            `- ${row.harnessType}/${row.activity} · ${row.status}${row.error ? ` (${row.error})` : ''} · run ${row.runId}`,
        )
        .join('\n');
      return [
        `Actividades encontradas: ${data.count}${rows.length ? ` (${statusBreakdown(rows)})` : ''}.`,
        recent ? `Más recientes:\n${recent}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');
    }
    case 'harness_health': {
      const harnesses = Array.isArray(data.harnesses) ? data.harnesses : [];
      if (!harnesses.length) return 'No hay conexiones de arneses registradas.';
      const lines = harnesses.map(
        (h: any) =>
          `- ${h.harness} (${h.agentKey}): ${
            h.connected === true ? 'conectado' : h.connected === false ? 'desconectado' : 'conexión desconocida'
          }${h.executing ? ' · ejecutando' : ''}${h.stale ? ' · stale' : ''}`,
      );
      return [`Arneses (${harnesses.length}):`, ...lines].join('\n');
    }
    case 'list_agents': {
      const agents = Array.isArray(data.agents) ? data.agents : [];
      const lines = agents.slice(0, 10).map((a: any) => `- ${a.name} (${a.agentKey}) · ${a.status}`);
      return [`Agentes en la sesión: ${data.count}.`, ...lines].join('\n');
    }
    default:
      return JSON.stringify(data).slice(0, 1200);
  }
}

/**
 * Ejecuta una tool de ESCRITURA ya confirmada por el operador (`confirmTool`).
 * El servidor revalida arnés/actividad/args: la confirmación de UI no exime de validar.
 */
export async function executeConfirmedAgentTool(
  call: ToolCall,
  context: {
    sessionId: string;
    harnessType?: string | null;
    agentKey?: string;
    organizationId?: string | null;
  }
): Promise<AgentToolOutcome> {
  const def = getAgentTool(call.tool);
  if (!def) {
    return { tool: String(call.tool), ok: false, error: `Herramienta desconocida: ${String(call.tool)}.` };
  }
  if (def.kind !== 'write') {
    return { tool: call.tool, ok: false, error: `La herramienta ${call.tool} es de lectura y no requiere confirmación.` };
  }

  try {
    switch (call.tool) {
      case 'save_company_blueprint': {
        if (context.harnessType) throw new Error('Solo el orquestador puede actualizar el Company Blueprint.');
        if (!context.organizationId) throw new Error('Falta la organización de la sesión.');
        const sectionsInput = call.args.sections;
        let rawSections: unknown[] = Array.isArray(sectionsInput) ? sectionsInput : [];
        if (!rawSections.length && typeof sectionsInput === 'string') {
          try {
            const parsed = JSON.parse(sectionsInput);
            if (Array.isArray(parsed)) rawSections = parsed;
          } catch {
            // se rechaza abajo con el mensaje explícito
          }
        }
        if (!rawSections.length) throw new Error('Falta sections con al menos una sección.');
        if (rawSections.length > 8) throw new Error('Máximo 8 secciones por guardado.');

        const now = new Date().toISOString();
        const sections = rawSections.map((raw, index) => {
          const normalized = normalizeAgentSectionInput(raw, now);
          if (!normalized.ok) throw new Error(`sections[${index}]: ${normalized.error}`);
          return normalized.section;
        });

        const result = await saveAgentBlueprintSections({
          organizationId: context.organizationId,
          agentKey: context.agentKey ?? 'orchestrator',
          sections,
        });
        return {
          tool: call.tool,
          ok: true,
          data: {
            ...result,
            summaryText: typeof call.args.summary === 'string' ? call.args.summary.slice(0, 600) : null,
            note: 'Guardado como pendiente de revisión (researched/hypothesis). No se marcó nada como confirmado.',
          },
        };
      }
      case 'set_strategy': {
        if (context.harnessType) throw new Error('Solo el orquestador define la intención general.');
        const strategicRaw = asString(call.args.strategic, MAX_INTENTION_CHARS);
        // Acepta array canónico y mapa {harnessType: body}; valida sin descartar en silencio.
        const harnessIntentions = normalizeHarnessIntentions(call.args.harnessIntentions);
        if (!strategicRaw && harnessIntentions.length === 0) {
          throw new Error('Falta strategic o harnessIntentions.');
        }
        const result = await setSessionStrategy({
          sessionId: context.sessionId,
          ...(strategicRaw ? { strategic: strategicRaw } : {}),
          ...(harnessIntentions.length ? { harnessIntentions } : {}),
          source: 'orchestrator',
          updatedBy: context.agentKey,
        });
        return { tool: call.tool, ok: true, data: result };
      }
      case 'set_harness_intention': {
        if (context.harnessType) throw new Error('Solo el orquestador cambia la intención de otro arnés.');
        const harnessType = asString(call.args.harnessType, 40);
        const body = asString(call.args.body, MAX_INTENTION_CHARS);
        if (!isHarnessType(harnessType)) throw new Error('harnessType inválido.');
        if (!body) throw new Error('La intención no puede estar vacía.');
        const result = await setSessionHarnessIntention({
          sessionId: context.sessionId,
          harnessType,
          body,
          source: 'orchestrator',
          updatedBy: context.agentKey,
        });
        return { tool: call.tool, ok: true, data: result };
      }
      case 'set_my_intention': {
        if (!context.harnessType) throw new Error('Solo un agente de arnés tiene intención propia.');
        const body = asString(call.args.body, MAX_INTENTION_CHARS);
        if (!body) throw new Error('La intención no puede estar vacía.');
        const result = await setSessionHarnessIntention({
          sessionId: context.sessionId,
          harnessType: context.harnessType,
          body,
          source: 'harness',
          updatedBy: context.agentKey,
        });
        return { tool: call.tool, ok: true, data: result };
      }
      case 'assign_activity': {
        const requestedHarness = asString(call.args.harnessType, 40);
        if (context.harnessType) {
          if (requestedHarness && requestedHarness !== context.harnessType) {
            throw new Error('Solo puedes asignar actividades de tu propio arnés.');
          }
        } else if (!requestedHarness) {
          throw new Error('Falta harnessType para asignar la actividad.');
        }
        const harnessType = context.harnessType ?? requestedHarness;
        const activity = asString(call.args.activity, 80);
        const title = asString(call.args.title, 120);
        const normalized = normalizeActivityInput(harnessType, activity, call.args.input ?? {});
        const assigned = await assignHarnessActivity({
          organizationId: context.organizationId ?? undefined,
          sessionId: context.sessionId,
          harnessType: normalized.harnessType,
          activity: activity as string,
          title: title || undefined,
          input: normalized.input,
          createdBy: 'dashboard:orchestrator',
        });

        return {
          tool: call.tool,
          ok: true,
          data: {
            ...assigned,
            harnessType: normalized.harnessType,
            activity,
            title: title ?? null,
            note: 'En cola: la ejecuta el worker. Todavía no se ha ejecutado.',
          },
        };
      }
      case 'request_control': {
        const runId = asString(call.args.runId);
        const agentKey = asString(call.args.agentKey);
        const command = call.args.command;
        if (!isSafeId(runId) || !isSafeId(agentKey)) throw new Error('runId/agentKey inválidos.');
        if (command !== 'pause' && command !== 'kill') throw new Error('command debe ser pause o kill.');

        const result = await sendRunCommand({ runId, agentKey, command });
        return {
          tool: call.tool,
          ok: true,
          data: {
            ...result,
            runId,
            agentKey,
            command,
            note: 'Solicitud registrada; NO confirmada hasta que llegue agent.paused/agent.stopped.',
          },
        };
      }
      default:
        return { tool: call.tool, ok: false, error: 'Herramienta de escritura no implementada.' };
    }
  } catch (err) {
    if (err instanceof SwarmyConfigError) {
      return {
        tool: call.tool,
        ok: false,
        error: `Configuración de Swarmy incompleta: faltan ${err.missing.join(', ')}.`,
      };
    }
    if (err instanceof HarnessInputError) {
      return { tool: call.tool, ok: false, error: `Input inválido: ${err.message}` };
    }
    const message = err instanceof Error ? err.message : 'Error ejecutando la acción.';
    return { tool: call.tool, ok: false, error: message.slice(0, 500) };
  }
}

/** Mensaje determinista tras confirmar una acción (se persiste en el hilo). */
export function summarizeConfirmedToolOutcome(outcome: AgentToolOutcome): string {
  if (!outcome.ok) return `No se ejecutó ${outcome.tool}: ${outcome.error}`;

  const data = outcome.data as any;
  switch (outcome.tool) {
    case 'save_company_blueprint': {
      const applied = Array.isArray(data.applied) ? data.applied : [];
      const skipped = Array.isArray(data.skipped) ? data.skipped : [];
      const labels = (keys: string[]) =>
        keys.map((key) => BLUEPRINT_SECTIONS.find((entry) => entry.key === key)?.short ?? key).join(', ');
      return [
        `Company Blueprint actualizado a v${data.blueprint?.version ?? '?'}.`,
        applied.length
          ? `Guardado como pendiente de revisión: ${labels(applied)}.`
          : 'No se guardó ninguna sección.',
        skipped.length
          ? `Omitidas: ${skipped
              .slice(0, 6)
              .map((entry: any) => `${entry.key} (${entry.reason})`)
              .join(', ')}.`
          : '',
        'Nada se marcó como confirmado; el usuario debe revisarlo.',
      ]
        .filter(Boolean)
        .join(' ');
    }
    case 'set_strategy': {
      const entries = Object.entries(data.harness ?? {});
      return [
        `Intención general actualizada: ${data.strategic ?? '—'}`,
        entries.length ? `Particulares (${entries.length}): ${entries.map(([h]) => h).join(', ')}.` : '',
      ]
        .filter(Boolean)
        .join(' ');
    }
    case 'set_harness_intention':
      return `Intención de \`${data.harnessType}\` actualizada: ${data.body}`;
    case 'set_my_intention':
      return `Mi intención actualizada: ${data.body}`;
    case 'assign_activity':
      return [
        `Actividad encolada: \`${data.activity}\` en el arnés \`${data.harnessType}\`.`,
        `activityId \`${data.activityId}\` · runId \`${data.runId}\`.`,
        'Queda en cola hasta que el worker la reclame (no se ha ejecutado todavía).',
      ].join(' ');
    case 'request_control':
      return [
        `Solicitud de ${data.command === 'kill' ? 'STOP (kill)' : 'PAUSE'} registrada para \`${data.agentKey}\` en el run \`${data.runId}\`.`,
        'Es una solicitud: no cuenta como confirmada hasta que llegue `agent.paused` / `agent.stopped`.',
      ].join(' ');
    default:
      return `Ejecutado ${outcome.tool}.`;
  }
}
