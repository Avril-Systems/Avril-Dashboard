/**
 * Cliente MCP `stdio` para el worker (server-side).
 *
 * El comando no lo elige la organización: el adaptador recibe un servidor del
 * registro (`convex/lib/extensionServers.ts`) y aquí solo se ejecuta su script
 * con un entorno mínimo (sin heredar `process.env`).
 *
 * Protocolo: JSON-RPC 2.0, un mensaje JSON por línea (el mismo framing que usa
 * el servidor de `mcp/venice`). Sin shell, con timeout y tope de bytes.
 */

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import readline from 'node:readline';

export type StdioServerSpec = {
  script: string;
  callTimeoutMs?: number;
  maxResponseBytes?: number;
};

export type StdioToolResult = {
  text: string;
  structured: unknown;
  isError: boolean;
  latencyMs: number;
};

export type McpStdioErrorCode =
  | 'spawn_failed'
  | 'timeout'
  | 'protocol'
  | 'server_error'
  | 'tool_error'
  | 'too_large'
  | 'server_exit';

export class McpStdioError extends Error {
  code: McpStdioErrorCode;
  details?: Record<string, unknown>;

  constructor(code: McpStdioErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'McpStdioError';
    this.code = code;
    this.details = details;
  }
}

const REPO_ROOT = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_RESPONSE_BYTES = 2_000_000;
const MAX_STDERR_CHARS = 2_000;
const PROTOCOL_VERSION = '2025-03-26';

type Pending = {
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
  timer: NodeJS.Timeout;
};

function resolveServerScript(script: string): string {
  if (typeof script !== 'string' || !script.trim()) {
    throw new McpStdioError('spawn_failed', 'Servidor stdio sin script.');
  }
  const absolute = path.resolve(REPO_ROOT, script);
  if (!absolute.startsWith(`${REPO_ROOT}${path.sep}`) || !existsSync(absolute)) {
    throw new McpStdioError('spawn_failed', 'El script del servidor stdio no existe o está fuera del repositorio.');
  }
  return absolute;
}

/** Entorno mínimo: solo lo fijo del registro y la credencial resuelta. */
function buildChildEnv(env: Record<string, string> | undefined): NodeJS.ProcessEnv {
  const allowed: Record<string, string> = {};
  for (const [key, value] of Object.entries(env ?? {})) {
    if (!/^[A-Z][A-Z0-9_]{1,80}$/.test(key)) continue;
    if (typeof value !== 'string') continue;
    allowed[key] = value;
  }
  // El proceso hijo no hereda `process.env`: solo recibe lo allowlisted.
  return allowed as NodeJS.ProcessEnv;
}

class StdioMcpSession {
  private child: ChildProcessWithoutNullStreams;
  private pending = new Map<number, Pending>();
  private nextId = 1;
  private stderr = '';
  private closed = false;
  private bytes = 0;
  private readonly maxBytes: number;

