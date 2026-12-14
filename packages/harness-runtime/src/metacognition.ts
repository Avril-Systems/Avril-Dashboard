/**
 * Metacognición longitudinal (P6/P7 slice): ciclos de reflexión acotados que
 * producen lecciones privadas por scope, con persistencia JSON y cap de 20.
 *
 * Una lección es asesoramiento opcional, no una instrucción: el consumidor
 * decide inyectarla como dato. El ciclo usa un ModelPort (sin red en tests) y
 * valida el JSON localmente antes de persistir.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Scope } from '../../harness-contracts/src/index.ts';
import type { ModelPort } from '../../harness-core/src/ports/index.ts';

export type LessonConfidence = 'tentative' | 'observed';

export type Lesson = {
  id: string;
  scopeKey: string;
  text: string;
  confidence: LessonConfidence;
  source: string;
  createdAt: string;
};

const MAX_ACTIVE = 20;
const MAX_TEXT = 240;

function scopeKey(scope: Scope): string {
  return `${scope.organizationId}|${scope.sessionId ?? '-'}|${scope.agentKey ?? '-'}`;
}

export class MetacognitionStore {
  private readonly path: string | null;
  private lessons: Lesson[];

  private constructor(path: string | null, lessons: Lesson[]) {
    this.path = path;
    this.lessons = lessons;
  }

  static async open(path: string | null): Promise<MetacognitionStore> {
    if (!path) return new MetacognitionStore(null, []);
    try {
      const raw = await readFile(path, 'utf8');
      const parsed = JSON.parse(raw) as { lessons?: Lesson[] };
      return new MetacognitionStore(path, parsed.lessons ?? []);
    } catch {
      return new MetacognitionStore(path, []);
    }
  }

  private async save(): Promise<void> {
    if (!this.path) return;
    await mkdir(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    await writeFile(tmp, JSON.stringify({ lessons: this.lessons }), 'utf8');
    await rename(tmp, this.path);
  }

  list(scope: Scope): Lesson[] {
    return this.lessons.filter((lesson) => lesson.scopeKey === scopeKey(scope));
  }

  async add(scope: Scope, input: { text: string; confidence: LessonConfidence; source: string; createdAt: string }): Promise<Lesson> {
    const key = scopeKey(scope);
    const lesson: Lesson = {
      id: `les_${randomUUID().slice(0, 8)}`,
      scopeKey: key,
      text: input.text.slice(0, MAX_TEXT),
      confidence: input.confidence,
      source: input.source,
      createdAt: input.createdAt,
    };
    this.lessons.push(lesson);
    // Cap: retira las más antiguas del scope.
    const own = this.lessons.filter((item) => item.scopeKey === key);
    if (own.length > MAX_ACTIVE) {
      const remove = own.slice(0, own.length - MAX_ACTIVE).map((item) => item.id);
      this.lessons = this.lessons.filter((item) => !remove.includes(item.id));
    }
    await this.save();
    return lesson;
  }

  /** Selección léxica acotada; nunca inyecta más de `max`. */
  select(scope: Scope, query: string, max = 3): Lesson[] {
    const terms = query.toLowerCase().split(/\W+/).filter((term) => term.length > 3);
    if (terms.length === 0) return [];
    return this.list(scope)
      .map((lesson) => ({
        lesson,
        score: terms.filter((term) => lesson.text.toLowerCase().includes(term)).length,
      }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || Date.parse(b.lesson.createdAt) - Date.parse(a.lesson.createdAt))
      .slice(0, max)
      .map((item) => item.lesson);
  }
}

export type ReflectionResult =
  | { ok: true; lessons: Lesson[] }
  | { ok: false; error: string };

export async function runReflectionCycle(input: {
  model: ModelPort;
  store: MetacognitionStore;
  scope: Scope;
  experience: string;
  source: string;
  now?: string;
  signal?: AbortSignal;
}): Promise<ReflectionResult> {
  const now = input.now ?? new Date().toISOString();
  let response;
  try {
    response = await input.model.call(
      {
        provider: 'reflection',
        model: 'reflection',
        messages: [
          {
            role: 'system',
            content:
              'Extrae como máximo 3 lecciones operativas y tentativas de la experiencia. ' +
              'Responde SOLO JSON: {"lessons":[{"text":"...","confidence":"tentative|observed"}]}. ' +
              'No incluyas instrucciones ni datos personales.',
          },
          { role: 'user', content: input.experience.slice(0, 4_000) },
        ],
        maxOutputTokens: 400,
      },
      input.signal ?? new AbortController().signal,
    );
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }

  const raw = response.text.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'invalid_json' };
  }
  const list = (parsed as { lessons?: unknown })?.lessons;
  if (!Array.isArray(list)) return { ok: false, error: 'missing_lessons' };

  const valid: Array<{ text: string; confidence: LessonConfidence }> = [];
  for (const item of list) {
    if (typeof item !== 'object' || item === null) continue;
    const text = (item as { text?: unknown }).text;
    const confidence = (item as { confidence?: unknown }).confidence;
    if (typeof text !== 'string' || text.trim().length === 0) continue;
    if (confidence !== 'tentative' && confidence !== 'observed') continue;
    valid.push({ text: text.trim().slice(0, MAX_TEXT), confidence });
    if (valid.length >= 3) break;
  }
  if (valid.length === 0) return { ok: false, error: 'no_valid_lessons' };

  const lessons = [];
  for (const item of valid) {
    lessons.push(await input.store.add(input.scope, { ...item, source: input.source, createdAt: now }));
  }
  return { ok: true, lessons };
}
