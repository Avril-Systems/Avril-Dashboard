/**
 * Comparación de motores de contexto (P6): ejecuta legacy y candidato sobre la
 * misma entrada y reporta diferencias de evidencia y coste estimado. Sirve para
 * el A/B con escenarios P0 sin llamar al modelo.
 */
import type { ContextEngine, ContextEngineInput, ContextEngineOutput } from '../../../harness-core/src/ports/index.ts';

export type ContextEngineComparison = {
  legacy: ContextEngineOutput;
  candidate: ContextEngineOutput;
  selectedIdsOnlyInCandidate: string[];
  selectedIdsOnlyInLegacy: string[];
  estimatedTokens: { legacy: number; candidate: number; delta: number };
};

function estimate(messages: Array<{ content: string }>): number {
  return messages.reduce((total, message) => total + Math.ceil(message.content.length / 4), 0);
}

export async function compareContextEngines(input: {
  legacy: ContextEngine;
  candidate: ContextEngine;
  request: ContextEngineInput;
  signal?: AbortSignal;
}): Promise<ContextEngineComparison> {
  const signal = input.signal ?? new AbortController().signal;
  const legacy = await input.legacy.assemble(input.request, signal);
  const candidate = await input.candidate.assemble(input.request, signal);
  const legacyIds = new Set(legacy.selectedIds);
  const candidateIds = new Set(candidate.selectedIds);
  const legacyTokens = estimate(legacy.messages);
  const candidateTokens = estimate(candidate.messages);
  return {
    legacy,
    candidate,
    selectedIdsOnlyInCandidate: [...candidateIds].filter((id) => !legacyIds.has(id)),
    selectedIdsOnlyInLegacy: [...legacyIds].filter((id) => !candidateIds.has(id)),
    estimatedTokens: {
      legacy: legacyTokens,
      candidate: candidateTokens,
      delta: candidateTokens - legacyTokens,
    },
  };
}
