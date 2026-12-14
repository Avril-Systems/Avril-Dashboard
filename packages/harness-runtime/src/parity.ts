/**
 * Arnés de paridad (P2): compara dos trazas JSONL (ruta actual vs kernel) por
 * eventos, tool calls, tokens y stopReason. No ejecuta nada: es el mecanismo
 * para la validación de paridad que requiere un entorno real.
 */
export type TraceLine = { type?: string; payload?: Record<string, any> };

export type ParityReport = {
  ok: boolean;
  differences: string[];
  summary: {
    events: { a: number; b: number };
    toolCalls: { a: string[]; b: string[] };
    promptTokens: { a: number; b: number };
    completionTokens: { a: number; b: number };
    stopReason: { a: string | null; b: string | null };
  };
};

function summarize(lines: TraceLine[]) {
  const toolCalls: string[] = [];
  let promptTokens = 0;
  let completionTokens = 0;
  let stopReason: string | null = null;
  for (const line of lines) {
    const payload = line.payload ?? {};
    if (line.type === 'tool.completed') {
      toolCalls.push(`${String(payload.tool ?? '?')}|${String(payload.argsHash ?? '')}`);
    }
    if (line.type === 'model.response') {
      promptTokens += Number(payload.usage?.promptTokens ?? 0);
      completionTokens += Number(payload.usage?.completionTokens ?? 0);
    }
    if (line.type === 'turn.completed') stopReason = String(payload.stopReason ?? 'final');
  }
  return { events: lines.length, toolCalls: [...toolCalls].sort(), promptTokens, completionTokens, stopReason };
}

export function compareTraces(a: TraceLine[], b: TraceLine[]): ParityReport {
  const left = summarize(a);
  const right = summarize(b);
  const differences: string[] = [];

  const setA = new Set(left.toolCalls);
  const setB = new Set(right.toolCalls);
  for (const call of setA) if (!setB.has(call)) differences.push(`tool call solo en A: ${call}`);
  for (const call of setB) if (!setA.has(call)) differences.push(`tool call solo en B: ${call}`);

  if (left.promptTokens !== right.promptTokens) {
    differences.push(`prompt tokens A=${left.promptTokens} B=${right.promptTokens}`);
  }
  if (left.completionTokens !== right.completionTokens) {
    differences.push(`completion tokens A=${left.completionTokens} B=${right.completionTokens}`);
  }
  if (left.stopReason !== right.stopReason) {
    differences.push(`stopReason A=${left.stopReason} B=${right.stopReason}`);
  }
  if (left.events === 0 || right.events === 0) {
    differences.push('una de las trazas está vacía');
  }

  return {
    ok: differences.length === 0,
    differences,
    summary: {
      events: { a: left.events, b: right.events },
      toolCalls: { a: left.toolCalls, b: right.toolCalls },
      promptTokens: { a: left.promptTokens, b: right.promptTokens },
      completionTokens: { a: left.completionTokens, b: right.completionTokens },
      stopReason: { a: left.stopReason, b: right.stopReason },
    },
  };
}

export function parseTraceJsonl(raw: string): TraceLine[] {
  return raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line) as TraceLine;
      } catch {
        return { type: 'invalid' };
      }
    });
}
