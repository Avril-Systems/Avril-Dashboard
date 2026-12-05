import { NextResponse } from 'next/server';
import { runAgentTurn } from '@/src/modules/agents/runAgentTurn';
import { createSessionToken } from '@/src/lib/sessionAuth';
import {
  completeAgentDelegation,
  getAgentDelegation,
  getAgentDelegationForRunner,
  markAgentDelegationRunning,
  markParentResumed,
} from '@/src/lib/delegationServer';
import { getAgentMission, settleAgentMissionDelegation } from '@/src/lib/missionServer';
import { getLatestAgentCheckpoint } from '@/src/lib/checkpointServer';
import { getOrCreateDelegationChat, updateOrchestrationAgentStatus } from '@/src/lib/convexServer';

export const maxDuration = 600;

function requireRunnerSecret(req: Request): boolean {
  const expected = process.env.DELEGATION_RUNNER_SECRET || process.env.CONVEX_SERVER_SECRET || '';
  return Boolean(expected) && req.headers.get('x-delegation-secret') === expected;
}

function childMessage(objective: string, capsule: unknown): string {
  return [
    '[Sistema · delegación agéntica P3.0]',
    'El orquestador te delegó un run independiente. Tenés tu propia memoria, tools, presupuesto y checkpoint.',
    'Este es un run NUEVO: ignorá tool calls y candidatos de delegaciones anteriores; usá exclusivamente el objetivo y la cápsula de este run.',
    '',
    `Objetivo: ${objective}`,
    '',
    'Contexto explícito (no es el historial privado del orquestador):',
    typeof capsule === 'string' ? capsule : JSON.stringify(capsule ?? {}, null, 2).slice(0, 8_000),
    '',
    'Instrucciones:',
    '- Trabajá con tus tools reales; no inventes resultados.',
    '- Si corresponde, registrá candidatos/resultados verificables en Avril Data.',
    '- No delegues a otro agente: la profundidad máxima es un salto.',
    '- Al terminar, devolvé un resumen verificable con referencias (activityIds, registros, URLs).',
  ].join('\n');
}

function resumeMessage(args: {
  delegationId: string;
  childAgentKey: string;
  status: string;
  summary: string;
  toolCalls: unknown;
}): string {
  return [
    '[Sistema · delegación completada]',
    `La delegación ${args.delegationId} de @${args.childAgentKey} terminó con estado ${args.status}.`,
    '',
    'Resultado verificado del especialista:',
    args.summary.slice(0, 6_000),
    '',
    `Tool calls: ${JSON.stringify(args.toolCalls ?? []).slice(0, 4_000)}`,
    '',
    'Sintetizá el resultado para el usuario. Si falta algo, decilo con claridad. No inventes datos ni repitas lecturas que ya estén referenciadas.',
  ].join('\n');
}

async function internalTurn(args: {
  sessionId: string;
  agentKey: string;
  message: string;
  actorAddress: string;
  organizationId: string;
  delegationBudgetTokens?: number;
  missionId?: string;
  delegationId?: string;
}): Promise<{ status: number; body: any }> {
  const token = createSessionToken(args.actorAddress, {
    organizationId: args.organizationId,
    role: 'operator',
    authProvider: 'injected',
  });
  if (!token) throw new Error('session_token_failed');
  const req = new Request('http://internal/api/chat/respond', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      cookie: `ad_session=${encodeURIComponent(token)}`,
    },
    body: JSON.stringify({
      sessionId: args.sessionId,
      agentKey: args.agentKey,
      message: args.message,
      ...(args.delegationBudgetTokens ? { delegationBudgetTokens: args.delegationBudgetTokens } : {}),
      ...(args.missionId ? { missionId: args.missionId } : {}),
      ...(args.delegationId ? { delegationId: args.delegationId } : {}),
    }),
  });
  const res = await runAgentTurn(req);
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

