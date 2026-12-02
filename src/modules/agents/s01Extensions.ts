import * as dns from 'node:dns';
import * as net from 'node:net';
import * as path from 'node:path';
import { runMcpStdioToolCall } from './mcpStdioClient';

export interface S01ExtensionToolSummary {
  name: string;
  description: string;
  readOnly: boolean;
}

export interface S01CompatibilityBlock {
  id: string;
  harness: string;
  summary: string;
  status: 'blocked' | 'requires_adapter' | 'mitigated';
}

export interface S01ExtensionContract {
  id: string;
  name: string;
  type: 'MCP' | 'API' | 'tool' | 'skill';
  sourceHarness: string;
  repoUrl: string;
  nonSecretConfig: Record<string, unknown>;
  tools: S01ExtensionToolSummary[];
  permissions: string[];
  compatibilityBlocks: S01CompatibilityBlock[];
}

export const S01_EXTENSIONS_MANIFEST: S01ExtensionContract[] = [
  {
    id: 'ext-ivan-fetch',
    name: 'Fetch Web (Solo Lectura Pública)',
    type: 'MCP',
    sourceHarness: 'W46 / Hermes & Local MCP (mcp-server-fetch==2026.11.11)',
    repoUrl: 'https://github.com/modelcontextprotocol/servers/tree/main/src/fetch',
    nonSecretConfig: {
      command: process.env.SWARMY_FETCH_PYTHON || 'python',
      args: ['-m', 'mcp_server_fetch'],
      maxLengthDefault: 5000,
      maxLengthCap: 10000,
      timeoutMs: 12000,
      ssrfProtection: true,
    },
    tools: [
      {
        name: 'fetch_url',
        description:
          'Recupera el contenido en Markdown de una URL pública autorizada, bloqueando redes privadas y limitando tamaño y tiempo.',
        readOnly: true,
      },
    ],
    permissions: ['network:http_public_read'],
    compatibilityBlocks: [
      {
        id: 'BUG-W46-06',
        harness: 'hermes',
        summary: 'Subproceso stdio requiere HOME=/opt/data en contenedores Hermes VPS.',
        status: 'mitigated',
      },
      {
        id: 'BUG-W46-03',
        harness: 'deepseek',
        summary: 'dsh-mcp-client no montado en perfil web; requiere adaptador en Dashboard.',
        status: 'requires_adapter',
      },
    ],
  },
  {
    id: 'ext-ivan-fs',
    name: 'Filesystem Sandbox (Solo Lectura)',
    type: 'MCP',
    sourceHarness: 'W46 / Local MCP (@modelcontextprotocol/server-filesystem@0.6.2)',
    repoUrl: 'https://github.com/modelcontextprotocol/servers/tree/main/src/filesystem',
    nonSecretConfig: {
      command: 'npx',
      sandboxDir: process.env.SWARMY_FS_SANDBOX_DIR || 'sandbox-s01',
      readOnly: true,
      exposedMcpTools: ['read_text_file', 'read_file', 'list_directory'],
      blockedMcpTools: ['write_file', 'edit_file', 'create_directory', 'move_file'],
    },
    tools: [
      {
        name: 'fs_list',
        description:
          'Lista el contenido de un directorio únicamente dentro de la carpeta autorizada sandbox-s01 (solo lectura).',
        readOnly: true,
      },
      {
        name: 'fs_read',
        description:
          'Lee el contenido de un archivo de texto únicamente dentro de la carpeta autorizada sandbox-s01 (solo lectura).',
        readOnly: true,
      },
    ],
    permissions: ['fs:sandbox_read'],
    compatibilityBlocks: [
      {
        id: 'BUG-W46-02',
        harness: 'hermes',
        summary: 'Imagen Docker Hermes VPS carece de Node.js/npx para levantar server-filesystem.',
        status: 'blocked',
      },
      {
        id: 'BUG-W46-04',
        harness: 'openclaw',
        summary: 'Contenedor OpenClaw staging ejecuta como root (uid=0); prohibido montar filesystem host sin sandbox.',
        status: 'blocked',
      },
    ],
  },
];

