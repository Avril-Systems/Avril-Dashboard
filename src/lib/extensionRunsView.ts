/**
 * Vista normalizada de ejecuciones de capacidades (recuperado de S01 · Kevin).
 *
 * Lógica PURA: sin React, sin red y sin acceso a Convex. Recibe exactamente la
 * forma que devuelve `GET /api/orchestration/extensions/runs` y decide qué se
 * puede afirmar sobre cada ejecución. Reglas:
 *
 * - Un HTTP 200 con error del proveedor NO es un éxito.
 * - Los campos ausentes quedan `undefined`: nunca se inventan.
 * - Los secretos se ocultan por clave y por patrón antes de mostrarse.
 *
 * El ejecutor real es el worker; este módulo solo interpreta su resultado.
 */

export type ExtensionRunRaw = {
  activityId?: string;
  status: string;
  toolId?: string;
  extensionKey?: string;
  createdAt?: string;
  finishedAt?: string | null;
  error?: string | null;
  summary?: Record<string, unknown> | null;
  estimatedUsd?: number | null;
  reservedUsd?: number | null;
  settledUsd?: number | null;
  commercialUsd?: number | null;
  costSource?: string | null;
  settlementState?: string | null;
  quoteActivityId?: string | null;
  artifacts?: unknown;
  artifactErrors?: unknown;
};

export type ExtensionArtifactView = {
  artifactId: string;
  name: string;
  mimeType: string;
  bytes: number;
};

export type ExtensionRunDisplayStatus =
  | 'ok'
  | 'failed'
  | 'blocked'
  | 'queued'
  | 'running'
  | 'cancelled'
  | 'unknown';

export type ExtensionRunView = {
  activityId?: string;
  extensionKey?: string;
  toolId?: string;
  createdAt?: string;
  /** Estado mostrado, ya corregido respecto del estado crudo de la actividad. */
  status: ExtensionRunDisplayStatus;
  /** Estado tal como lo persistió el backend (para diagnóstico). */
  rawStatus: string;
  /** Motivo legible: ya sin prefijos de máquina y con secretos ocultos. */
  message?: string;
  /** Aclaración cuando el estado mostrado difiere del crudo (p. ej. HTTP 200 con error). */
  note?: string;
  code?: string;
  errorKind?: string;
  errorSource?: string;
  rpcCode?: number;
  httpStatus?: number;
  provider?: string;
  requestId?: string;
  latencyMs?: number;
  estimatedUsd?: number;
  reservedUsd?: number;
  settledUsd?: number;
  commercialUsd?: number;
  costSource?: 'provider' | 'estimated';
  settlementState?: string;
  uncertainReservation?: boolean;
  costOverage?: boolean;
  quoteActivityId?: string;
  artifacts?: ExtensionArtifactView[];
  artifactErrors?: string[];
};

const MAX_MESSAGE_CHARS = 320;

const SECRET_KEY = /token|secret|password|passwd|credential|authorization|auth|cookie|session|api[_-]?key|private[_-]?key/i;
const SECRET_PATTERNS: RegExp[] = [
  /\b(?:sk|ghp|gho|github_pat|ya29)[-_][A-Za-z0-9_-]{12,}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/gi,
];

/** `token=…` en query, cabecera o texto suelto; conserva el separador. */
const QUERY_SECRET = /(^|[?&;\s])([A-Za-z_]*(?:token|key|secret|signature|sig|session))=[^&#\s]+/gi;

const MCP_ERROR_KINDS = new Set([
  'rate_limited',
  'validation',
  'auth',
  'timeout',
  'network',
  'protocol',
  'tool_error',
]);

const SAFE_CODE = /^[a-z0-9][a-z0-9_.:-]{1,40}$/i;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function safeCode(value: unknown): string | undefined {
  return typeof value === 'string' && SAFE_CODE.test(value) ? value : undefined;
}

/** Oculta secretos por patrón en texto libre (mensajes de error, salidas). */
export function redactText(raw: unknown): string {
  let text = typeof raw === 'string' ? raw : String(raw ?? '');
  for (const pattern of SECRET_PATTERNS) text = text.replace(pattern, '[oculto]');
  text = text.replace(QUERY_SECRET, '$1$2=[oculto]');
  return text.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[correo oculto]');
}

/** Oculta valores sensibles por nombre de clave, con profundidad acotada. */
export function redactValue(value: unknown, key?: string, depth = 0): unknown {
  if (key && SECRET_KEY.test(key)) return '[oculto]';
  if (depth > 6) return undefined;
  if (typeof value === 'string') return redactText(value).slice(0, 500);
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) return value;
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((entry) => redactValue(entry, undefined, depth + 1));
  }
  if (!value || typeof value !== 'object') return undefined;
  const out: Record<string, unknown> = {};
  for (const [entryKey, entryValue] of Object.entries(value as Record<string, unknown>).slice(0, 30)) {
    const safe = redactValue(entryValue, entryKey, depth + 1);
    if (safe !== undefined) out[entryKey] = safe;
  }
  return out;
}

