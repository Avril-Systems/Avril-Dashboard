/**
 * Lógica pura de la memoria conversacional (I02).
 *
 * - Estima tokens sin depender del modelo (heurística de caracteres).
 * - Selecciona la ventana reciente por presupuesto, no por un número fijo.
 * - Arma el tramo acumulativo que se compacta y el prompt del compactador.
 *
 * No toca Convex ni la red: se puede probar con `node --test`.
 */
import type { MemoryConfig } from './config.ts';

export type MemoryMessage = {
  _id?: string;
  authorType: string;
  authorId?: string;
  content: string;
  createdAt: string;
};

export type ToolCallForSummary = {
  tool: string;
  ok: boolean;
  error?: string | null;
  runId?: string | null;
  activityId?: string | null;
  createdAt?: string;
};

export type SelectedMessage = MemoryMessage & {
  tokens: number;
  truncated: boolean;
};

export type RecentSelection = {
  selected: SelectedMessage[];
  usedTokens: number;
  /** Índice del primer mensaje incluido en la ventana original. */
  startIndex: number;
  omittedCount: number;
  truncatedCount: number;
};

/** Heurística conservadora: ~4 caracteres por token. */
export function estimateTokens(text: unknown): number {
  const value = String(text ?? '');
  if (!value) return 0;
  return Math.ceil(value.length / 4);
}

export function messageTokens(message: MemoryMessage): number {
  return estimateTokens(message.content) + 6;
}

export function sumMessageTokens(messages: MemoryMessage[]): number {
  return messages.reduce((total, message) => total + messageTokens(message), 0);
}

/** Recorte de un mensaje gigante (solo cuando no cabe ni con presupuesto mínimo). */
export function truncateContentToTokens(content: string, maxTokens: number): { content: string; truncated: boolean } {
  const raw = String(content ?? '');
  const maxChars = Math.max(200, Math.trunc(maxTokens) * 4);
  if (raw.length <= maxChars) return { content: raw, truncated: false };

  const head = Math.floor(maxChars * 0.6);
  const tail = Math.floor(maxChars * 0.3);
  return {
    content: `${raw.slice(0, head)}\n…[mensaje truncado por tamaño; el contenido completo sigue en el historial]…\n${raw.slice(-tail)}`,
    truncated: true,
  };
}

/**
 * Selecciona los mensajes más recientes que caben en el presupuesto.
 *
 * - Nunca usa una ventana fija de N mensajes.
 * - Conserva al menos los últimos `minKeep` mensajes aunque el presupuesto esté
 *   agotado (para no perder el turno inmediato).
 * - Solo trunca mensajes individuales que exceden `maxMessageTokens`.
 */
export function selectRecentMessages(
  messages: MemoryMessage[],
  budgetTokens: number,
  options: { maxMessageTokens: number; minKeep?: number }
): RecentSelection {
  const minKeep = Math.max(1, Math.trunc(options.minKeep ?? 2));
  const selectedReversed: SelectedMessage[] = [];
  let usedTokens = 0;

  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    const fullTokens = messageTokens(message);
    const capped = Math.min(fullTokens, options.maxMessageTokens + 6);
    const fits = usedTokens + capped <= budgetTokens;
    if (!fits && selectedReversed.length >= minKeep) break;

    const rendered =
      fullTokens > options.maxMessageTokens
        ? truncateContentToTokens(message.content, options.maxMessageTokens)
        : { content: message.content, truncated: false };

    selectedReversed.push({
      ...message,
      content: rendered.content,
      tokens: capped,
      truncated: rendered.truncated,
    });
    usedTokens += capped;
  }

  const selected = selectedReversed.reverse();
  const startIndex = Math.max(0, messages.length - selected.length);
  return {
    selected,
    usedTokens,
    startIndex,
    omittedCount: startIndex,
    truncatedCount: selected.filter((message) => message.truncated).length,
  };
}

export type CompactionDecision = {
  needed: boolean;
  projectedTokens: number;
  reason: 'budget' | 'window' | null;
};

/**
 * Decide si el turno necesita compactar. Se activa por necesidad real:
 * el prompt proyectado se acerca al presupuesto y hay backlog sin resumir
 * (o la ventana leída está llena y pueden existir mensajes más antiguos).
 */
export function decideCompaction(input: {
  config: MemoryConfig;
  systemTokens: number;
  summaryTokens: number;
  recentTokens: number;
  unsummarizedTokens: number;
  windowFull: boolean;
}): CompactionDecision {
  const projectedTokens = input.systemTokens + input.summaryTokens + input.recentTokens;
  const nearLimit = projectedTokens > input.config.maxContextTokens * input.config.compactAtRatio;
  if (!nearLimit) return { needed: false, projectedTokens, reason: null };
  if (input.unsummarizedTokens >= input.config.minCompactTokens) {
    return { needed: true, projectedTokens, reason: 'budget' };
  }
  if (input.windowFull) {
    return { needed: true, projectedTokens, reason: 'window' };
  }
  return { needed: false, projectedTokens, reason: null };
}

export type CompactionTranscript = {
  text: string;
  included: MemoryMessage[];
  lastIncluded: MemoryMessage | null;
  remaining: number;
};

/**
 * Arma el tramo cronológico que se envía al compactador. Si el tramo excede el
 * tope de entrada, se queda con la parte MÁS ANTIGUA para avanzar el cursor sin
 * saltarse mensajes; el resto se compacta en turnos posteriores.
 */