function isPrivateOrLoopbackIp(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (
    normalized === '::1' ||
    normalized === '::' ||
    normalized.startsWith('fc') ||
    normalized.startsWith('fd') ||
    normalized.startsWith('fe80')
  ) {
    return true;
  }

  const ipv4Match = normalized.startsWith('::ffff:')
    ? normalized.slice(7)
    : normalized;
  if (net.isIPv4(ipv4Match)) {
    const parts = ipv4Match.split('.').map(Number);
    const [a, b] = parts;
    if (a === 127) return true;
    if (a === 10) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 169 && b === 254) return true;
    if (a === 0) return true;
  }
  return false;
}

async function validatePublicUrl(
  rawUrl: string
): Promise<{ ok: true; url: URL } | { ok: false; error: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, error: 'URL inválida. Debe incluir esquema http:// o https://.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      error: `Protocolo no autorizado (${parsed.protocol}). Solo se permite http o https.`,
    };
  }

  const hostname = parsed.hostname.toLowerCase();
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    return {
      ok: false,
      error: `Acceso bloqueado (anti-SSRF): host local/interno no permitido (${hostname}).`,
    };
  }

  if (net.isIP(hostname) && isPrivateOrLoopbackIp(hostname)) {
    return {
      ok: false,
      error: `Acceso bloqueado (anti-SSRF): IP privada o loopback (${hostname}).`,
    };
  }

  const allowedDomainsEnv = process.env.SWARMY_FETCH_ALLOWED_DOMAINS?.trim();
  if (allowedDomainsEnv) {
    const allowedList = allowedDomainsEnv
      .split(',')
      .map((d: string) => d.trim().toLowerCase())
      .filter(Boolean);
    const isAllowed = allowedList.some(
      (domain: string) => hostname === domain || hostname.endsWith(`.${domain}`)
    );
    if (!isAllowed) {
      return {
        ok: false,
        error: `Dominio (${hostname}) fuera de la lista blanca autorizada (${allowedList.join(', ')}).`,
      };
    }
  }

  try {
    const records = await dns.promises.lookup(hostname, { all: true });
    for (const rec of records) {
      if (isPrivateOrLoopbackIp(rec.address)) {
        return {
          ok: false,
          error: `Acceso bloqueado (anti-SSRF): ${hostname} resuelve a dirección privada (${rec.address}).`,
        };
      }
    }
  } catch {
    return { ok: false, error: `No se pudo resolver el dominio público (${hostname}).` };
  }

  return { ok: true, url: parsed };
}

export async function executeFetchUrl(args: Record<string, unknown>) {
  const rawUrl = typeof args.url === 'string' ? args.url : '';
  if (!rawUrl.trim()) {
    return { ok: false as const, error: 'El argumento "url" es obligatorio.' };
  }

  const validation = await validatePublicUrl(rawUrl);
  if (!validation.ok) {
    return { ok: false as const, blocked: true, error: validation.error };
  }

  const requestedMax = typeof args.max_length === 'number' ? args.max_length : 5000;
  const maxLength = Math.max(200, Math.min(10000, Math.floor(requestedMax)));
  const pythonBin = process.env.SWARMY_FETCH_PYTHON || 'python';

  const mcpRes = await runMcpStdioToolCall({
    command: pythonBin,
    args: ['-m', 'mcp_server_fetch'],
    preferredToolNames: ['fetch'],
    toolArguments: {
      url: validation.url.toString(),
      max_length: maxLength,
      raw: false,
    },
    timeoutMs: 12000,
  });

  if (!mcpRes.ok) {
    return {
      ok: false as const,
      error: mcpRes.error || 'Error ejecutando mcp-server-fetch',
      durationMs: mcpRes.durationMs,
    };
  }

  const truncatedContent = (mcpRes.contentText || '').slice(0, maxLength);
  return {
    ok: true as const,
    data: {
      extensionId: 'ext-ivan-fetch',
      url: validation.url.toString(),
      status: 200,
      content: truncatedContent,
      durationMs: mcpRes.durationMs,
      maxLength,
      discoveredTools: mcpRes.discoveredTools,
    },
  };
}

