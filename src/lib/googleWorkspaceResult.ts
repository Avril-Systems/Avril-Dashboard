/**
 * Política de resultados de Google Workspace MCP.
 *
 * Google devuelve cuerpos de correos, documentos y valores de hojas. Avril no
 * persiste cuerpos completos por defecto: el worker aplica esta política antes
 * de guardar `harnessActivities.result`. El agente recibe una vista previa
 * suficiente para resumir; el contenido completo se consulta en Google (viewUrl)
 * o se habilitaría explícitamente en una fase posterior.
 *
 * La política es deliberadamente genérica porque los schemas de salida de
 * Google no son parte del contrato MCP: recorre el JSON, trunca strings largos,
 * limita arrays y aplica un tope total. No depende de nombres de tools.
 */

const DEFAULT_MAX_CONTENT_CHARS = 4_000;
const DEFAULT_MAX_TEXT_CHARS = 6_000;
const MAX_RESULT_CHARS = 60_000;
const MAX_ARRAY_ITEMS = 500;
const MAX_DEPTH = 12;

const SENSITIVE_KEYS = new Set([
  'access_token',
  'refresh_token',
  'id_token',
  'client_secret',
  'authorization',
  'password',
]);

function positiveInt(value: unknown, fallback: number): number {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(200_000, Math.trunc(parsed)) : fallback;
}

export type GoogleResultPolicy = {
  maxContentChars: number;
  maxTextChars: number;
  maxResultChars: number;
  fullBodiesPersisted: false;
};

export function googleResultPolicy(env: NodeJS.ProcessEnv = process.env): GoogleResultPolicy {
  return {
    maxContentChars: positiveInt(env.GOOGLE_MCP_MAX_CONTENT_CHARS, DEFAULT_MAX_CONTENT_CHARS),
    maxTextChars: positiveInt(env.GOOGLE_MCP_MAX_TEXT_CHARS, DEFAULT_MAX_TEXT_CHARS),
    maxResultChars: MAX_RESULT_CHARS,
    fullBodiesPersisted: false,
  };
}

function truncateString(value: string, max: number): { value: string; truncated: boolean } {
  if (value.length <= max) return { value, truncated: false };
  return {
    value: `${value.slice(0, max)}\n[…truncado: ${value.length - max} caracteres no persistidos; consulta el original en Google]`,
    truncated: true,
  };
}

type SanitizeState = { truncatedFields: number; policy: GoogleResultPolicy };

function sanitizeValue(value: unknown, key: string, depth: number, state: SanitizeState): unknown {
  if (depth > MAX_DEPTH) return '[…omitido por profundidad]';
  if (typeof value === 'string') {
    if (SENSITIVE_KEYS.has(key.toLowerCase())) return '[redacted]';
    const lower = key.toLowerCase();
    const contentKey = ['text', 'body', 'html', 'htmlbody', 'content', 'data', 'payload', 'parts', 'snippet', 'raw', 'values'].includes(lower);
    const cap = contentKey ? state.policy.maxContentChars : state.policy.maxContentChars * 2;
    const result = truncateString(value, cap);
    if (result.truncated) state.truncatedFields += 1;
    return result.value;
  }
  if (Array.isArray(value)) {
    const items = value.slice(0, MAX_ARRAY_ITEMS).map((entry) => sanitizeValue(entry, key, depth + 1, state));
    if (value.length > MAX_ARRAY_ITEMS) {
      state.truncatedFields += 1;
      items.push(`[…${value.length - MAX_ARRAY_ITEMS} elementos omitidos]`);
    }
    return items;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [childKey, childValue] of Object.entries(value as Record<string, unknown>)) {
      out[childKey] = sanitizeValue(childValue, childKey, depth + 1, state);
    }
    return out;
  }
  return value;
}

export type SanitizedGoogleResult = {
  structured: unknown;
  text: string | null;
  truncated: boolean;
  truncatedFields: number;
  policy: GoogleResultPolicy;
  originalBytes: number;
  persistedBytes: number;
};

/**
 * Devuelve una versión segura para persistir. Si el resultado aún supera el
 * tope total, se degrada a un resumen con la vista previa del texto.
 */
export function sanitizeGoogleWorkspaceResult(input: {
  structured: unknown;
  text: string | null;
  env?: NodeJS.ProcessEnv;
}): SanitizedGoogleResult {
  const policy = googleResultPolicy(input.env);
  const state: SanitizeState = { truncatedFields: 0, policy };
  const structured = sanitizeValue(input.structured, '', 0, state);
  const textResult = input.text ? truncateString(input.text, policy.maxTextChars) : { value: null, truncated: false };
  if (textResult.truncated) state.truncatedFields += 1;

  let serialized = '';
  try {
    serialized = JSON.stringify(structured ?? null) ?? '';
  } catch {
    serialized = '';
  }
  const originalBytes = Buffer.byteLength(String(input.text ?? ''), 'utf8') + Buffer.byteLength(serialized, 'utf8');

  if (serialized.length > policy.maxResultChars) {
    const preview = (textResult.value ?? serialized).slice(0, policy.maxTextChars);
    return {
      structured: {
        truncated: true,
        reason: 'result_too_large',
        preview,
        note: 'Resultado grande: se persistió solo una vista previa. Consulta el original en Google.',
      },
      text: preview,
      truncated: true,
      truncatedFields: state.truncatedFields + 1,
      policy,
      originalBytes,
      persistedBytes: Buffer.byteLength(preview, 'utf8'),
    };
  }

  const persistedBytes = Buffer.byteLength(String(textResult.value ?? ''), 'utf8') + Buffer.byteLength(serialized, 'utf8');
  return {
    structured,
    text: textResult.value,
    truncated: state.truncatedFields > 0,
    truncatedFields: state.truncatedFields,
    policy,
    originalBytes,
    persistedBytes,
  };
}
