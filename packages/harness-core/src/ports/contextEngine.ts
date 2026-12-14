/**
 * ContextEngine — interfaz de ensamblado de contexto.
 *
 * Permite comparar motores (legacy vs recuperación v2) sin cambiar el kernel.
 * El motor recibe el historial y, si existe, un proveedor de selección
 * (RootRouter) y decide qué entra en la ventana.
 */
import type { ContextComponents, Scope } from '../../../harness-contracts/src/index.ts';
import type { ContextSelectionProviderV1 } from './contextSelection.ts';
import type { ModelMessage } from './model.ts';
import type { MessageRow } from './types.ts';

export type ContextEngineInput = {
  system: string;
  history: MessageRow[];
  /** Ventana histórica anterior a `history`, para recuperación selectiva. */
  historical?: MessageRow[];
  /** Candidatos de grafos (dominio/conocimiento/topología/interacción). */
  graphCandidates?: Array<{ id: string; text: string; kind: string; timestamp?: string }>;
  userText: string;
  scope: Scope;
  provider?: ContextSelectionProviderV1 | null;
  tokenBudget?: number;
  maxItems?: number;
};

export type ContextEngineOutput = {
  messages: ModelMessage[];
  breakdown: ContextComponents;
  selectedIds: string[];
  degraded: boolean;
};

export interface ContextEngine {
  assemble(input: ContextEngineInput, signal: AbortSignal): Promise<ContextEngineOutput>;
}