/** Solo http(s); descarta credenciales embebidas y esquemas ejecutables. */
export function safeHttpUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 2048) return undefined;
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
    url.username = '';
    url.password = '';
    return url.toString();
  } catch {
    return undefined;
  }
}

/**
 * Deriva metadatos de error desde el mensaje que persiste el worker
 * (`mcp_call_failed:rate_limited:...`, `extension_denied:tool_not_allowed`, …).
 * No inventa: si el prefijo no es conocido, devuelve vacío.
 */
export function classifyExtensionError(error: unknown): {
  code?: string;
  errorKind?: string;
  errorSource?: string;
} {
  const text = typeof error === 'string' ? error.trim() : '';
  if (!text) return {};
  const [head, second] = text.split(':');

  switch (head) {
    case 'extension_denied':
      return { code: safeCode(second) };
    case 'mcp_call_failed':
    case 'mcp_initialize_failed':
    case 'mcp_tools_failed':
      return MCP_ERROR_KINDS.has(second) ? { errorKind: second, errorSource: 'mcp' } : { errorSource: 'mcp' };
    case 'mcp_tool_missing':
      return { code: 'tool_missing', errorSource: 'mcp' };
    case 'fetch_blocked':
      return { code: safeCode(second) ?? 'fetch_blocked', errorSource: 'native' };
    case 'fetch_failed':
      return { code: 'fetch_failed', errorSource: 'native' };
    case 'native_tool_not_supported':
      return { code: 'native_tool_not_supported', errorSource: 'native' };
    case 'api_transport_not_supported':
      return { code: 'api_transport_not_supported', errorSource: 'api' };
    case 'auth_required':
      return { code: 'auth_required', errorSource: 'policy' };
    case 'extension_missing_endpoint':
      return { code: 'extension_missing_endpoint', errorSource: 'policy' };
    default:
      return {};
  }
}

/** Quita el prefijo de máquina para mostrar solo la parte humana del error. */
function humanReadableError(error: string): string {
  const parts = error.split(':');
  if (!/^(mcp_|fetch_|extension_|api_|auth_)/.test(parts[0])) return error;
  if (parts.length >= 3) return parts.slice(2).join(':').trim() || error;
  if (parts.length === 2) return parts[1].trim() || error;
  return error;
}

/**
 * Decide el estado mostrado. Un `completed` con error reportado por el
 * proveedor (campo `errorKind`/`isError` en el summary) se muestra como fallo.
 */
export function extensionRunStatus(row: ExtensionRunRaw): {
  status: ExtensionRunDisplayStatus;
  note?: string;
} {
  const summary = asRecord(row.summary);
  const hasProviderError = typeof summary.errorKind === 'string' || summary.isError === true;

  switch (row.status) {
    case 'completed':
      return hasProviderError
        ? { status: 'failed', note: 'El proveedor reportó un error con HTTP 200; no se cuenta como éxito.' }
        : { status: 'ok' };
    case 'blocked':
      return { status: 'blocked' };
    case 'failed':
      return { status: 'failed' };
    case 'cancelled':
      return { status: 'cancelled' };
    case 'queued':
      return { status: 'queued' };
    case 'running':
      return { status: 'running' };
    default:
      return { status: 'unknown' };
  }
}