export async function POST(req: Request) {
  if (!requireRunnerSecret(req)) {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  }
  let body: { delegationId?: string };
  try {
    body = (await req.json()) as { delegationId?: string };
  } catch {
    return NextResponse.json({ ok: false, error: 'invalid_json' }, { status: 400 });
  }
  const delegationId = body.delegationId?.trim();
  if (!delegationId) return NextResponse.json({ ok: false, error: 'missing_delegation_id' }, { status: 400 });

  const delegation = await getAgentDelegationForRunner(delegationId);
  if (!delegation) return NextResponse.json({ ok: false, error: 'delegation_not_found' }, { status: 404 });
  if (delegation.status === 'cancelled' || delegation.cancelRequestedAt) {
    if (delegation.status !== 'cancelled') {
      await completeAgentDelegation({ delegationId, status: 'cancelled', error: 'cancel_requested' }).catch(() => {});
    }
    if (delegation.missionId) {
      await settleAgentMissionDelegation({ delegationId }).catch(() => {});
    }
    return NextResponse.json({ ok: true, status: 'cancelled' });
  }

  // P3.2: el contexto del run es propio de la delegación (no el chat humano).
  // Se crea/recupera ANTES del turno para que childChatId quede observable
  // aunque el turno falle o el proceso se interrumpa.
  const runChat = await getOrCreateDelegationChat({
    sessionId: delegation.sessionId,
    agentKey: delegation.childAgentKey,
    delegationId,
  });
  await markAgentDelegationRunning({ delegationId, childChatId: runChat.chatId });
  await updateOrchestrationAgentStatus({
    sessionId: delegation.sessionId,
    agentKey: delegation.childAgentKey,
    status: 'working',
  }).catch(() => {});

  try {
    const child = await internalTurn({
      sessionId: delegation.sessionId,
      agentKey: delegation.childAgentKey,
      message: childMessage(delegation.objective, delegation.capsule),
      actorAddress: delegation.actorAddress,
      organizationId: delegation.organizationId,
      delegationBudgetTokens: delegation.childBudgetTokens,
      ...(delegation.missionId ? { missionId: delegation.missionId } : {}),
      delegationId: delegationId,
    });

    await updateOrchestrationAgentStatus({
      sessionId: delegation.sessionId,
      agentKey: delegation.childAgentKey,
      status: 'idle',
    }).catch(() => {});
    const current = await getAgentDelegation(delegationId);
    if (current?.cancelRequestedAt) {
      await completeAgentDelegation({ delegationId, status: 'cancelled', error: 'cancel_requested' });
      if (delegation.missionId) {
        await settleAgentMissionDelegation({ delegationId }).catch(() => {});
      }
      return NextResponse.json({ ok: true, status: 'cancelled' });
    }

    const childChatId = current?.childChatId ?? runChat.chatId;
    const checkpoint = childChatId
      ? await getLatestAgentCheckpoint({ chatId: childChatId }).catch(() => null)
      : null;

    const budget = child.body?.meta?.budget ?? {};
    const reply = String(child.body?.reply ?? '').trim();
    const ok = child.status === 200 && Boolean(reply);
    const status = ok ? 'completed' : 'failed';
    const summary = reply || `El especialista terminó con HTTP ${child.status}.`;
    const result = {
      summary: summary.slice(0, 8_000),
      text: summary.slice(0, 16_000),
      toolCalls: child.body?.toolCalls ?? [],
      childChatId,
      checkpointId: checkpoint?._id ?? null,
      budget,
    };

    await completeAgentDelegation({
      delegationId,
      status,
      ...(childChatId ? { childChatId } : {}),
      ...(checkpoint?._id ? { checkpointId: checkpoint._id } : {}),
      result,
      ...(ok ? {} : { error: `child_turn_${child.status}` }),
      inputTokens: Number(budget.inputTokens ?? 0),
      outputTokens: Number(budget.outputTokens ?? 0),
      costUsd: Number(budget.costUsd ?? 0),
      calls: Number(budget.calls ?? 0),
    });

    // Libera la reserva y liquida el consumo real una sola vez.
    if (delegation.missionId) {
      await settleAgentMissionDelegation({
        delegationId,
        fallbackInputTokens: Number(budget.inputTokens ?? 0),
        fallbackOutputTokens: Number(budget.outputTokens ?? 0),
        fallbackCostUsd: Number(budget.costUsd ?? 0),
      }).catch((error) => {
        console.warn(`[delegation] settle mission failed for ${delegationId}:`, error instanceof Error ? error.message : String(error));
      });
    }

    // Reanudación reactiva: el padre sintetiza el resultado sin polling humano.
    const currentMission = delegation.missionId ? await getAgentMission(delegation.missionId).catch(() => null) : null;
    const missionAllowsResume = !currentMission || currentMission.status === 'active';
    let parent: { status: number; body: any } | null = null;
    let parentError: string | null = null;
    for (let attempt = 1; missionAllowsResume && attempt <= 2; attempt += 1) {
      try {
        parent = await internalTurn({
          sessionId: delegation.sessionId,
          agentKey: delegation.parentAgentKey,
          message: resumeMessage({
            delegationId,
            childAgentKey: delegation.childAgentKey,
            status,
            summary,
            toolCalls: child.body?.toolCalls ?? [],
          }),
          actorAddress: delegation.actorAddress,
          organizationId: delegation.organizationId,
          ...(delegation.missionId ? { missionId: delegation.missionId } : {}),
        });
        if (parent.status === 200) break;
        parentError = `parent_turn_${parent.status}:${String(parent.body?.error?.message ?? '').slice(0, 200)}`;
      } catch (error) {
        parentError = error instanceof Error ? error.message : String(error);
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    if (parent?.status === 200) {
      await markParentResumed(delegationId).catch(() => {});
    } else {
      console.warn(`[delegation] parent resume failed for ${delegationId}: ${parentError ?? 'unknown'}`);
      // El resultado ya está guardado; el padre puede consultarlo con la tool.
    }

    return NextResponse.json({ ok: true, status, delegationId, childChatId, checkpointId: checkpoint?._id ?? null });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await completeAgentDelegation({ delegationId, status: 'failed', error: message.slice(0, 2_000) }).catch(() => {});
    if (delegation.missionId) {
      await settleAgentMissionDelegation({ delegationId }).catch(() => {});
    }
    return NextResponse.json({ ok: false, error: message.slice(0, 300) }, { status: 500 });
  }
}
