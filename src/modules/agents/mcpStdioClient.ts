import { spawn } from 'node:child_process';
import * as readline from 'node:readline';

export interface McpToolInfo {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

export interface McpStdioCallOptions {
  command: string;
  args: string[];
  env?: Record<string, string | undefined>;
  preferredToolNames: string[];
  toolArguments: Record<string, unknown>;
  timeoutMs?: number;
}

export interface McpStdioCallResult {
  ok: boolean;
  discoveredTools: string[];
  invokedTool?: string;
  contentText?: string;
  rawResult?: unknown;
  error?: string;
  durationMs: number;
}

interface JsonRpcResponseMessage {
  id?: number;
  result?: unknown;
  error?: { message?: string };
}

interface McpToolsListResult {
  tools?: McpToolInfo[];
}

interface McpToolCallContentItem {
  type?: string;
  text?: string;
}

interface McpToolCallResult {
  content?: McpToolCallContentItem[];
  isError?: boolean;
}

export async function runMcpStdioToolCall(
  options: McpStdioCallOptions
): Promise<McpStdioCallResult> {
  const startedAt = Date.now();
  const timeoutMs = options.timeoutMs ?? 12000;

  return new Promise((resolve) => {
    let settled = false;
    let nextId = 1;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const pending = new Map<
      number,
      { resolve: (val: unknown) => void; reject: (err: Error) => void }
    >();

    const child = spawn(options.command, options.args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...options.env },
      shell: process.platform === 'win32',
    });

    let stderrBuffer = '';
    child.stderr?.on('data', (chunk: Buffer | string) => {
      stderrBuffer += String(chunk);
      if (stderrBuffer.length > 2000) {
        stderrBuffer = stderrBuffer.slice(-2000);
      }
    });

    const cleanup = () => {
      try {
        if (!child.killed) {
          child.kill();
        }
      } catch {
        // Ignorar errores al cerrar subproceso
      }
    };

    const finish = (result: Omit<McpStdioCallResult, 'durationMs'>) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      cleanup();
      resolve({
        ...result,
        durationMs: Date.now() - startedAt,
      });
    };

    timer = setTimeout(() => {
      finish({
        ok: false,
        discoveredTools: [],
        error: `Timeout MCP (${timeoutMs} ms) ejecutando ${options.command}. ${stderrBuffer.trim()}`.trim(),
      });
    }, timeoutMs);

    if (child.stdout) {
      const rl = readline.createInterface({ input: child.stdout });
      rl.on('line', (line: string) => {
        const trimmed = line.trim();
        if (!trimmed.startsWith('{')) return;
        try {
          const msg = JSON.parse(trimmed) as JsonRpcResponseMessage;
          if (typeof msg.id === 'number' && pending.has(msg.id)) {
            const handler = pending.get(msg.id);
            pending.delete(msg.id);
            if (!handler) return;
            if (msg.error) {
              handler.reject(
                new Error(msg.error.message || JSON.stringify(msg.error))
              );
            } else {
              handler.resolve(msg.result);
            }
          }
        } catch {
          // Ignorar líneas no JSON en stdout
        }
      });
    }

    child.on('error', (err: Error) => {
      finish({
        ok: false,
        discoveredTools: [],
        error: `No se pudo iniciar el servidor MCP (${options.command}): ${err.message}`,
      });
    });

    child.on('exit', (code: number | null) => {
      if (!settled) {
        finish({
          ok: false,
          discoveredTools: [],
          error: `Servidor MCP terminó inesperadamente (code=${String(code)}). ${stderrBuffer.trim()}`.trim(),
        });
      }
    });

    const sendRequest = <T = unknown>(
      method: string,
      params?: Record<string, unknown>
    ): Promise<T> =>
      new Promise<T>((reqResolve, reqReject) => {
        const id = nextId++;
        pending.set(id, {
          resolve: (val: unknown) => reqResolve(val as T),
          reject: reqReject,
        });
        const payload = JSON.stringify({
          jsonrpc: '2.0',
          id,
          method,
          params: params ?? {},
        });
        child.stdin?.write(`${payload}\n`);
      });

    const sendNotification = (
      method: string,
      params?: Record<string, unknown>
    ) => {
      const payload = JSON.stringify({
        jsonrpc: '2.0',
        method,
        params: params ?? {},
      });
      child.stdin?.write(`${payload}\n`);
    };

    void (async () => {
      try {
        await sendRequest('initialize', {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'avril-swarmy-s01', version: '0.1.0' },
        });
        sendNotification('notifications/initialized');

        const listRes = await sendRequest<McpToolsListResult>('tools/list');
        const tools = Array.isArray(listRes?.tools) ? listRes.tools : [];
        const discoveredTools = tools.map((t) => t.name);

        const targetTool = options.preferredToolNames.find((candidate) =>
          discoveredTools.includes(candidate)
        );

        if (!targetTool) {
          finish({
            ok: false,
            discoveredTools,
            error: `Ninguna tool autorizada disponible en tools/list. Esperadas: [${options.preferredToolNames.join(', ')}], descubiertas: [${discoveredTools.join(', ')}]`,
          });
          return;
        }

        const callRes = await sendRequest<McpToolCallResult>('tools/call', {
          name: targetTool,
          arguments: options.toolArguments,
        });

        const textBlocks = Array.isArray(callRes?.content)
          ? callRes.content
              .filter(
                (c): c is { type: string; text: string } =>
                  c?.type === 'text' && typeof c?.text === 'string'
              )
              .map((c) => c.text)
          : [];
        const contentText = textBlocks.join('\n');

        if (callRes?.isError) {
          finish({
            ok: false,
            discoveredTools,
            invokedTool: targetTool,
            contentText,
            rawResult: callRes,
            error: contentText || 'El servidor MCP reportó isError=true',
          });
          return;
        }

        finish({
          ok: true,
          discoveredTools,
          invokedTool: targetTool,
          contentText,
          rawResult: callRes,
        });
      } catch (err) {
        finish({
          ok: false,
          discoveredTools: [],
          error: err instanceof Error ? err.message : String(err),
        });
      }
    })();
  });
}