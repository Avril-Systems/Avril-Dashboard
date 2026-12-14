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
import { runKernelTurn } from '@/src/lib/harness/runKernelTurn';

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
    missionId?: string;
    budgetTokens?: number;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
  }
  if (!body.message || !body.sessionId || !body.agentKey) {
    return NextResponse.json({ error: 'message_session_agent_required' }, { status: 400 });
  }

  const outcome = await runKernelTurn({
    organizationId: org.organizationId,
    sessionId: body.sessionId,
    agentKey: body.agentKey,
    message: body.message,
    actorId: org.address,
    actorRole: org.role,
    tools: Array.isArray(body.tools) ? body.tools : [],
    maxSteps: body.maxSteps,
    missionId: body.missionId,
    budgetTokens: body.budgetTokens,
  });
  if (!outcome.ok) {
    return NextResponse.json(
      { error: outcome.code, message: outcome.error, missing: outcome.missing },
      { status: outcome.status },
    );
  }
  return NextResponse.json(
    { turnId: outcome.turnId, events: outcome.events, result: outcome.result },
    { status: 200 },
  );
}