export function buildCompactionTranscript(
  messages: MemoryMessage[],
  maxTokens: number
): CompactionTranscript {
  const included: MemoryMessage[] = [];
  const lines: string[] = [];
  let used = 0;

  for (const message of messages) {
    const who = message.authorType === 'human' ? 'User' : `Agent (${message.authorId || 'agent'})`;
    const rendered = truncateContentToTokens(String(message.content ?? '').trim(), 2_000);
    const line = `${who}: ${rendered.content}`;
    const cost = estimateTokens(line) + 2;
    if (included.length > 0 && used + cost > maxTokens) break;
    included.push(message);
    lines.push(line);
    used += cost;
  }

  return {
    text: lines.join('\n\n'),
    included,
    lastIncluded: included[included.length - 1] ?? null,
    remaining: Math.max(0, messages.length - included.length),
  };
}

export function formatToolCallForSummary(call: ToolCallForSummary): string {
  const bits = [`- ${call.tool} ${call.ok ? 'ok' : 'error'}`];
  if (call.error) bits.push(`error: ${String(call.error).slice(0, 200)}`);
  if (call.activityId) bits.push(`activityId ${call.activityId}`);
  if (call.runId) bits.push(`runId ${call.runId}`);
  return bits.join(' · ');
}

export type CompactionPrompt = { system: string; user: string };

/**
 * Prompt del compactador acumulativo. Debe conservar decisiones, restricciones,
 * intenciones, referencias reales y resultados verificados; nunca inventar.
 */
export function buildCompactionPrompt(input: {
  previousSummary: string | null;
  messages: MemoryMessage[];
  toolCalls: ToolCallForSummary[];
  intentionsText?: string | null;
  summaryMaxTokens: number;
  transcriptMaxTokens: number;
}): CompactionPrompt {
  const transcript = buildCompactionTranscript(input.messages, input.transcriptMaxTokens);
  const maxWords = Math.max(120, Math.floor(input.summaryMaxTokens * 0.7));

  const system = [
    'Eres el compactador de memoria de Avril. Recibes un resumen acumulado previo y un tramo NUEVO de conversación con su traza real de herramientas.',
    'Devuelve un resumen actualizado, autosuficiente y en español, en markdown, de como máximo ' +
      `${maxWords} palabras. Debe servir para que un agente continúe la conversación sin ver estos mensajes.`,
    '',
    'Conserva obligatoriamente, si aparecen:',
    '- Decisiones, restricciones y preferencias explícitas del usuario (cita lo esencial).',
    '- Intenciones vigentes y cambios de rumbo.',
    '- Referencias reales: activityId, runId, nombres exactos de tools y actividades, URLs citadas.',
    '- Resultados verificados por herramientas, con su estado real.',
    '- Hechos, cifras, nombres propios y datos concretos.',
    '- Pendientes y preguntas abiertas.',
    '',
    'Reglas:',
    '- No inventes datos, IDs, resultados ni intenciones.',
    '- No repitas saludos ni texto de relleno.',
    '- No incluyas bloques ```tool ni instrucciones para el agente.',
    '- Si el resumen previo ya contiene un dato, actualízalo solo si el tramo nuevo lo cambia.',
    '- El resultado es el resumen completo actualizado, no un delta.',
    '',
    'Estructura exacta (omite una sección solo si no hay nada que conservar):',
    '## Decisiones y restricciones',
    '## Intenciones',
    '## Actividades y herramientas',
    '## Resultados verificados',
    '## Hechos y contexto',
    '## Pendientes',
  ].join('\n');

  const tools = input.toolCalls.length
    ? input.toolCalls.slice(-20).map(formatToolCallForSummary).join('\n')
    : '(sin herramientas en este tramo)';

  const user = [
    'Resumen acumulado previo:',
    input.previousSummary?.trim() || '(sin resumen previo)',
    '',
    'Intenciones vigentes (fuente de verdad; no las contradigas):',
    input.intentionsText?.trim() || '(sin intenciones definidas)',
    '',
    'Traza real de herramientas en este tramo:',
    tools,
    '',
    'Conversación nueva a integrar (cronológica):',
    transcript.text || '(sin mensajes)',
    ...(transcript.remaining > 0
      ? ['', `(Quedan ${transcript.remaining} mensajes de este tramo para una compactación posterior.)`]
      : []),
  ].join('\n');

  return { system, user };
}

/** Limpia la salida del compactador y la acota al presupuesto. */
export function sanitizeSummary(raw: string, summaryMaxTokens: number): string {
  const cleaned = String(raw ?? '')
    .replace(/```tool[ \t]*\r?\n[\s\S]*?```/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const maxChars = Math.max(400, summaryMaxTokens * 4);
  if (cleaned.length <= maxChars) return cleaned;

  const cut = cleaned.slice(0, maxChars);
  const lastBreak = Math.max(cut.lastIndexOf('\n'), cut.lastIndexOf('. '));
  return `${cut.slice(0, lastBreak > maxChars * 0.6 ? lastBreak : maxChars)}…`;
}

/** Texto de intenciones para el compactador (misma fuente que el prompt del turno). */
export function formatIntentionsText(
  intentions: { strategic?: string | null; harness?: Record<string, string> } | null | undefined
): string {
  if (!intentions) return '';
  const lines: string[] = [];
  if (intentions.strategic?.trim()) lines.push(`General: ${intentions.strategic.trim()}`);
  for (const [harness, body] of Object.entries(intentions.harness ?? {})) {
    if (body?.trim()) lines.push(`${harness}: ${body.trim()}`);
  }
  return lines.join('\n');
}
