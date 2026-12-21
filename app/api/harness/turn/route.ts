/**
 * Puente del kernel de Avril Harness con la autenticación y los adaptadores
 * reales del Dashboard. Lo consumen el flag HARNESS_KERNEL de /api/chat/respond
 * y el CLI conectado (token + wallet + organización autorizada).
 */
import { NextResponse } from 'next/server';
import { hitRateLimit, requireDashboardToken } from '@/src/lib/apiSecurity';
import { readActiveOrg } from '@/src/lib/orgSession';
import { listMyOrganizations } from '@/src/lib/organizationsServer';
import { runKernelTurn, type KernelTurnOutcome } from '@/src/lib/harness/runKernelTurn';

export const maxDuration = 300;

type TurnBody = {
  message?: string;
  sessionId?: string;
  agentKey?: string;
  tools?: string[];
  maxSteps?: number;
  missionId?: string;
  budgetTokens?: number;
  organizationId?: string;
  wallet?: string;
  stream?: boolean;
};

function isLegacyDashboardToken(req: Request): boolean {
  const expected = process.env.DASHBOARD_APP_TOKEN;
  const incoming = req.headers.get('x-dashboard-token');
  return Boolean(expected && incoming && incoming === expected);
}

export async function POST(req: Request): Promise<Response> {
  if (!requireDashboardToken(req)) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  let body: TurnBody;
  try {
    body = (await req.json()) as TurnBody;
  } catch {
    return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
  }
  if (!body.message || !body.sessionId) {
    return NextResponse.json({ error: 'message_session_required' }, { status: 400 });
  }

  // Sesión web (cookie) o CLI: token de app + wallet miembro de la organización.
  let org = readActiveOrg(req);
  if (!org) {
    if (!isLegacyDashboardToken(req)) {
      return NextResponse.json({ error: 'organization_required' }, { status: 400 });
    }
    if (!body.organizationId || !body.wallet) {
      return NextResponse.json({ error: 'organization_wallet_required' }, { status: 400 });
    }
    let memberships;
    try {
      memberships = await listMyOrganizations(body.wallet);
    } catch {
      return NextResponse.json({ error: 'organization_forbidden' }, { status: 403 });
    }
    const membership = memberships.find((row) => row.organizationId === body.organizationId);
    if (!membership) {
      return NextResponse.json({ error: 'organization_forbidden' }, { status: 403 });
    }
    org = { address: body.wallet, organizationId: membership.organizationId, role: membership.role };
  } else if (body.organizationId && body.organizationId !== org.organizationId) {
    return NextResponse.json({ error: 'organization_forbidden' }, { status: 403 });
  }

  // Límite best-effort por instancia; el Dashboard ya usa el mismo helper.
  if (hitRateLimit(`harness-turn:${org.organizationId}:${org.address.toLowerCase()}`, 60)) {
    return NextResponse.json({ error: 'rate_limited' }, { status: 429 });
  }

  const run = (onEvent?: (event: unknown) => void) =>
    runKernelTurn({
      organizationId: org!.organizationId,
      sessionId: body.sessionId!,
      agentKey: body.agentKey,
      message: body.message!,
      actorId: org!.address,
      actorRole: org!.role,
      tools: Array.isArray(body.tools) ? body.tools : undefined,
      maxSteps: body.maxSteps,
      missionId: body.missionId,
      budgetTokens: body.budgetTokens,
      onEvent,
    });

  if (!body.stream) {
    const outcome = await run();
    if (!outcome.ok) {
      return NextResponse.json(
        { error: outcome.code, message: outcome.error, missing: outcome.missing },
        { status: outcome.status },
      );
    }
    return NextResponse.json(
      { turnId: outcome.turnId, agentKey: outcome.agentKey, events: outcome.events, result: outcome.result },
      { status: 200 },
    );
  }

  // Streaming NDJSON/SSE: cada evento del kernel se reenvía en cuanto ocurre.
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const send = (value: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(value)}\n\n`));
        } catch {
          closed = true;
        }
      };
      void (async () => {
        try {
          const outcome = await run((event) => send(event));
          send({ type: 'outcome', outcome });
        } catch (error) {
          const outcome: KernelTurnOutcome = {
            ok: false,
            code: 'AGENT_RUNTIME_FAILED',
            status: 500,
            error: error instanceof Error ? error.message : String(error),
          };
          send({ type: 'outcome', outcome });
        } finally {
          if (!closed) {
            try {
              controller.close();
            } catch {
              // el cliente cerró el stream
            }
          }
        }
      })();
    },
  });

  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    },
  });
}
