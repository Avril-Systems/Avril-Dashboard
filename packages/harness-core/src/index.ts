/**
 * @avril/harness-core — núcleo puro de Avril Harness.
 *
 * Sin Next, sin Convex, sin red y sin `node:*`. Aquí viven presupuesto,
 * contexto, cierre de turno y las interfaces de los puertos. La implementación
 * de un puerto pertenece a un adaptador, no a este paquete.
 */
export * from './budget/turnBudget.ts';
export * from './budget/cost.ts';
export * from './budget/config.ts';
export * from './budget/familyBudget.ts';
export * from './context/memory.ts';
export * from './turn/turnClosing.ts';
export * from './turn/toolErrors.ts';

export type { StorePort } from './ports/store.ts';
export type { ModelPort, ModelRequest, ModelResponse, ModelToolCall, ModelToolDefinition, ProviderCapabilities } from './ports/model.ts';
export type { ToolPort, ToolDescriptor, ToolOutcome, ValidatedToolCall, ExecContext } from './ports/tool.ts';
export type { TelemetryPort, Span } from './ports/telemetry.ts';
export type { ProvenancePort } from './ports/provenance.ts';
export type { AuditPort } from './ports/audit.ts';
export type {
  ContextCandidate,
  ContextSelectionPolicy,
  ContextSelectionProviderV1,
  ContextSelectionRequestV1,
  ContextSelectionResponseV1,
  SelectedContextItem,
} from './ports/contextSelection.ts';
export {
  CONTEXT_SELECTION_PROVIDER_VERSION,
  validateContextSelectionRequest,
  validateContextSelectionResponse,
} from './ports/contextSelection.ts';
export * from './ports/types.ts';
export * from './ports/fakes.ts';
