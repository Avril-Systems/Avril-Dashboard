/**
 * Extrae el mensaje público de un error de Convex.
 *
 * El cliente a veces expone solo `[Request ID] Server Error`, aunque el
 * `ConvexError` trae `data: { code, message }`. Este helper recupera ese dato
 * (o el JSON incluido en el mensaje) y lo deja apto para UI/modelo, sin stack,
 * request id ni detalles internos.
 */
export function convexErrorMessage(error: unknown, maxChars = 500): string {
  let code = '';
  let message = '';

  const record = error && typeof error === 'object' ? (error as Record<string, unknown>) : null;
  const data = record?.data;
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const d = data as Record<string, unknown>;
    if (typeof d.code === 'string') code = d.code;
    if (typeof d.message === 'string') message = d.message;
  } else if (typeof data === 'string' && data.trim()) {
    try {
      const parsed = JSON.parse(data);
      if (parsed && typeof parsed === 'object') {
        if (typeof parsed.code === 'string') code = parsed.code;
        if (typeof parsed.message === 'string') message = parsed.message;
      }
    } catch {
      message = data;
    }
  }

  if (!message) {
    const raw = error instanceof Error ? error.message : String(error ?? '');
    const match = raw.match(/ConvexError:\s*(\{[\s\S]*\})\s*$/);
    if (match) {
      try {
        const parsed = JSON.parse(match[1]);
        if (typeof parsed.code === 'string') code = parsed.code;
        if (typeof parsed.message === 'string') message = parsed.message;
      } catch {
        // sigue con el texto crudo
      }
    }
    if (!message) message = raw;
  }

  let text = message
    .replace(/\[Request ID:[^\]]*\]/gi, ' ')
    .replace(/\bServer Error\b/gi, ' ')
    .replace(/\bUncaught (?:Convex)?Error:\s*/gi, ' ')
    .replace(/^\s*at\s+.*$/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (code && !text.includes(code)) text = `${code}: ${text}`;
  if (!text) text = 'La operación falló sin detalle del servidor.';
  return text.slice(0, maxChars);
}
