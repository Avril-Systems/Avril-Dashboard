/**
 * Registro de servidores MCP `stdio` autorizados.
 *
 * Un servidor `stdio` no tiene endpoint HTTPS: se ejecuta como proceso hijo del
 * worker. Por eso el comando **nunca** viene de la base de datos ni de la UI:
 * la organización solo elige un `stdioServerId` de este registro, y el worker
 * resuelve aquí el script, el entorno permitido y los límites.
 *
 * Los servidores de `environment: 'test'` solo se pueden registrar cuando
 * `EXTENSION_ENABLE_TEST_SERVERS=1` está definido en el proceso que valida
 * (scripts de prueba), nunca en un runtime real.
 */

export const EXTENSION_TRANSPORTS = ['http', 'stdio'] as const;
export type ExtensionTransport = (typeof EXTENSION_TRANSPORTS)[number];

export function isExtensionTransport(value: unknown): value is ExtensionTransport {
  return typeof value === 'string' && (EXTENSION_TRANSPORTS as readonly string[]).includes(value);
}

export type StdioServerDefinition = {
  /** Un servidor de prueba no puede registrarse en un runtime real. */
  environment: 'production' | 'test';
  /** Proveedor de credencial al que pertenece el servidor. */
  provider: string;
  /** Ruta del script relativa a la raíz del repositorio. */
  script: string;
  /** Variable de entorno donde el worker inyecta la credencial resuelta. */
  credentialEnv?: string;
  /** Variables fijas y no secretas del proceso hijo. */
  fixedEnv?: Record<string, string>;
  callTimeoutMs: number;
  /** Tope de bytes de la respuesta JSON-RPC (protege memoria del worker). */
  maxResponseBytes: number;
};

/**
 * Allowlist cerrada. Añadir un servidor exige código, revisión y despliegue:
 * no es configuración editable por una organización.
 *
 * `venice-mcp` se añadirá en la fase específica de Venice; G1 valida el
 * mecanismo con el servidor de prueba `fixture-echo`.
 */
export const STDIO_SERVERS: Record<string, StdioServerDefinition> = {
  'fixture-echo': {
    environment: 'test',
    provider: 'fixture',
    script: 'script/fixtures/echo-mcp-server.mjs',
    callTimeoutMs: 10_000,
    maxResponseBytes: 1_000_000,
  },
};

export function getStdioServer(id: unknown): StdioServerDefinition | null {
  if (typeof id !== 'string' || !id) return null;
  return STDIO_SERVERS[id] ?? null;
}

/**
 * ¿El proceso actual puede registrar/ejecutar este servidor? Los de prueba
 * requieren una bandera explícita; los de producción están siempre permitidos
 * si están en el registro.
 */
export function isStdioServerAllowed(id: unknown): boolean {
  const server = getStdioServer(id);
  if (!server) return false;
  if (server.environment === 'test') return process.env.EXTENSION_ENABLE_TEST_SERVERS === '1';
  return true;
}