  constructor(script: string, env: Record<string, string> | undefined, maxBytes: number) {
    this.maxBytes = maxBytes;
    this.child = spawn(process.execPath, [script], {
      cwd: REPO_ROOT,
      env: buildChildEnv(env),
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const rl = readline.createInterface({ input: this.child.stdout, crlfDelay: Infinity });
    rl.on('line', (line) => this.onLine(line));

    // Si el hijo cierra stdin (crash/exit), las escrituras pueden emitir EPIPE.
    this.child.stdin.on('error', () => {});

    this.child.stderr.on('data', (chunk: Buffer) => {
      if (this.stderr.length >= MAX_STDERR_CHARS) return;
      this.stderr += chunk.toString('utf8').slice(0, MAX_STDERR_CHARS - this.stderr.length);
    });

    this.child.on('error', (error) => {
      this.failAll(new McpStdioError('spawn_failed', `No se pudo iniciar el servidor stdio: ${error.message}`));
    });
    this.child.on('exit', (code) => {
      if (this.closed) return;
      this.failAll(
        new McpStdioError('server_exit', `El servidor stdio terminó (código ${code ?? 'n/a'}).`, {
          stderr: this.stderr.slice(0, 500),
        }),
      );
    });
  }

  private onLine(line: string): void {
    if (!line.trim()) return;
    this.bytes += Buffer.byteLength(line);
    if (this.bytes > this.maxBytes) {
      this.failAll(new McpStdioError('too_large', 'La respuesta del servidor stdio excede el límite permitido.'));
      return;
    }
    let message: any;
    try {
      message = JSON.parse(line);
    } catch {
      this.failAll(new McpStdioError('protocol', 'El servidor stdio devolvió una línea que no es JSON.'));
      return;
    }
    if (message && typeof message === 'object' && typeof message.method === 'string' && message.id !== undefined) {
      // El servidor no debe pedirnos trabajo durante una herramienta. Se responde
      // con "method not found" en lugar de ignorarlo (evita cuelgues).
      this.write({
        jsonrpc: '2.0',
        id: message.id,
        error: { code: -32601, message: `Método no soportado: ${message.method}` },
      });
      return;
    }
    if (message && typeof message.id === 'number' && this.pending.has(message.id)) {
      const entry = this.pending.get(message.id)!;
      this.pending.delete(message.id);
      clearTimeout(entry.timer);
      if (message.error) {
        entry.reject(
          new McpStdioError('server_error', String(message.error.message ?? 'Error JSON-RPC.'), {
            rpcCode: message.error.code,
          }),
        );
      } else {
        entry.resolve(message.result);
      }
    }
  }

  private write(payload: unknown): void {
    if (this.closed || this.child.stdin.destroyed) return;
    this.child.stdin.write(`${JSON.stringify(payload)}\n`);
  }

  request(method: string, params: unknown, timeoutMs: number): Promise<any> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.failAll(new McpStdioError('timeout', `Tiempo de espera agotado en ${method}.`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.write({ jsonrpc: '2.0', id, method, params });
    });
  }

  notify(method: string, params: unknown): void {
    this.write({ jsonrpc: '2.0', method, params });
  }

  private failAll(error: unknown): void {
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(error);
      this.pending.delete(id);
    }
    this.close();
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      this.child.stdin.end();
    } catch {
      // best effort
    }
    try {
      this.child.kill('SIGTERM');
    } catch {
      // best effort
    }
  }
}

function extractToolResult(result: any): { text: string; structured: unknown; isError: boolean } {
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content
    .filter((block: any) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block: any) => block.text as string)
    .join('\n');
  const structured = result?.structuredContent;
  return { text, structured: structured ?? undefined, isError: result?.isError === true };
}

/**
 * Ejecuta `tools/call` en un servidor stdio autorizado. Abre y cierra el
 * proceso en cada invocación: sin estado compartido entre organizaciones.
 */
export async function callStdioMcpTool(input: {
  server: StdioServerSpec;
  env?: Record<string, string>;
  toolId: string;
  args: Record<string, unknown>;
  timeoutMs?: number;
}): Promise<StdioToolResult> {
  const script = resolveServerScript(input.server.script);
  const timeoutMs = Math.max(1_000, Math.min(input.timeoutMs ?? input.server.callTimeoutMs ?? DEFAULT_TIMEOUT_MS, 15 * 60_000));
  const maxBytes = Math.max(10_000, input.server.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES);
  const session = new StdioMcpSession(script, input.env, maxBytes);
  const started = Date.now();

  try {
    await session.request(
      'initialize',
      {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'avril-swarmy', version: '1.0.0' },
      },
      Math.min(timeoutMs, 20_000),
    );
    session.notify('notifications/initialized', {});

    const listed = await session.request('tools/list', {}, Math.min(timeoutMs, 20_000));
    const tools = Array.isArray(listed?.tools) ? listed.tools : [];
    if (!tools.some((tool: any) => tool?.name === input.toolId)) {
      throw new McpStdioError('tool_error', `La herramienta '${input.toolId}' no existe en el servidor.`);
    }

    const called = await session.request(
      'tools/call',
      { name: input.toolId, arguments: input.args ?? {} },
      timeoutMs,
    );
    const extracted = extractToolResult(called);
    if (extracted.isError) {
      throw new McpStdioError('tool_error', extracted.text.slice(0, 300) || 'La herramienta devolvió error.', {
        text: extracted.text.slice(0, 2_000),
      });
    }
    return { ...extracted, latencyMs: Date.now() - started };
  } finally {
    session.close();
  }
}
