/**
 * Telemetría persistente (H2): spans y métricas en JSONL.
 * Separada de provenance y auditoría; no guarda contenido de conocimiento.
 */
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Span, TelemetryPort } from '../../harness-core/src/ports/index.ts';

export class JsonlTelemetry implements TelemetryPort {
  private readonly path: string | null;

  private constructor(path: string | null) {
    this.path = path;
    if (path) mkdirSync(dirname(path), { recursive: true });
  }

  static async open(path: string | null): Promise<JsonlTelemetry> {
    return new JsonlTelemetry(path);
  }

  private write(entry: Record<string, unknown>): void {
    if (!this.path) return;
    appendFileSync(this.path, `${JSON.stringify(entry)}\n`, 'utf8');
  }

  span(name: string, attributes: Record<string, unknown> = {}): Span {
    const startedAt = Date.now();
    const attrs = { ...attributes };
    this.write({ kind: 'span.start', name, at: new Date(startedAt).toISOString(), attributes: attrs });
    return {
      setAttribute: (key, value) => {
        attrs[key] = value;
      },
      end: () => {
        this.write({
          kind: 'span.end',
          name,
          at: new Date().toISOString(),
          durationMs: Date.now() - startedAt,
          attributes: attrs,
        });
      },
    };
  }

  record(metric: string, value: number, attributes: Record<string, unknown> = {}): void {
    this.write({ kind: 'metric', metric, value, at: new Date().toISOString(), attributes });
  }
}
