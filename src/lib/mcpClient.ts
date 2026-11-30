/**
 * Cliente MCP minimo (Streamable HTTP, respuesta JSON o SSE) para S01.
 * Sin dependencias, sin credenciales y sin cookies. Nunca lanza: devuelve
 * { ok: true | false } con un error clasificado y un mensaje saneado.
 * Compatible con Node type stripping (sin enums ni parameter properties).
 */

export type JsonSchema = {
  type?: string | string[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  enum?: unknown[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  items?: JsonSchema;
};

export type McpTool = {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: JsonSchema;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
};

export type McpErrorKind =
  | 'rate_limited'
  | 'validation'
  | 'auth'
  | 'timeout'
  | 'network'
  | 'protocol'
  | 'tool_error';

export type McpResult<T> =
  | { ok: true; data: T; latencyMs: number; httpStatus: number }
  | { ok: false; kind: McpErrorKind; message: string; latencyMs: number; httpStatus?: number };

const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_MESSAGE_CHARS = 300;

let nextId = 1;

/** Quita enlaces mailto, tokens y recorta. Nunca devolver cuerpos de error completos. */
export function sanitizeMessage(raw: unknown): string {
  let text = String(raw ?? '');
  text = text.replace(/Report this issue:[\s\S]*$/i, '');
  text = text.replace(/mailto:\S+/gi, '[redactado]');
  text = text.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redactado]');
  text = text.replace(/\s+/g, ' ').trim();
  return text.length > MAX_MESSAGE_CHARS ? `${text.slice(0, MAX_MESSAGE_CHARS)}...` : text;
}

export function classifyToolError(text: string): McpErrorKind {
  if (/rate.?limit/i.test(text)) return 'rate_limited';
  if (/input validation|invalid (arguments|url|input)/i.test(text)) return 'validation';
  if (/unauthori[sz]ed|oauth|authentication required|forbidden/i.test(text)) return 'auth';
  return 'tool_error';
}

/** Extrae los objetos JSON de las lineas `data:` de una respuesta SSE. */
export function parseSse(raw: string): unknown[] {
  const out: unknown[] = [];
  for (const block of raw.split(/\r?\n\r?\n/)) {
    const data = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n');
    if (!data) continue;
    try {
      out.push(JSON.parse(data));
    } catch {
      // Linea no JSON: se ignora.
    }
  }
  return out;
}

async function rpc(
  endpoint: string,
  method: string,
  params: Record<string, unknown>,
  timeoutMs: number
): Promise<McpResult<Record<string, any>>> {
  const id = nextId++;
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
      signal: controller.signal,
    });
    const raw = await res.text();
    const latencyMs = Date.now() - started;

    if (res.status === 401 || res.status === 403) {
      return { ok: false, kind: 'auth', message: `HTTP ${res.status}: ${sanitizeMessage(raw) || 'autenticacion requerida'}`, latencyMs, httpStatus: res.status };
    }
    if (res.status === 429) {
      return { ok: false, kind: 'rate_limited', message: 'HTTP 429: limite de tasa', latencyMs, httpStatus: 429 };
    }
    if (!res.ok) {
      return { ok: false, kind: 'protocol', message: `HTTP ${res.status}: ${sanitizeMessage(raw)}`, latencyMs, httpStatus: res.status };
    }

    const type = res.headers.get('content-type') ?? '';
    let messages: unknown[];
    if (type.includes('text/event-stream')) {
      messages = parseSse(raw);
    } else {
      try {
        messages = [JSON.parse(raw)];
      } catch {
        return { ok: false, kind: 'protocol', message: 'Respuesta no es JSON valido.', latencyMs, httpStatus: res.status };
      }
    }

    const reply = messages.find((m: any) => m && typeof m === 'object' && (m as any).id === id) as any;
    if (!reply) {
      return { ok: false, kind: 'protocol', message: 'El servidor no devolvio respuesta para esta peticion.', latencyMs, httpStatus: res.status };
    }
    if (reply.error) {
      return { ok: false, kind: 'protocol', message: `JSON-RPC ${reply.error.code ?? '?'}: ${sanitizeMessage(reply.error.message)}`, latencyMs, httpStatus: res.status };
    }
    return { ok: true, data: reply.result ?? {}, latencyMs, httpStatus: res.status };
  } catch (err) {
    const latencyMs = Date.now() - started;
    if ((err as any)?.name === 'AbortError') {
      return { ok: false, kind: 'timeout', message: `Tiempo agotado (${timeoutMs} ms).`, latencyMs };
    }
    return { ok: false, kind: 'network', message: sanitizeMessage((err as any)?.message ?? 'Error de red.'), latencyMs };
  } finally {
    clearTimeout(timer);
  }
}

