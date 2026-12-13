/**
 * G5 — contrato genérico de artefactos de capacidades externas.
 *
 * Una tool puede devolver `artifact`/`artifacts` con `base64` (o `dataBase64`)
 * y metadata. El adaptador valida tamaño/mime, sube el binario a Convex Storage
 * y reemplaza el payload por una referencia. Nunca se persiste base64 en el
 * resultado de la actividad, mensajes ni contexto del modelo.
 */

export const MAX_ARTIFACT_BYTES = 10 * 1024 * 1024;
export const MAX_ARTIFACTS_PER_RESULT = 8;
export const DEFAULT_RETENTION_DAYS = 30;
export const MAX_RETENTION_DAYS = 365;
export const MAX_PREVIEW_CHARS = 2_000;

const SAFE_NAME = /^[A-Za-z0-9._ -]{1,120}$/;
const BASE64 = /^[A-Za-z0-9+/=\r\n]+$/;

/** Allowlist de mime types. Cualquier otro se rechaza antes de subir. */
const ALLOWED_MIME = [
  /^image\/(png|jpeg|webp|gif)$/i,
  /^video\/(mp4|webm|quicktime)$/i,
  /^audio\/(mpeg|wav|ogg|mp4)$/i,
  /^application\/pdf$/i,
  /^application\/json$/i,
  /^text\/plain$/i,
  /^text\/markdown$/i,
  /^text\/csv$/i,
];

export function isAllowedArtifactMime(value: unknown): boolean {
  return typeof value === 'string' && ALLOWED_MIME.some((pattern) => pattern.test(value));
}

export function sanitizeArtifactName(value: unknown, fallbackMime: string): string {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (raw && SAFE_NAME.test(raw)) return raw;
  const extension =
    fallbackMime === 'image/png'
      ? 'png'
      : fallbackMime === 'image/jpeg'
        ? 'jpg'
        : fallbackMime === 'image/webp'
          ? 'webp'
          : fallbackMime === 'application/pdf'
            ? 'pdf'
            : fallbackMime.startsWith('text/')
              ? 'txt'
              : 'bin';
  return `artifact.${extension}`;
}

export function clampRetentionDays(value: unknown, fallback = DEFAULT_RETENTION_DAYS): number {
  const numeric = typeof value === 'string' ? Number(value) : value;
  if (typeof numeric !== 'number' || !Number.isFinite(numeric)) return fallback;
  return Math.max(1, Math.min(Math.trunc(numeric), MAX_RETENTION_DAYS));
}

export function retentionUntil(now: number, days: number): number {
  return now + clampRetentionDays(days) * 24 * 60 * 60 * 1000;
}

export function isArtifactExpired(
  artifact: { status?: string; retentionUntil?: number },
  now = Date.now(),
): boolean {
  if (artifact.status && artifact.status !== 'available') return true;
  return typeof artifact.retentionUntil === 'number' && artifact.retentionUntil <= now;
}

function decodeSize(base64: string): number {
  const clean = base64.replace(/\s+/g, '');
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  return Math.floor((clean.length * 3) / 4) - padding;
}

function normalizeOne(raw: unknown): { ok: true; artifact: NormalizedArtifact } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'artifact inválido' };
  }
  const record = raw as Record<string, unknown>;
  const data = record.base64 ?? record.dataBase64 ?? record.data;
  if (typeof data !== 'string' || !data.trim()) return { ok: false, error: 'artifact sin base64' };
  const withoutPrefix = data.replace(/^data:[^;]+;base64,/i, '').trim();
  if (!BASE64.test(withoutPrefix)) return { ok: false, error: 'base64 inválido' };
  const mimeType = typeof record.mimeType === 'string' ? record.mimeType : record.mime;
  if (!isAllowedArtifactMime(mimeType)) return { ok: false, error: 'mimeType no permitido' };
  const bytes = decodeSize(withoutPrefix);
  if (bytes <= 0 || bytes > MAX_ARTIFACT_BYTES) {
    return { ok: false, error: `tamaño fuera de rango (${bytes} bytes)` };
  }
  return {
    ok: true,
    artifact: {
      base64: withoutPrefix,
      mimeType: mimeType as string,
      name: sanitizeArtifactName(record.name, mimeType as string),
      bytes,
      retentionDays: clampRetentionDays(record.retentionDays),
      ...(typeof record.preview === 'string' && record.preview.trim()
        ? { preview: record.preview.slice(0, MAX_PREVIEW_CHARS) }
        : {}),
    },
  };
}

export type NormalizedArtifact = {
  base64: string;
  mimeType: string;
  name: string;
  bytes: number;
  retentionDays: number;
  preview?: string;
};

/**
 * Normaliza `artifact` o `artifacts` de un resultado. Devuelve errores por
 * entrada en lugar de fallar todo el resultado.
 */
export function normalizeArtifactEntries(payload: unknown): {
  artifacts: NormalizedArtifact[];
  errors: string[];
} {
  const unwrapped =
    !Array.isArray(payload) && payload && typeof payload === 'object'
      ? (payload as Record<string, unknown>).artifacts ??
        (payload as Record<string, unknown>).artifact ??
        payload
      : payload;
  const raw = Array.isArray(unwrapped) ? unwrapped : unwrapped ? [unwrapped] : [];
  const artifacts: NormalizedArtifact[] = [];
  const errors: string[] = [];
  for (const entry of raw.slice(0, MAX_ARTIFACTS_PER_RESULT)) {
    const normalized = normalizeOne(entry);
    if (normalized.ok) artifacts.push(normalized.artifact);
    else errors.push(normalized.error);
  }
  if (raw.length > MAX_ARTIFACTS_PER_RESULT) {
    errors.push(`máximo ${MAX_ARTIFACTS_PER_RESULT} artefactos por resultado`);
  }
  return { artifacts, errors };
}

/** Vista previa textual segura (solo mimes de texto y sin datos binarios). */
export function artifactPreviewForMime(text: unknown, mimeType: string): string | undefined {
  if (!/^text\/(plain|markdown|csv)$/i.test(mimeType) && mimeType !== 'application/json') {
    return undefined;
  }
  if (typeof text !== 'string' || !text.trim()) return undefined;
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ').slice(0, MAX_PREVIEW_CHARS);
}
