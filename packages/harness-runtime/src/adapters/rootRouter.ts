/**
 * Integración de RootRouter como infraestructura de contexto externa.
 *
 * No copia ni reimplementa su motor: llama a su SDK (`selectContext`) si está
 * instalado. Si no está, degrada explícitamente (`degraded: true`, sin items)
 * y el turno sigue sin memoria recuperada. La interfaz es la versionada
 * `ContextSelectionProviderV1`; RootRouter conserva su ciclo de vida.
 */
import type {
  ContextSelectionProviderV1,
  ContextSelectionRequestV1,
  ContextSelectionResponseV1,
} from '../../../harness-contracts/src/contextSelection.ts';
import { CONTEXT_SELECTION_PROVIDER_VERSION } from '../../../harness-contracts/src/contextSelection.ts';

export type RootRouterSelected = { id: string; combined?: number };

export type RootRouterSdk = {
  selectContext?: (params: {
    query: string;
    items: Array<{ id: string; text: string; kind?: string; timestamp?: number }>;
    tokenBudget: number;
    options?: Record<string, unknown>;
  }) => Promise<{ selected?: RootRouterSelected[] }>;
};

export type RootRouterSdkLoader = () => Promise<RootRouterSdk | null>;

async function defaultLoader(): Promise<RootRouterSdk | null> {
  try {
    // Especificador en variable: la dependencia es opcional y no se resuelve en build.
    const specifier = 'rootrouter';
    // webpackIgnore: Next no debe convertir el import en un contexto; se resuelve
    // en runtime (Node) y, si no existe el paquete, se degrada.
    const module = (await import(/* webpackIgnore: true */ specifier)) as unknown as RootRouterSdk;
    return typeof module.selectContext === 'function' ? module : null;
  } catch {
    return null;
  }
}

export function createRootRouterSelectionProvider(
  options: {
    sdk?: RootRouterSdk;
    load?: RootRouterSdkLoader;
    providerName?: string;
    providerVersion?: string;
    mmrLambda?: number;
    annThreshold?: number;
  } = {},
): ContextSelectionProviderV1 {
  const loader = options.load ?? defaultLoader;
  return {
    providerVersion: CONTEXT_SELECTION_PROVIDER_VERSION,
    async select(request: ContextSelectionRequestV1): Promise<ContextSelectionResponseV1> {
      const sdk = options.sdk ?? (await loader());
      if (!sdk || typeof sdk.selectContext !== 'function') {
        return {
          providerVersion: CONTEXT_SELECTION_PROVIDER_VERSION,
          selected: [],
          provider: { name: options.providerName ?? 'rootrouter', version: 'unavailable' },
          degraded: true,
        };
      }
      const selectionOptions: Record<string, unknown> = {};
      if (options.mmrLambda !== undefined) selectionOptions.mmrLambda = options.mmrLambda;
      if (options.annThreshold !== undefined) selectionOptions.annThreshold = options.annThreshold;
      if (request.policy?.mmrLambda !== undefined) selectionOptions.mmrLambda = request.policy.mmrLambda;
      if (request.policy?.recencyBoost !== undefined) selectionOptions.recencyBoost = request.policy.recencyBoost ? 1 : 0;
      if (request.policy?.annThreshold !== undefined) selectionOptions.annThreshold = request.policy.annThreshold;

      const result = await sdk.selectContext({
        query: request.query,
        items: request.candidates.map((candidate) => ({
          id: candidate.id,
          text: candidate.text,
          kind: candidate.kind,
          ...(candidate.timestamp ? { timestamp: Date.parse(candidate.timestamp) } : {}),
        })),
        tokenBudget: request.tokenBudget,
        options: selectionOptions,
      });
      const selected = (result.selected ?? [])
        .filter((item) => typeof item?.id === 'string')
        .map((item) => ({ id: item.id, score: typeof item.combined === 'number' ? item.combined : 0 }));
      return {
        providerVersion: CONTEXT_SELECTION_PROVIDER_VERSION,
        selected,
        provider: {
          name: options.providerName ?? 'rootrouter',
          version: options.providerVersion ?? 'sdk',
        },
        degraded: selected.length < Math.min(request.maxItems, request.candidates.length),
      };
    },
  };
}