export async function listTools(endpoint: string, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<McpResult<McpTool[]>> {
  const res = await rpc(endpoint, 'tools/list', {}, timeoutMs);
  if (!res.ok) return res;
  const tools = Array.isArray(res.data.tools) ? (res.data.tools as McpTool[]) : [];
  return { ok: true, data: tools, latencyMs: res.latencyMs, httpStatus: res.httpStatus };
}

/** Validacion minima contra el inputSchema. Devuelve un mensaje o null si es valido. */
export function validateArgs(schema: JsonSchema | undefined, args: Record<string, unknown>): string | null {
  if (!schema) return null;
  const props = schema.properties ?? {};
  for (const key of schema.required ?? []) {
    const v = args[key];
    if (v === undefined || v === null || (typeof v === 'string' && !v.trim())) {
      return `Falta el argumento obligatorio "${key}".`;
    }
  }
  for (const [key, value] of Object.entries(args)) {
    const def = props[key];
    if (!def) return `Argumento no permitido: "${key}".`;
    const t = Array.isArray(def.type) ? def.type : def.type ? [def.type] : [];
    if (t.length) {
      const ok = t.some((one) => {
        if (one === 'integer') return Number.isInteger(value);
        if (one === 'number') return typeof value === 'number' && Number.isFinite(value);
        if (one === 'array') return Array.isArray(value);
        if (one === 'object') return !!value && typeof value === 'object' && !Array.isArray(value);
        return typeof value === one;
      });
      if (!ok) return `El argumento "${key}" debe ser ${t.join(' | ')}.`;
    }
    if (def.enum && !def.enum.includes(value)) return `"${key}" debe ser uno de: ${def.enum.join(', ')}.`;
    if (typeof value === 'number') {
      if (def.minimum !== undefined && value < def.minimum) return `"${key}" debe ser >= ${def.minimum}.`;
      if (def.maximum !== undefined && value > def.maximum) return `"${key}" debe ser <= ${def.maximum}.`;
    }
    if (typeof value === 'string') {
      if (def.minLength !== undefined && value.length < def.minLength) return `"${key}" es demasiado corto.`;
      if (def.maxLength !== undefined && value.length > def.maxLength) return `"${key}" es demasiado largo.`;
    }
  }
  return null;
}

export type ToolCallData = { structured: unknown; text: string; requestId?: string };

/** Invoca una herramienta ya descubierta. Valida argumentos antes de salir a la red. */
export async function callTool(
  endpoint: string,
  tools: McpTool[],
  name: string,
  args: Record<string, unknown>,
  options: { timeoutMs?: number; skipValidation?: boolean } = {}
): Promise<McpResult<ToolCallData>> {
  const tool = tools.find((t) => t.name === name);
  if (!tool) {
    return { ok: false, kind: 'validation', message: `Herramienta desconocida: ${name}.`, latencyMs: 0 };
  }
  if (!options.skipValidation) {
    const problem = validateArgs(tool.inputSchema, args);
    if (problem) return { ok: false, kind: 'validation', message: problem, latencyMs: 0 };
  }

  const res = await rpc(endpoint, 'tools/call', { name, arguments: args }, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  if (!res.ok) return res;

  const result = res.data;
  const first = Array.isArray(result.content) ? result.content.find((c: any) => c?.type === 'text') : undefined;
  const text = typeof first?.text === 'string' ? first.text : '';

  if (result.isError) {
    return { ok: false, kind: classifyToolError(text), message: sanitizeMessage(text), latencyMs: res.latencyMs, httpStatus: res.httpStatus };
  }

  let structured: unknown = result.structuredContent;
  if (structured === undefined && text) {
    try {
      structured = JSON.parse(text);
    } catch {
      structured = undefined;
    }
  }
  const requestId = (structured as any)?.metadata?.search_uuid;
  return {
    ok: true,
    data: { structured, text, requestId: typeof requestId === 'string' ? requestId : undefined },
    latencyMs: res.latencyMs,
    httpStatus: res.httpStatus,
  };
}

/** Resumen corto y seguro para el chat y para Runs (sin paginas completas). */
export function compactSearchResults(structured: unknown, max = 5) {
  const web = (structured as any)?.results?.web;
  if (!Array.isArray(web)) return [];
  return web.slice(0, max).map((r: any) => ({
    title: String(r?.title ?? '').slice(0, 200),
    url: String(r?.url ?? '').slice(0, 500),
    description: String(r?.description ?? '').slice(0, 300),
  }));
}
