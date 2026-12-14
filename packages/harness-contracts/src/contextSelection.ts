/**
 * Interfaz versionada para la selección de contexto.
 *
 * RootRouter es infraestructura independiente: este contrato define QUÉ
 * necesita Avril, no CÓMO lo resuelve el proveedor. No importa tipos de
 * RootRouter ni asume su modelo de datos.
 *
 * Versionado: el proveedor declara `providerVersion`; una discrepancia es un
 * error de compatibilidad, no una degradación silenciosa.
 */
import type { Scope } from './scope.ts';

export const CONTEXT_SELECTION_PROVIDER_VERSION = '1.0.0' as const;
export type ContextSelectionProviderVersion = typeof CONTEXT_SELECTION_PROVIDER_VERSION;

export type ContextCandidate = {
  id: string;
  /** Texto que el proveedor puede usar para ranking. */
  text: string;
  kind: string;
  timestamp?: string | null;
  /** Hash del contenido, para que el proveedor no necesite el original. */
  contentHash?: string | null;
};

export type ContextSelectionPolicy = {
  /** Desactiva el prefiltro ANN del proveedor (rompe recall en historiales largos). */
  annThreshold?: number;
  mmrLambda?: number;
  recencyBoost?: boolean;
  /** Rutas/etiquetas preferidas, si el proveedor las soporta. */
  pathPrefix?: string[];
};

export type ContextSelectionRequestV1 = {
  providerVersion: ContextSelectionProviderVersion;
  scope: Scope;
  query: string;
  candidates: ContextCandidate[];
  tokenBudget: number;
  maxItems: number;
  policy?: ContextSelectionPolicy;
};

export type SelectedContextItem = {
  id: string;
  score: number;
  tokens?: number | null;
};

export type ContextSelectionResponseV1 = {
  providerVersion: ContextSelectionProviderVersion;
  selected: SelectedContextItem[];
  provider: {
    name: string;
    version: string;
    /** Id de traza del proveedor, si lo expone. */
    traceId?: string | null;
  };
  /** true cuando el proveedor devolvió menos de lo pedido por límites propios. */
  degraded: boolean;
};

export interface ContextSelectionProviderV1 {
  readonly providerVersion: ContextSelectionProviderVersion;
  select(
    request: ContextSelectionRequestV1,
    signal?: AbortSignal,
  ): Promise<ContextSelectionResponseV1>;
}

export function validateContextSelectionRequest(request: ContextSelectionRequestV1): string[] {
  const errors: string[] = [];
  if (request?.providerVersion !== CONTEXT_SELECTION_PROVIDER_VERSION) {
    errors.push(`providerVersion incompatible (${request?.providerVersion})`);
  }
  if (!request?.scope?.organizationId) errors.push('scope.organizationId requerido');
  if (!request?.query) errors.push('query requerida');
  if (!Array.isArray(request?.candidates)) errors.push('candidates debe ser un array');
  if (!(request?.tokenBudget > 0)) errors.push('tokenBudget debe ser > 0');
  if (!(request?.maxItems > 0)) errors.push('maxItems debe ser > 0');
  return errors;
}

export function validateContextSelectionResponse(
  request: ContextSelectionRequestV1,
  response: ContextSelectionResponseV1,
): string[] {
  const errors: string[] = [];
  if (response?.providerVersion !== CONTEXT_SELECTION_PROVIDER_VERSION) {
    errors.push(`respuesta con providerVersion incompatible (${response?.providerVersion})`);
  }
  if (!response?.provider?.name || !response?.provider?.version) {
    errors.push('respuesta sin identidad de proveedor');
  }
  if (!Array.isArray(response?.selected)) errors.push('selected debe ser un array');
  if (response?.selected?.length > request.maxItems) {
    errors.push('el proveedor devolvió más items que maxItems');
  }
  const allowed = new Set(request.candidates.map((candidate) => candidate.id));
  for (const item of response?.selected ?? []) {
    if (!allowed.has(item.id)) errors.push(`item seleccionado fuera del conjunto: ${item.id}`);
    if (typeof item.score !== 'number' || !Number.isFinite(item.score)) {
      errors.push(`score inválido en ${item.id}`);
    }
  }
  return errors;
}
