/**
 * Composición de dependencias del kernel para hosts (API/CLI/daemon).
 * Garantiza que provenance, auditoría y telemetría viajen SIEMPRE con el turno;
 * los stores concretos pueden sustituirse (p. ej. persistentes en CLI).
 */
import { InMemoryAudit, InMemoryProvenance, InMemoryTelemetry } from '../../harness-core/src/index.ts';
import type {
  AuditPort,
  ContextEngine,
  ContextSelectionProviderV1,
  ModelPort,
  ProvenancePort,
  StorePort,
  TelemetryPort,
  ToolPort,
} from '../../harness-core/src/ports/index.ts';
import type { HarnessDeps } from './kernel.ts';

export type HarnessComposition = HarnessDeps & {
  provenance: ProvenancePort;
  audit: AuditPort;
  telemetry: TelemetryPort;
};

export function createHarnessComposition(input: {
  store: StorePort;
  model: ModelPort;
  tools: ToolPort;
  contextEngine?: ContextEngine;
  contextSelection?: ContextSelectionProviderV1 | null;
  provenance?: ProvenancePort;
  audit?: AuditPort;
  telemetry?: TelemetryPort;
  metacognition?: HarnessDeps['metacognition'];
  graphCandidates?: HarnessDeps['graphCandidates'];
}): HarnessComposition {
  return {
    store: input.store,
    model: input.model,
    tools: input.tools,
    contextEngine: input.contextEngine,
    contextSelection: input.contextSelection ?? null,
    provenance: input.provenance ?? new InMemoryProvenance(),
    audit: input.audit ?? new InMemoryAudit(),
    telemetry: input.telemetry ?? new InMemoryTelemetry(),
    metacognition: input.metacognition,
    graphCandidates: input.graphCandidates,
  };
}
