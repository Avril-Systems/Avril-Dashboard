/**
 * Catálogo de Google Workspace MCP para Avril.
 *
 * Google opera MCP servers remotos oficiales (Streamable HTTP) por producto.
 * Avril no reimplementa Gmail/Drive/Docs/Sheets/Calendar/Tasks: usa esos
 * servidores como upstream y aporta OAuth por organización, cifrado,
 * descubrimiento, curación read-only, permisos y ejecución vía Extensions.
 *
 * Este módulo es puro (sin red ni Convex) para compartirlo entre el registro
 * OAuth, las rutas de Next, el worker y las pruebas.
 *
 * Decisiones:
 * - `/mcp/v1self`: endpoint para hosts sin soporte de form elicitation. Avril
 *   no implementa elicitation; v1self omite las tools que siempre requieren
 *   aprobación interactiva y conserva las de lectura.
 * - Cada pack tiene <= 6 tools para respetar `MAX_TOOLS_PER_EXTENSION`.
 * - Solo se registran tools de la allowlist y con `readOnlyHint: true`.
 * - No hay tools de escritura ni scopes de escritura.
 */

export type GoogleMcpServiceId = 'gmail' | 'drive' | 'docs' | 'sheets' | 'calendar' | 'tasks';

export type GoogleMcpServerDefinition = {
  id: GoogleMcpServiceId;
  label: string;
  endpointUrl: string;
  /** Scopes que el pack necesita; subconjunto de GOOGLE_OAUTH_SCOPES. */
  scopes: readonly string[];
  /**
   * Allowlist curada. Es la única superficie que Avril registra para el pack.
   * Se exige además `readOnlyHint: true` y `destructiveHint !== true`.
   */
  readOnlyTools: readonly string[];
};

export const GOOGLE_SCOPE = {
  openid: 'openid',
  email: 'email',
  gmailReadonly: 'https://www.googleapis.com/auth/gmail.readonly',
  driveReadonly: 'https://www.googleapis.com/auth/drive.readonly',
  documentsReadonly: 'https://www.googleapis.com/auth/documents.readonly',
  spreadsheetsReadonly: 'https://www.googleapis.com/auth/spreadsheets.readonly',
  calendarCalendarlistReadonly: 'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
  calendarEventsReadonly: 'https://www.googleapis.com/auth/calendar.events.readonly',
  calendarEventsFreebusy: 'https://www.googleapis.com/auth/calendar.events.freebusy',
  tasksReadonly: 'https://www.googleapis.com/auth/tasks.readonly',
} as const;

/** Scopes base para identificar la cuenta conectada (sub/email/hd). */
export const GOOGLE_BASE_SCOPES = [GOOGLE_SCOPE.openid, GOOGLE_SCOPE.email] as const;

export const GOOGLE_MCP_SERVERS: readonly GoogleMcpServerDefinition[] = [
  {
    id: 'gmail',
    label: 'Gmail',
    endpointUrl: 'https://gmailmcp.googleapis.com/mcp/v1self',
    scopes: [GOOGLE_SCOPE.gmailReadonly],
    readOnlyTools: [
      'search_threads',
      'get_thread',
      'get_message',
      'list_drafts',
      'get_draft',
      'list_labels',
    ],
  },
  {
    id: 'drive',
    label: 'Drive',
    endpointUrl: 'https://drivemcp.googleapis.com/mcp/v1self',
    scopes: [GOOGLE_SCOPE.driveReadonly],
    readOnlyTools: [
      'search_files',
      'read_file_content',
      'get_file_metadata',
      'list_recent_files',
      'get_shared_drive_metadata',
      'list_file_revisions',
    ],
  },
  {
    id: 'docs',
    label: 'Docs',
    endpointUrl: 'https://docsmcp.googleapis.com/mcp/v1self',
    scopes: [GOOGLE_SCOPE.driveReadonly, GOOGLE_SCOPE.documentsReadonly],
    readOnlyTools: ['read_doc'],
  },
  {
    id: 'sheets',
    label: 'Sheets',
    endpointUrl: 'https://sheetsmcp.googleapis.com/mcp/v1self',
    scopes: [GOOGLE_SCOPE.driveReadonly, GOOGLE_SCOPE.spreadsheetsReadonly],
    readOnlyTools: ['get_spreadsheet', 'get_values'],
  },
  {
    id: 'calendar',
    label: 'Calendar',
    endpointUrl: 'https://calendarmcp.googleapis.com/mcp/v1self',
    scopes: [
      GOOGLE_SCOPE.calendarCalendarlistReadonly,
      GOOGLE_SCOPE.calendarEventsReadonly,
      GOOGLE_SCOPE.calendarEventsFreebusy,
    ],
    readOnlyTools: ['list_calendars', 'list_events', 'get_event', 'search_events', 'suggest_time'],
  },
  {
    id: 'tasks',
    label: 'Tasks',
    endpointUrl: 'https://tasksmcp.googleapis.com/mcp/v1self',
    scopes: [GOOGLE_SCOPE.tasksReadonly],
    readOnlyTools: ['list_task_lists', 'list_tasks', 'get_task'],
  },
];

