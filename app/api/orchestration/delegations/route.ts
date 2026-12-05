import { NextResponse } from 'next/server';
import { readSession } from '@/src/lib/sessionAuth';
import { getOrchestrationSession } from '@/src/lib/convexServer';
import { listAgentDelegations } from '@/src/lib/delegationServer';

export async function GET(req: Request) {
  const session = readSession(req);
  if (!session?.organizationId) {
    return NextResponse.json({ ok: false, error: { code: 'UNAUTHORIZED', message: 'Requiere organización.' } }, { status: 401 });
  }
  const sessionId = new URL(req.url).searchParams.get('sessionId')?.trim();
  if (!sessionId) {
    return NextResponse.json({ ok: false, error: { code: 'BAD_REQUEST', message: 'sessionId es obligatorio.' } }, { status: 400 });
  }
  try {
    const record = await getOrchestrationSession({ sessionId });
    if (!record || String((record as any).organizationId) !== session.organizationId) {
      return NextResponse.json({ ok: false, error: { code: 'FORBIDDEN', message: 'La sesión no pertenece a la organización.' } }, { status: 403 });
    }
    const delegations = await listAgentDelegations({ sessionId, limit: 30 });
    return NextResponse.json({ ok: true, delegations });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: { code: 'DELEGATIONS_FAILED', message: error instanceof Error ? error.message : 'No se pudieron leer las delegaciones.' } },
      { status: 500 },
    );
  }
}