/** Interpreta una fila de `listExtensionRuns` y devuelve la vista mostrable. */
function artifactViews(value: unknown): ExtensionArtifactView[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object')
    .map((entry) => ({
      artifactId: typeof entry.artifactId === 'string' ? entry.artifactId.slice(0, 120) : '',
      name: typeof entry.name === 'string' ? redactText(entry.name).slice(0, 120) : 'artifact',
      mimeType: typeof entry.mimeType === 'string' ? entry.mimeType.slice(0, 80) : 'application/octet-stream',
      bytes: finiteNumber(entry.bytes) ?? 0,
    }))
    .filter((entry) => entry.artifactId);
}

export function toExtensionRunView(row: ExtensionRunRaw): ExtensionRunView {
  const summary = asRecord(row.summary);
  const rawError = typeof row.error === 'string' ? row.error.trim() : '';
  const classified = classifyExtensionError(rawError);
  const { status, note } = extensionRunStatus(row);

  const summaryKind = typeof summary.errorKind === 'string' ? summary.errorKind : undefined;
  const summarySource = typeof summary.errorSource === 'string' ? summary.errorSource : undefined;
  const errorKind = summaryKind ?? classified.errorKind;
  const errorSource = summarySource ?? classified.errorSource;
  const code = safeCode(summary.code) ?? classified.code;

  const message = rawError
    ? redactText(humanReadableError(rawError)).slice(0, MAX_MESSAGE_CHARS)
    : undefined;

  const estimatedUsd = finiteNumber(row.estimatedUsd);
  const reservedUsd = finiteNumber(row.reservedUsd);
  const settledUsd = finiteNumber(row.settledUsd);
  const commercialUsd = finiteNumber(row.commercialUsd);
  const costSource =
    row.costSource === 'provider' || row.costSource === 'estimated' ? row.costSource : undefined;
  const artifacts = artifactViews(row.artifacts);
  const artifactErrors = Array.isArray(row.artifactErrors)
    ? row.artifactErrors
        .filter((entry): entry is string => typeof entry === 'string')
        .slice(0, 5)
        .map((entry) => redactText(entry).slice(0, 200))
    : [];

  return {
    ...(row.activityId ? { activityId: row.activityId } : {}),
    ...(row.extensionKey ? { extensionKey: row.extensionKey } : {}),
    ...(row.toolId ? { toolId: row.toolId } : {}),
    ...(row.createdAt ? { createdAt: row.createdAt } : {}),
    status,
    rawStatus: row.status,
    ...(message ? { message } : {}),
    ...(note ? { note } : {}),
    ...(code ? { code } : {}),
    ...(errorKind ? { errorKind } : {}),
    ...(errorSource ? { errorSource } : {}),
    ...(finiteNumber(summary.rpcCode) !== undefined ? { rpcCode: finiteNumber(summary.rpcCode) } : {}),
    ...(finiteNumber(summary.httpStatus) !== undefined ? { httpStatus: finiteNumber(summary.httpStatus) } : {}),
    ...(finiteNumber(summary.latencyMs) !== undefined ? { latencyMs: finiteNumber(summary.latencyMs) } : {}),
    ...(typeof summary.provider === 'string' && summary.provider.trim()
      ? { provider: redactText(summary.provider.trim()).slice(0, 60) }
      : {}),
    ...(typeof summary.requestId === 'string' && summary.requestId.trim()
      ? { requestId: redactText(summary.requestId.trim()).slice(0, 120) }
      : {}),
    ...(estimatedUsd !== undefined ? { estimatedUsd } : {}),
    ...(reservedUsd !== undefined ? { reservedUsd } : {}),
    ...(settledUsd !== undefined ? { settledUsd } : {}),
    ...(commercialUsd !== undefined ? { commercialUsd } : {}),
    ...(costSource ? { costSource } : {}),
    ...(typeof row.settlementState === 'string' && row.settlementState.trim()
      ? { settlementState: row.settlementState.trim().slice(0, 40) }
      : {}),
    ...(row.settlementState === 'uncertain' ? { uncertainReservation: true } : {}),
    ...(estimatedUsd !== undefined && settledUsd !== undefined && settledUsd > estimatedUsd + 1e-9
      ? { costOverage: true }
      : {}),
    ...(typeof row.quoteActivityId === 'string' && row.quoteActivityId.trim()
      ? { quoteActivityId: row.quoteActivityId.trim().slice(0, 120) }
      : {}),
    ...(artifacts.length ? { artifacts } : {}),
    ...(artifactErrors.length ? { artifactErrors } : {}),
  };
}