/** Scopes del consentimiento, en orden estable y sin duplicados. */
export const GOOGLE_OAUTH_SCOPES: readonly string[] = (() => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const scope of [...GOOGLE_BASE_SCOPES, ...GOOGLE_MCP_SERVERS.flatMap((server) => server.scopes)]) {
    if (!seen.has(scope)) {
      seen.add(scope);
      out.push(scope);
    }
  }
  return out;
})();

/**
 * Parámetros adicionales del authorization endpoint de Google.
 * `access_type=offline` es obligatorio para recibir refresh token; `prompt=consent`
 * fuerza el consentimiento y evita reutilizar un grant sin refresh token.
 */
export const GOOGLE_OAUTH_AUTHORIZATION_PARAMS = {
  access_type: 'offline',
  prompt: 'consent',
  include_granted_scopes: 'true',
} as const;

export function getGoogleMcpServer(id: string): GoogleMcpServerDefinition | null {
  return GOOGLE_MCP_SERVERS.find((server) => server.id === id) ?? null;
}

function normalizePath(value: string): string {
  return value.replace(/\/+$/, '');
}

/** Encuentra el pack por endpoint exacto (sin query/hash y sin slash final). */
export function findGoogleMcpServerByEndpoint(raw: unknown): GoogleMcpServerDefinition | null {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return null;
  const normalized = `https://${url.host.toLowerCase()}${normalizePath(url.pathname)}`;
  return (
    GOOGLE_MCP_SERVERS.find(
      (server) => normalizePath(server.endpointUrl) === normalized,
    ) ?? null
  );
}

/** Pack al que pertenece una tool (para política de resultados y auditoría). */
export function findGoogleMcpServerForTool(toolName: string): GoogleMcpServerDefinition | null {
  return GOOGLE_MCP_SERVERS.find((server) => server.readOnlyTools.includes(toolName)) ?? null;
}

export function isGoogleServiceId(value: unknown): value is GoogleMcpServiceId {
  return typeof value === 'string' && GOOGLE_MCP_SERVERS.some((server) => server.id === value);
}

/** `true` si el token concedió todos los scopes requeridos. */
export function hasAllScopes(grantedScope: string, required: readonly string[]): boolean {
  if (required.length === 0) return true;
  const granted = new Set(
    String(grantedScope ?? '')
      .split(/[\s,]+/)
      .map((scope) => scope.trim())
      .filter(Boolean),
  );
  return required.every((scope) => granted.has(scope));
}

export function missingScopes(grantedScope: string, required: readonly string[]): string[] {
  const granted = new Set(
    String(grantedScope ?? '')
      .split(/[\s,]+/)
      .map((scope) => scope.trim())
      .filter(Boolean),
  );
  return required.filter((scope) => !granted.has(scope));
}

/** Nombre corto para UI/logs; nunca expone el token. */
export function googleScopeLabel(scope: string): string {
  const short = scope.startsWith('https://www.googleapis.com/auth/')
    ? scope.slice('https://www.googleapis.com/auth/'.length)
    : scope;
  return short;
}
