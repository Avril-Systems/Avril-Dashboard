/**
 * Puente de paridad del kernel (P2): expone el turno del nuevo runtime con la
 * autenticación de la app y los adaptadores reales de Convex y tools.
 *
 * Aditivo: no sustituye a `/api/chat/respond`. Sirve para comparar
 * comportamiento en un entorno aislado antes de activar el flag que delegue
 * la ruta actual en el kernel.
 */
import { NextResponse } from 'next/server';
import { requireDashboardToken } from '@/src/lib/apiSecurity';
import { readActiveOrg } from '@/src/lib/orgSession';
import { resolveAutoInferenceConfig } from '@/src/lib/inference';
import { getConvexHarnessStore } from '@/src/lib/harness/convexStoreAdapter';
import { getAgentToolPort } from '@/src/lib/harness/agentToolPort';
import { runTurn } from '../../../../packages/harness-runtime/src/kernel.ts';
import { createOpenAICompatibleModel } from '../../../../packages/harness-runtime/src/models/openaiCompatible.ts';

export const maxDuration = 300;

export async function POST(req: Request): Promise<NextResponse> {
  if (!requireDashboardToken(req)) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  const org = readActiveOrg(req);
  if (!org) {
    return NextResponse.json({ error: 'organization_required' }, { status: 400 });
  }

  let body: {
    message?: string;
    sessionId?: string;
    agentKey?: string;
    tools?: string[];
    maxSteps?: number;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
  }
  if (!body.message || !body.sessionId || !body.agentKey) {
    return NextResponse.json({ error: 'message_session_agent_required' }, { status: 400 });
  }

  const resolved = resolveAutoInferenceConfig();
  if (!resolved.ok) {
    return NextResponse.json({ error: 'inference_not_configured', missing: resolved.missing }, { status: 503 });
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
        scope: {
          organizationId: org.organizationId,
          sessionId: body.sessionId,
          agentKey: body.agentKey,
        },
        actor: { id: org.address, kind: 'human', role: org.role },
        agentKey: body.agentKey,
        input: { kind: 'message', text: body.message },
        budget: { turnInputBudgetTokens: 48_000 },
        idempotencyKey: turnId,
        mode: 'operation',
        model: { provider: resolved.provider, model: resolved.config.model },
        tools: Array.isArray(body.tools) ? body.tools : [],
        maxSteps: body.maxSteps,
      },
      { store, model, tools },
    )) {
      events.push(event);
    }
  } catch (error) {
    return NextResponse.json(
      { error: 'turn_failed', message: error instanceof Error ? error.message : String(error), events },
      { status: 500 },
    );
  }

  const completed = events.find(
    (event): event is { type: 'turn.completed'; result: unknown } =>
      (event as { type?: string }).type === 'turn.completed',
  );
  return NextResponse.json({ turnId, events, result: completed?.result ?? null }, { status: 200 });
}
