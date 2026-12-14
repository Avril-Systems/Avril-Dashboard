/**
 * Indicadores de actividad del CLI (stderr). Reutiliza eventos del kernel; no
 * duplica lógica de runtime. En TTY actualiza la línea de espera en sitio; en
 * modo no interactivo imprime líneas estables (testeable).
 */
export type ActivitySink = { write: (text: string) => void; tty?: boolean; now?: () => number };

export type ActivityReporter = {
  context(info: { estimatedPromptTokens: number; memoryItems?: number; messageCount: number; toolCount: number }): void;
  modelStart(info: { provider: string; model: string }): void;
  modelEnd(info: { promptTokens: number; completionTokens: number; toolCalls: number }): void;
  tool(info: { tool: string; ok: boolean }): void;
  persisted(): void;
  done(info: { elapsedMs: number; steps: number; inputTokens: number; outputTokens: number; costUsd: number }): void;
  fail(info: { code: string; message: string }): void;
  stop(): void;
};

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)}s`;

export function createActivityReporter(sink: ActivitySink): ActivityReporter {
  const now = sink.now ?? Date.now;
  let timer: ReturnType<typeof setInterval> | null = null;
  let startedAt = 0;
  let waiting: { provider: string; model: string } | null = null;

  const clearWaiting = () => {
    if (timer) clearInterval(timer);
    timer = null;
    waiting = null;
    if (sink.tty) sink.write('\r\x1b[2K');
  };

  return {
    context(info) {
      const memory = info.memoryItems ?? 0;
      sink.write(
        `· contexto: ${memory} recuerdo(s) seleccionado(s) · ~${info.estimatedPromptTokens} tok ensamblados (${info.messageCount} msg, ${info.toolCount} tools)`,
      );
    },
    modelStart(info) {
      startedAt = now();
      waiting = info;
      if (sink.tty) {
        sink.write(`… esperando inferencia (${info.provider}/${info.model})`);
        timer = setInterval(() => {
          if (!waiting) return;
          sink.write(`\r\x1b[2K… esperando inferencia (${waiting.provider}/${waiting.model}) ${seconds(now() - startedAt)}`);
        }, 150);
        if (typeof timer.unref === 'function') timer.unref();
      } else {
        sink.write(`· esperando inferencia: ${info.provider}/${info.model}…`);
      }
    },
    modelEnd(info) {
      const elapsed = waiting ? now() - startedAt : 0;
      clearWaiting();
      sink.write(
        `✓ inferencia ${seconds(elapsed)} · ${info.promptTokens} tok in / ${info.completionTokens} tok out${info.toolCalls ? ` · ${info.toolCalls} tool call(s)` : ''}`,
      );
    },
    tool(info) {
      sink.write(`· tool ${info.tool}: ${info.ok ? 'ok' : 'error'}`);
    },
    persisted() {
      sink.write('✓ resultado persistido');
    },
    done(info) {
      const cost = info.costUsd > 0 ? ` · $${info.costUsd.toFixed(4)}` : '';
      sink.write(
        `⏱ total ${seconds(info.elapsedMs)} · ${info.steps} paso(s) · ${info.inputTokens} tok in / ${info.outputTokens} tok out${cost}`,
      );
    },
    fail(info) {
      clearWaiting();
      sink.write(`✗ ${info.code}: ${info.message}`);
    },
    stop() {
      clearWaiting();
    },
  };
}
