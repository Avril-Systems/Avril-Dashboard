/**
 * Ejecución del turno por el kernel nuevo con los adaptadores reales.
 *
 * Compartido por el puente `/api/harness/turn` y por el flag `HARNESS_KERNEL`
 * de `/api/chat/respond`. No reemplaza el camino actual: solo se usa cuando el
 * flag está activo (default off).
 */
import { resolveAutoInferenceConfig } from '../inference.ts';
import { getConvexHarnessStore } from './convexStoreAdapter.ts';
import { getAgentToolPort } from './agentToolPort.ts';
import { runTurn, type TurnResult } from '../../../packages/harness-runtime/src/kernel.ts';
import { createOpenAICompatibleModel } from '../../../packages/harness-runtime/src/models/openaiCompatible.ts';
import { createRootRouterSelectionProvider } from '../../../packages/harness-runtime/src/adapters/rootRouter.ts';
import { createHarnessComposition } from '../../../packages/harness-runtime/src/composition.ts';
import { createSelectionContextEngine } from '../../../packages/harness-runtime/src/context/engines.ts';
import { resolveKernelBudgetTokens } from '../../../packages/harness-runtime/src/budgetMap.ts';

export type KernelTurnInput = {
  organizationId: string;
  sessionId: string;
  agentKey: string;
  message: string;
  actorId: string;
  actorRole: string;
  tools?: string[];
  maxSteps?: number;
  missionId?: string;
  budgetTokens?: number;
};

export { resolveKernelBudgetTokens };

export type KernelTurnOutcome =
  | { ok: true; turnId: string; result: TurnResult; events: unknown[] }
  | { ok: false; code: string; status: number; error: string; missing?: string[] };

export async function runKernelTurn(input: KernelTurnInput): Promise<KernelTurnOutcome> {
  const resolved = resolveAutoInferenceConfig();
  if (!resolved.ok) {
    return {
      ok: false,
      code: 'INFERENCE_CONFIG_MISSING',
      status: 503,
      error: 'Inferencia no configurada para el kernel.',
      missing: resolved.missing,
    };
  }
  const model = createOpenAICompatibleModel({
    baseUrl: resolved.config.baseUrl,
    apiKey: resolved.config.apiKey,
  });
  const store = getConvexHarnessStore();
  const tools = getAgentToolPort();
  const turnId = `harness_${Date.now().toString(36)}`;
  const events: unknown[] = [];
  try {
    for await (const event of runTurn(
      {
        turnId,
        scope: { organizationId: input.organizationId, sessionId: input.sessionId, agentKey: input.agentKey },
        actor: { id: input.actorId, kind: 'human', role: input.actorRole },
        agentKey: input.agentKey,
        input: { kind: 'message', text: input.message },
        budget: { turnInputBudgetTokens: resolveKernelBudgetTokens(input) },
        ...(input.missionId ? { missionId: input.missionId } : {}),
        idempotencyKey: turnId,
        mode: 'operation',
        model: { provider: resolved.provider, model: resolved.config.model },
        tools: input.tools ?? [],
        maxSteps: input.maxSteps,
      },
      createHarnessComposition({
        store,
        model,
        tools,
        contextEngine: createSelectionContextEngine(),
        contextSelection: createRootRouterSelectionProvider(),
      }),
    )) {
      events.push(event);
    }
  } catch (error) {
    return {
      ok: false,
      code: 'AGENT_RUNTIME_FAILED',
      status: 500,
      error: error instanceof Error ? error.message : String(error),
    };
  }
  const completed = events.find(
    (event): event is { type: 'turn.completed'; result: TurnResult } =>
      (event as { type?: string }).type === 'turn.completed',
  );
  if (!completed) {
    return { ok: false, code: 'AGENT_RUNTIME_FAILED', status: 500, error: 'El kernel no emitió turn.completed.' };
  }
  return { ok: true, turnId, result: completed.result, events };
}