export async function executeFsList(args: Record<string, unknown>) {
  return executeFilesystemSandboxRead({ ...args, action: 'list_dir' });
}

export async function executeFsRead(args: Record<string, unknown>) {
  return executeFilesystemSandboxRead({ ...args, action: 'read_file' });
}

async function executeFilesystemSandboxRead(args: Record<string, unknown>) {
  const action = args.action === 'list_dir' ? 'list_dir' : 'read_file';
  const requestedPath =
    typeof args.path === 'string' && args.path.trim()
      ? args.path.trim()
      : action === 'list_dir'
        ? '.'
        : '';

  if (!requestedPath) {
    return {
      ok: false as const,
      error: 'El argumento "path" es obligatorio para leer un archivo (ej. "README_SANDBOX.md").',
    };
  }

  const sandboxDirName = process.env.SWARMY_FS_SANDBOX_DIR || 'sandbox-s01';
  const sandboxRoot = path.resolve(process.cwd(), sandboxDirName);
  const resolvedTarget = path.resolve(sandboxRoot, requestedPath);

  if (
    resolvedTarget !== sandboxRoot &&
    !resolvedTarget.startsWith(sandboxRoot + path.sep)
  ) {
    return {
      ok: false as const,
      blocked: true,
      error: `Acceso denegado (Path Traversal): "${requestedPath}" sale del directorio autorizado (${sandboxDirName}).`,
    };
  }

  const baseName = path.basename(resolvedTarget).toLowerCase();
  if (
    baseName.startsWith('.env') ||
    baseName.endsWith('.pem') ||
    baseName.endsWith('.key') ||
    baseName.includes('id_rsa') ||
    baseName.includes('secret')
  ) {
    return {
      ok: false as const,
      blocked: true,
      error: `Acceso denegado: lectura de archivos sensibles/secretos bloqueada (${baseName}).`,
    };
  }

  const preferredToolNames =
    action === 'list_dir' ? ['list_directory'] : ['read_text_file', 'read_file'];

  const mcpRes = await runMcpStdioToolCall({
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-filesystem', sandboxRoot],
    preferredToolNames,
    toolArguments: { path: resolvedTarget },
    timeoutMs: 15000,
  });

  if (!mcpRes.ok) {
    const rawErr = mcpRes.error || 'Error ejecutando @modelcontextprotocol/server-filesystem';
    const isNodeMissing =
      rawErr.includes('ENOENT') || rawErr.includes('not recognized') || rawErr.includes('not found');

    return {
      ok: false as const,
      blocked: isNodeMissing,
      compatibilityBlock: isNodeMissing
        ? 'BUG-W46-02: runtime Node.js/npx no disponible en este entorno'
        : undefined,
      error: rawErr,
      durationMs: mcpRes.durationMs,
    };
  }

  const rawContent = mcpRes.contentText || '';
  const maxChars = 10000;
  const truncated = rawContent.length > maxChars;
  const content = rawContent.slice(0, maxChars);
  const bytes = Buffer.byteLength(rawContent, 'utf8');
  const entries =
    action === 'list_dir'
      ? rawContent
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean)
      : [];

  return {
    ok: true as const,
    data: {
      extensionId: 'ext-ivan-fs',
      path: requestedPath,
      action,
      content,
      entries,
      bytes,
      truncated,
      durationMs: mcpRes.durationMs,
      sandboxDir: sandboxDirName,
      invokedTool: mcpRes.invokedTool,
      discoveredTools: mcpRes.discoveredTools,
    },
  };
}