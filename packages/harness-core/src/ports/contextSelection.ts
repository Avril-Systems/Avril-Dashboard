/**
 * Reexporta la interfaz versionada de selección de contexto.
 *
 * La fuente de verdad es `@avril/harness-contracts/contextSelection`; el kernel
 * solo depende de esta interfaz y nunca de RootRouter.
 */
export type {
  ContextCandidate,
  ContextSelectionPolicy,
  ContextSelectionProviderV1,
  ContextSelectionRequestV1,
  ContextSelectionResponseV1,
  SelectedContextItem,
} from '../../../harness-contracts/src/contextSelection.ts';
export {
  CONTEXT_SELECTION_PROVIDER_VERSION,
  validateContextSelectionRequest,
  validateContextSelectionResponse,
} from '../../../harness-contracts/src/contextSelection.ts';
