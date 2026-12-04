import { NextResponse } from 'next/server';
import { getClientIp, hitRateLimit, rejectLargePayload, requireDashboardToken } from '@/src/lib/apiSecurity';
import { orgRequiredResponse, readActiveOrg } from '@/src/lib/orgSession';
import { readSession } from '@/src/lib/sessionAuth';
import {
  cancelAgentToolProposal,
  claimAgentToolProposal,
  createAgentToolProposal,
  finishAgentToolProposal,
  getAgentChat,
  getDefaultOrganizationId,
  getOrCreateAgentChat,
  getMetacognitionLessons,
  getOrchestrationSession,
  getSessionIntentions,
  listAgentToolCalls,
  listChats,
  listOrchestrationAgents,
  listRecentMessages,
  recordAgentToolCall,
  sendMessage,
  sendAgentMessage,
  upsertChatIgnitionDraft,
} from '@/src/lib/convexServer';
import { formatBridgeFetchError, resolveOpenClawBridgeUrl } from '@/src/lib/openclawBridgeEnv';
import {
  callOpenAICompatible,
  hasInferenceConfig,
  inferenceTemperature,
  readInferenceConfig,
} from '@/src/lib/inference';
import {
  augmentUserMessageForModel,
  buildAvrilUnifiedSystemPrompt,
} from '@/src/modules/avril/buildAvrilSystemPrompt';
import {
  augmentAgentMessageForModel,
  buildAgentSystemPrompt,
  buildExternalAgentSystemPrompt,
  buildIntentionReminder,
} from '@/src/modules/agents/buildAgentSystemPrompt';
import type {
  AgentPromptCapability,
  AgentPromptInternalMessage,
  AgentPromptToolCall,
} from '@/src/modules/agents/buildAgentSystemPrompt';
import { resolveAgentIdentity, resolveExternalSeatRef } from '@/src/modules/agents/agentPersonas';
import type { ResolvedAgentIdentity } from '@/src/modules/agents/agentPersonas';
import { callAgentRouter } from '@/src/lib/agentRouter';
import { listSessionExtensions } from '@/src/lib/swarmyServer';
import {
  getAgentTool,
  isToolAllowedForAgent,
  toolsForAgent,
} from '@/src/modules/agents/toolCatalog';
import { isActivityForHarness } from '@/convex/lib/harnessActivities';
import { buildTurnMeta } from '@/src/modules/agents/turnMeta';
import { selectRelevantLessons } from '@/src/modules/metacognition/lessons';
import type { AgentToolDef } from '@/src/modules/agents/toolCatalog';
import { describeToolProposal, parseToolCall, stripToolBlocks } from '@/src/modules/agents/toolProtocol';
import {
  executeAgentTool,
  executeConfirmedAgentTool,
  summarizeConfirmedToolOutcome,
  summarizeToolOutcome,
} from '@/src/modules/agents/executeAgentTool';
import type { ToolCall } from '@/src/modules/agents/toolProtocol';
import { readMemoryConfig } from '@/src/modules/memory/config';
import { getWorkspaceBlueprint } from '@/src/lib/blueprintServer';
import {
  appendCommunicationEvent,
  createAgentMessage,
  listAgentMessages,
  updateAgentMessageStatus,
} from '@/src/lib/communicationServer';
import type { WorkspaceBlueprint } from '@/convex/lib/blueprint';
import {
  decideCompaction,
  estimateTokens,
  selectRecentMessages,
  sumMessageTokens,
} from '@/src/modules/memory/context';
import { compactChatMemory } from '@/src/modules/memory/compactChat';
import { parseAvrilAssistantReply } from '@/src/modules/avril/parseAvrilAssistantReply';
import { extractDraftFromArchitectPayload } from '@/src/modules/avril/extractDraftFromArchitectPayload';
import { isFolderAgentBriefMessage } from '@/src/lib/orchestrationSwarmGuardrails';

/** El contexto se decide por presupuesto de tokens (ver `src/modules/memory/`). */
/** Agent loop (solo orquestador, proveedores de texto): topes duros. */
const AGENT_LOOP_MAX_STEPS = 10;
const AGENT_LOOP_MAX_READS = 3;
const AGENT_LOOP_MAX_DIRECT_WRITES = 8;
const AGENT_LOOP_MAX_MS = 120_000;
const AGENT_LOOP_MAX_OBSERVATION_CHARS = 16_000;
/** Short chat turns (intake, commands). */
const MAX_CHAT_MESSAGE_CHARS = 4_000;
/** Folder-card “Agent brief” can be long markdown. */
const MAX_AGENT_BRIEF_CHARS = 56 * 1024;
const RESPOND_MAX_BODY_BYTES = 128 * 1024;

type RequestBody = {
  /** Architect mode: the founder chat. */
  chatId?: string;
  /** Agent mode: session + agentKey identify the 1:1 agent conversation (chatId is resolved server-side). */
  sessionId?: string;
  agentKey?: string;
  message: string;
  organizationId?: string;
  /** `mock` solo existe en modo agente y solo fuera de producción (pruebas de plumbing). */
  model?: 'auto' | 'openai' | 'codex' | 'opus' | 'venice' | 'mock';
  /** Confirmación ligada a una propuesta persistida (punto 2). */
  confirmProposalId?: string;
  /** Cancelación de una propuesta pendiente. */
  cancelProposalId?: string;
  /** Menciones estructuradas (I05): identidad real, no solo texto. */
  mentions?: Array<{ agentKey?: string; name?: string }>;
};

type PromptMode = 'architect' | 'agent';

type ApiErrorCode =
  | 'UNAUTHORIZED'
  | 'RATE_LIMITED'
  | 'PAYLOAD_TOO_LARGE'
  | 'BAD_REQUEST'
  | 'CONFIG_ERROR'
  | 'CHAT_NOT_FOUND'
  | 'AGENT_NOT_FOUND'
  | 'AGENT_NOT_AUTHORIZED'
  | 'AGENT_CHAT_FAILED'
  | 'CONVEX_ERROR'
  | 'BRIDGE_TIMEOUT'
  | 'BRIDGE_ERROR'
  | 'VENICE_TIMEOUT'
  | 'VENICE_ERROR'
  | 'INFERENCE_CONFIG_MISSING'
  | 'INFERENCE_TIMEOUT'
  | 'INFERENCE_ERROR'
  | 'PROPOSAL_NOT_FOUND'
  | 'PROPOSAL_NOT_PENDING'
  | 'PROPOSAL_MISMATCH'
  | 'AGENT_RUNTIME_FAILED'
  | 'AGENT_DISCONNECTED'
  | 'AGENT_ROUTER_NOT_CONFIGURED'
  | 'INTERNAL_ERROR';

type BridgeResult =
  | { ok: true; text: string; attempts: number }
  | { ok: false; code: 'BRIDGE_TIMEOUT' | 'BRIDGE_ERROR'; message: string; attempts: number; retryable: boolean };

function errorResponse(
  status: number,
  code: ApiErrorCode,
  message: string,
  options?: { retryable?: boolean; details?: unknown }
) {
  return NextResponse.json(
    {
      ok: false,
      error: {
        code,
        message,
        retryable: options?.retryable ?? false,
        ...(options?.details !== undefined ? { details: options.details } : {}),
      },
    },
    { status }
  );
}

type BridgeInput = {
  chatId: string;
  message: string;
  mode?: PromptMode;
  model?: 'codex' | 'opus' | 'venice';
  agentId?: string;
  area?: string;
  subArea?: string;
  summary?: string;
  messages?: Array<{ authorType: string; authorId: string; content: string; createdAt: string }>;
  maxContextChars?: number;
  /** System prompt: Avril architect (founder flow) or the targeted agent's persona. */
  systemPrompt?: string;
  /** Recordatorio de intenciones vigentes (se inserta tras el historial). */
  intentionReminder?: string;
  /** Nota de contexto (mensajes omitidos) para que el modelo sepa qué ve. */
  contextNote?: string;
  /** Turnos efímeros del agent loop (tool call + observación); no se persisten. */
  loopMessages?: Array<{ role: 'assistant' | 'user'; content: string }>;
};

type VeniceResult =
  | { ok: true; text: string }
  | { ok: false; code: 'VENICE_TIMEOUT' | 'VENICE_ERROR'; message: string; retryable: boolean };

function augmentForMode(mode: PromptMode | undefined, message: string): string {
  return mode === 'agent' ? augmentAgentMessageForModel(message) : augmentUserMessageForModel(message);
}

/**
 * Respuesta de pruebas (solo dev, solo modo agente): valida identidad, hilo por
 * agente y persistencia sin llamar a Venice ni al bridge. Nunca se presenta como
 * respuesta real: el texto va marcado como MOCK.
 */
function buildMockAgentReply(
  identity: ResolvedAgentIdentity | null,
  message: string,
  historyCount: number
): string {
  const name = identity?.name ?? 'Agente';
  const key = identity?.agentKey ?? 'desconocido';
  const harness = identity?.persona.harnessType ?? 'sin arnés (orquestador)';
  return [
    '[MOCK · respuesta simulada, sin modelo real]',
    '',
    `Soy **${name}** (\`${key}\`). Arnés: ${harness}.`,
    `Mensaje recibido: “${message.slice(0, 500)}”`,
    `Mensajes previos en este hilo: ${historyCount}.`,
    '',
    'Esto valida identidad, hilo por agente y persistencia. No valida Venice ni el bridge.',
  ].join('\n');
}

function buildChatMessages(input: BridgeInput): Array<{ role: 'system' | 'user' | 'assistant'; content: string }> {
  const base = input.systemPrompt?.trim() || buildAvrilUnifiedSystemPrompt();
  const meta = [input.area && `Primary area: ${input.area}.`, input.subArea && `Sub-area: ${input.subArea}.`]
    .filter(Boolean)
    .join(' ');
  const systemMain = meta ? `${base}\n\n${meta}` : base;

  const fromContext =
    input.messages?.map((msg) => ({
      role: msg.authorType === 'agent' ? ('assistant' as const) : ('user' as const),
      content: String(msg.content ?? ''),
    })) ?? [];

  return [
    { role: 'system', content: systemMain },
    ...(input.summary ? [{ role: 'system' as const, content: `Conversation summary: ${input.summary}` }] : []),
    ...(input.contextNote ? [{ role: 'system' as const, content: input.contextNote }] : []),
    ...fromContext,
    ...(input.intentionReminder
      ? [
          {
            role: 'user' as const,
            content: `${input.intentionReminder}\n\n(Esta es la versión vigente; prevalece sobre el historial. Responde con ella.)`,
          },
        ]
      : []),
    { role: 'user', content: augmentForMode(input.mode, input.message) },
    ...(input.loopMessages ?? []),
  ];
}

async function callVeniceInference(input: BridgeInput): Promise<VeniceResult> {
  const veniceRaw = process.env.VENICE_INFERENCE_KEY ?? process.env.VENICE_ADMIN_KEY;
  const veniceUrl = process.env.VENICE_INFERENCE_URL || 'https://api.venice.ai/api/v1/chat/completions';
  const veniceModel = process.env.VENICE_MODEL || 'venice-uncensored';

  if (!veniceRaw) {
    return {
      ok: false,
      code: 'VENICE_ERROR',
      message: 'Venice is not configured. Missing VENICE_INFERENCE_KEY or VENICE_ADMIN_KEY.',
      retryable: false,
    };
  }

  const normalizedRaw = veniceRaw.trim().replace(/^Bearer\s+/i, '');
  const keyCandidates = Array.from(
    new Set(
      normalizedRaw.startsWith('VENICE_')
        ? [normalizedRaw]
        : [normalizedRaw, `VENICE_ADMIN_KEY_${normalizedRaw}`, `VENICE_ADMIN_KEY_W_${normalizedRaw}`],
    ),
  );

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60000);
  try {
    let res: Response | null = null;
    let bodyText = '';
    for (const key of keyCandidates) {
      const candidateRes = await fetch(veniceUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
          model: veniceModel,
          messages: buildChatMessages(input),
          temperature: 0.45,
        }),
        cache: 'no-store',
        signal: controller.signal,
      });

      if (candidateRes.ok || candidateRes.status !== 401) {
        res = candidateRes;
        break;
      }

      bodyText = await candidateRes.text().catch(() => '');
      res = candidateRes;
    }

    if (!res) {
      return {
        ok: false,
        code: 'VENICE_ERROR',
        message: 'Venice request failed before a response was received.',
        retryable: true,
      };
    }

    if (!res.ok) {
      if (!bodyText) bodyText = await res.text().catch(() => '');
      return {
        ok: false,
        code: 'VENICE_ERROR',
        message: `Venice responded with ${res.status}${bodyText ? `: ${bodyText.slice(0, 180)}` : ''}`,
        retryable: res.status >= 500,
      };
    }

    const data: any = await res.json().catch(() => null);
    const text =
      data?.choices?.[0]?.message?.content ??
      data?.reply ??
      data?.text ??
      data?.message ??
      '';

    if (typeof text === 'string' && text.trim().length > 0) {
      return { ok: true, text: text.trim() };
    }

    return {
      ok: false,
      code: 'VENICE_ERROR',
      message: 'Venice returned no reply text.',
      retryable: true,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      code: isAbort ? 'VENICE_TIMEOUT' : 'VENICE_ERROR',
      message: isAbort ? 'Venice request timed out after 60s.' : err instanceof Error ? err.message : 'Venice request failed.',
      retryable: true,
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function callOpenClawBridge(input: BridgeInput): Promise<BridgeResult> {
  const bridgeUrl = resolveOpenClawBridgeUrl();
  const bridgeToken = process.env.OPENCLAW_BRIDGE_TOKEN;

  if (!bridgeUrl || !bridgeToken) {
    return {
      ok: false,
      code: 'BRIDGE_ERROR',
      message:
        'Bridge is not configured. Set OPENCLAW_BRIDGE_URL and OPENCLAW_BRIDGE_TOKEN (or for `next dev` only: OPENCLAW_BRIDGE_URL_DEV=http://127.0.0.1:8787/respond plus the same token).',
      attempts: 0,
      retryable: false,
    };
  }

  const maxAttempts = 2;
  let lastError: BridgeResult | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 60000);

    try {
      const res = await fetch(bridgeUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bridgeToken}`,
        },
        body: JSON.stringify({
          message: augmentForMode(input.mode, input.message),
          model: input.model ?? 'codex',
          source: 'avril-dashboard',
          chatId: input.chatId,
          systemPrompt: input.systemPrompt?.trim() || buildAvrilUnifiedSystemPrompt(),
          ...(input.agentId !== undefined && { agentId: input.agentId }),
          ...(input.area !== undefined && { area: input.area }),
          ...(input.subArea !== undefined && { subArea: input.subArea }),
          ...(input.summary !== undefined && input.summary.length > 0 && { summary: input.summary }),
          ...(input.contextNote !== undefined && { contextNote: input.contextNote }),
          ...(input.messages !== undefined && input.messages.length > 0 && { messages: input.messages }),
          ...(input.maxContextChars !== undefined && { maxContextChars: input.maxContextChars }),
        }),
        cache: 'no-store',
        signal: controller.signal,
      });

      if (!res.ok) {
        const bodyText = await res.text().catch(() => '');
        lastError = {
          ok: false,
          code: 'BRIDGE_ERROR',
          message: `Bridge responded with ${res.status}${bodyText ? `: ${bodyText.slice(0, 180)}` : ''}`,
          attempts: attempt,
          retryable: res.status >= 500,
        };
        continue;
      }

      let data: any = null;
      try {
        data = await res.json();
      } catch {
        const text = (await res.text().catch(() => '')).trim();
        if (text.length > 0) {
          return { ok: true, text, attempts: attempt };
        }

        lastError = {
          ok: false,
          code: 'BRIDGE_ERROR',
          message: 'Bridge returned an unreadable response body.',
          attempts: attempt,
          retryable: true,
        };
        continue;
      }

      const text = data?.reply || data?.text || data?.message;
      if (typeof text === 'string' && text.trim().length > 0) {
        return { ok: true, text: text.trim(), attempts: attempt };
      }

      lastError = {
        ok: false,
        code: 'BRIDGE_ERROR',
        message: 'Bridge returned no reply text.',
        attempts: attempt,
        retryable: true,
      };
    } catch (err) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      lastError = {
        ok: false,
        code: isAbort ? 'BRIDGE_TIMEOUT' : 'BRIDGE_ERROR',
        message: isAbort
          ? 'Bridge request timed out after 60s.'
          : formatBridgeFetchError(err, bridgeUrl),
        attempts: attempt,
        retryable: true,
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  return (
    lastError || {
      ok: false,
      code: 'BRIDGE_ERROR',
      message: 'Bridge request failed with unknown error.',
      attempts: maxAttempts,
      retryable: true,
    }
  );
}

type ProviderKind = 'openai' | 'venice' | 'bridge' | 'mock';

function hasVeniceConfig(): boolean {
  return Boolean(
    (process.env.VENICE_INFERENCE_KEY ?? '').trim() || (process.env.VENICE_ADMIN_KEY ?? '').trim()
  );
}

/**
 * Prioridad: elección explícita del caller; en `auto` (o sin `model`) se usa el
 * proveedor genérico OpenAI-compatible si está configurado; luego Venice; luego bridge.
 */
function resolveProvider(requested: RequestBody['model']): ProviderKind {
  if (requested === 'mock') return 'mock';
  if (requested === 'venice') return 'venice';
  if (requested === 'codex' || requested === 'opus') return 'bridge';
  if (requested === 'openai') return 'openai';
  if (hasInferenceConfig()) return 'openai';
  if (hasVeniceConfig()) return 'venice';
  return 'bridge';
}

function proposalError(reason: string): { status: number; code: ApiErrorCode } {
  if (reason === 'not_found') return { status: 404, code: 'PROPOSAL_NOT_FOUND' };
  if (reason === 'mismatch') return { status: 403, code: 'PROPOSAL_MISMATCH' };
  return { status: 409, code: 'PROPOSAL_NOT_PENDING' };
}

/** Recorte legible de una observación real para acompañar una propuesta. */
function compactObservation(value: string, max = 1_200): string {
  const text = String(value ?? '').replace(/\n{3,}/g, '\n\n').trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** Detalle compacto de una tool call para la traza que ve el modelo. */
function toolCallDetail(tool: string, args: unknown): string | undefined {
  const record = args && typeof args === 'object' && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
  if (tool === 'assign_activity') {
    const harness = typeof record.harnessType === 'string' ? record.harnessType : '';
    const activity = typeof record.activity === 'string' ? record.activity : '';
    return harness || activity ? `${harness}/${activity}` : undefined;
  }
  if (tool === 'invoke_extension') {
    const key = typeof record.extensionKey === 'string' ? record.extensionKey : '';
    const toolId = typeof record.toolId === 'string' ? record.toolId : '';
    return key || toolId ? `${key}/${toolId}` : undefined;
  }
  if (tool === 'list_activities' && typeof record.harnessType === 'string') return record.harnessType;
  if (tool === 'list_extension_tools' && typeof record.extensionKey === 'string') return record.extensionKey;
  return undefined;
}

export async function POST(req: Request) {
  try {
    /** Wallet verificada por cookie firmada; null si no hay sesión. */
    const actorAddress = readSession(req)?.address ?? null;

    if (!requireDashboardToken(req)) {
      return errorResponse(401, 'UNAUTHORIZED', 'Unauthorized');
    }

    const org = readActiveOrg(req);
    if (!org) return orgRequiredResponse();

    const ip = getClientIp(req);
    if (hitRateLimit(`respond:${ip}`, 30)) {
      return errorResponse(429, 'RATE_LIMITED', 'Rate limit exceeded', { retryable: true });
    }

    if (rejectLargePayload(req, RESPOND_MAX_BODY_BYTES)) {
      return errorResponse(413, 'PAYLOAD_TOO_LARGE', 'Payload too large');
    }

    let body: RequestBody;
    try {
      body = (await req.json()) as RequestBody;
    } catch {
      return errorResponse(400, 'BAD_REQUEST', 'Invalid JSON body.');
    }

    const chatIdFromBody = body.chatId?.trim();
    const sessionId = body.sessionId?.trim();
    const agentKey = body.agentKey?.trim();
    const agentTarget = sessionId && agentKey ? { sessionId, agentKey } : null;
    const agentSessionId = agentTarget?.sessionId ?? '';
    const message = body.message?.trim();

    /**
     * Punto 2: la confirmación se vincula a una propuesta persistida (`proposalId`).
     * El claim es atómico (pending -> executing): una propuesta se ejecuta una sola vez.
     * Se reutiliza la autenticación del endpoint y se valida sesión/agente/chat/org.
     */
    const confirmProposalId = body.confirmProposalId?.trim();
    const cancelProposalId = body.cancelProposalId?.trim();

    if (confirmProposalId || cancelProposalId) {
      if (!agentTarget) {
        return errorResponse(
          400,
          'BAD_REQUEST',
          'confirmProposalId/cancelProposalId requieren sessionId + agentKey.'
        );
      }
      if (confirmProposalId && cancelProposalId) {
        return errorResponse(400, 'BAD_REQUEST', 'Envía solo confirmProposalId o cancelProposalId.');
      }

      if (cancelProposalId) {
        let cancelled: Awaited<ReturnType<typeof cancelAgentToolProposal>>;
        try {
          cancelled = await cancelAgentToolProposal({
            proposalId: cancelProposalId,
            sessionId: agentTarget.sessionId,
            agentKey: agentTarget.agentKey,
          });
        } catch (err) {
          return errorResponse(502, 'CONVEX_ERROR', 'No se pudo cancelar la propuesta.', {
            retryable: true,
            details: err instanceof Error ? err.message : String(err),
          });
        }

        if (!cancelled.ok) {
          const { status, code } = proposalError(cancelled.reason ?? 'not_pending');
          return errorResponse(
            status,
            code,
            `No se pudo cancelar la propuesta (${cancelled.reason ?? 'not_pending'}${
              cancelled.status ? `: ${cancelled.status}` : ''
            }).`
          );
        }

        return NextResponse.json({
          ok: true,
          mode: 'agent',
          proposalId: cancelProposalId,
          status: 'cancelled',
        });
      }

      let claim: Awaited<ReturnType<typeof claimAgentToolProposal>>;
      try {
        claim = await claimAgentToolProposal({
          proposalId: confirmProposalId as string,
          sessionId: agentTarget.sessionId,
          agentKey: agentTarget.agentKey,
        });
      } catch (err) {
        return errorResponse(502, 'CONVEX_ERROR', 'No se pudo reclamar la propuesta.', {
          retryable: true,
          details: err instanceof Error ? err.message : String(err),
        });
      }

      if (!claim.ok) {
        const { status, code } = proposalError(claim.reason);
        return errorResponse(
          status,
          code,
          `La propuesta no se puede confirmar (${claim.reason}${
            claim.status ? `: ${claim.status}` : ''
          }). No se ejecutó nada.`
        );
      }

      const def = getAgentTool(claim.proposal.tool);
      if (!def || def.kind !== 'write') {
        try {
          await finishAgentToolProposal({
            proposalId: claim.proposal._id,
            status: 'failed',
            error: 'Herramienta no válida en la propuesta.',
          });
        } catch {
          // el claim ya evitó duplicados
        }
        return errorResponse(400, 'BAD_REQUEST', 'La propuesta no corresponde a una herramienta de escritura.');
      }

      let confirmHarness: string | null = null;
      let confirmIdentity: ResolvedAgentIdentity | null = null;
      try {
        const agentChat = await getAgentChat({
          sessionId: claim.proposal.sessionId,
          agentKey: claim.proposal.agentKey,
        });
        if (!agentChat) {
          await finishAgentToolProposal({
            proposalId: claim.proposal._id,
            status: 'failed',
            error: 'El agente de la propuesta ya no existe.',
          });
          return errorResponse(404, 'AGENT_NOT_FOUND', 'El agente de la propuesta ya no existe.');
        }
        confirmIdentity = resolveAgentIdentity({
          agentKey: agentChat.agent.agentKey,
          name: agentChat.agent.name,
          role: agentChat.agent.role,
          meta: agentChat.agent.meta,
        });
        confirmHarness = confirmIdentity.persona.harnessType;
      } catch (err) {
        return errorResponse(502, 'CONVEX_ERROR', 'No se pudo verificar el agente de la propuesta.', {
          retryable: true,
          details: err instanceof Error ? err.message : String(err),
        });
      }

      if (!confirmIdentity?.persona.authorized) {
        try {
          await finishAgentToolProposal({
            proposalId: claim.proposal._id,
            status: 'failed',
            error: 'El agente no tiene identidad autorizada.',
          });
        } catch {
          // el claim ya evitó duplicados
        }
        return errorResponse(403, 'AGENT_NOT_AUTHORIZED', 'El agente no tiene una identidad autorizada.');
      }

      if (
        !isToolAllowedForAgent(def.name, confirmHarness, {
          authorized: confirmIdentity.persona.authorized,
          orchestrator: confirmIdentity.persona.kind === 'orchestrator',
        })
      ) {
        try {
          await finishAgentToolProposal({
            proposalId: claim.proposal._id,
            status: 'failed',
            error: 'Herramienta no disponible para este arnés.',
          });
        } catch {
          // el claim ya evitó duplicados
        }
        return errorResponse(400, 'BAD_REQUEST', 'La propuesta usa una herramienta no disponible para este arnés.');
      }

      const call: ToolCall = { tool: def.name, args: claim.proposal.args };
      const outcome = await executeConfirmedAgentTool(call, {
        sessionId: claim.proposal.sessionId,
        harnessType: confirmHarness,
        agentKey: claim.proposal.agentKey,
        organizationId: org.organizationId,
      });

      try {
        await finishAgentToolProposal({
          proposalId: claim.proposal._id,
          status: outcome.ok ? 'executed' : 'failed',
          result: outcome.ok ? outcome.data : undefined,
          error: outcome.ok ? undefined : outcome.error,
        });
      } catch {
        // El claim es la garantía anti-duplicado; si no se puede cerrar, queda executing.
      }

      const reply = summarizeConfirmedToolOutcome(outcome);
      const confirmedData = outcome.ok ? (outcome.data as any) : undefined;
      const meta = buildTurnMeta({
        tools: [
          {
            tool: call.tool,
            ok: outcome.ok,
            ...(outcome.ok ? {} : { error: outcome.error }),
            ...(typeof confirmedData?.runId === 'string' ? { runId: confirmedData.runId } : {}),
            ...(typeof confirmedData?.activityId === 'string'
              ? { activityId: confirmedData.activityId }
              : {}),
          },
        ],
        executed: outcome.ok,
      });

      try {
        const data = outcome.ok ? (outcome.data as any) : undefined;
        await recordAgentToolCall({
          chatId: claim.proposal.chatId,
          sessionId: claim.proposal.sessionId,
          agentKey: claim.proposal.agentKey,
          tool: call.tool,
          args: call.args,
          ok: outcome.ok,
          error: outcome.ok ? undefined : outcome.error,
          runId: typeof data?.runId === 'string' ? data.runId : undefined,
          activityId: typeof data?.activityId === 'string' ? data.activityId : undefined,
        });
      } catch {
        // La traza no debe romper una acción que ya se ejecutó.
      }

      let warning: string | undefined;
      try {
        await sendMessage({
          chatId: claim.proposal.chatId,
          content: `Confirmo: ${describeToolProposal(call)}`,
        });
        await sendAgentMessage({
          chatId: claim.proposal.chatId,
          content: reply,
          authorId: claim.proposal.agentKey,
          meta,
        });
      } catch (err) {
        warning = `La acción se procesó, pero no se pudo persistir el mensaje: ${
          err instanceof Error ? err.message : String(err)
        }`;
      }

      return NextResponse.json({
        ok: true,
        mode: 'agent',
        chatId: claim.proposal.chatId,
        agentKey: claim.proposal.agentKey,
        proposalId: claim.proposal._id,
        proposalStatus: outcome.ok ? 'executed' : 'failed',
        reply,
        toolCalls: [
          {
            tool: outcome.tool,
            args: call.args,
            ok: outcome.ok,
            ...(outcome.ok ? {} : { error: outcome.error }),
            ...(typeof confirmedData?.runId === 'string' ? { runId: confirmedData.runId } : {}),
            ...(typeof confirmedData?.activityId === 'string'
              ? { activityId: confirmedData.activityId }
              : {}),
          },
        ],
        meta,
        ...(warning ? { warning } : {}),
      });
    }

    if ((!chatIdFromBody && !agentTarget) || !message) {
      return errorResponse(
        400,
        'BAD_REQUEST',
        'chatId, or sessionId + agentKey, and message are required.'
      );
    }

    if (message.length > MAX_AGENT_BRIEF_CHARS) {
      return errorResponse(400, 'BAD_REQUEST', `Message too long (max ${MAX_AGENT_BRIEF_CHARS} chars).`);
    }
    if (message.length > MAX_CHAT_MESSAGE_CHARS && !isFolderAgentBriefMessage(message)) {
      return errorResponse(
        400,
        'BAD_REQUEST',
        `Message too long for a normal turn (max ${MAX_CHAT_MESSAGE_CHARS} chars). Use the folder “Agent brief” flow or shorten the text.`
      );
    }

    /**
     * Dos modos sobre el mismo endpoint:
     *   - agent:     conversación 1:1 con un agente del Agent Office. El chat se resuelve
     *                en el servidor por (sessionId, agentKey); el cliente no puede elegirlo.
     *   - architect: flujo Avril de siempre (entrevista founder + ignition draft), sin cambios.
     */
    const mode: PromptMode = agentTarget ? 'agent' : 'architect';

    let chatId: string;
    let systemPrompt: string;
    let agentAuthorId: string | undefined;
    let agentId: string | undefined;
    let area: string | undefined;
    let subArea: string | undefined;
    let summaryText: string | undefined;
    let summaryCursor: string | null = null;
    let summaryCursorAt: string | null = null;
    let summaryMessageCount = 0;
    let sessionIntentions: Awaited<ReturnType<typeof getSessionIntentions>> | null = null;
    let agentIdentity: ResolvedAgentIdentity | null = null;
    let externalSeatRef: string | null = null;
    let externalDisconnected = false;
    let externalEpoch: number | null = null;
    let agentTools: AgentToolDef[] = [];
    let agentCapabilities: AgentPromptCapability[] | undefined;
    let recentToolCalls: AgentPromptToolCall[] | undefined;
    let companyBlueprint: WorkspaceBlueprint | null | undefined;
    let internalMessages: AgentPromptInternalMessage[] | undefined;
    let validatedMentions: Array<{ agentKey: string; name: string }> = [];
    let intentionReminder: string | undefined;

    if (agentTarget) {
      let resolved: Awaited<ReturnType<typeof getOrCreateAgentChat>>;
      try {
        resolved = await getOrCreateAgentChat(agentTarget);
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        const notFound = /unknown agent/i.test(detail);
        return errorResponse(
          notFound ? 404 : 502,
          notFound ? 'AGENT_NOT_FOUND' : 'AGENT_CHAT_FAILED',
          notFound ? 'Unknown agent for this session.' : 'Failed to resolve the agent conversation.',
          { retryable: !notFound, details: detail }
        );
      }

      chatId = resolved.chatId;
      agentAuthorId = resolved.agent.agentKey;
      summaryText = resolved.summary ?? undefined;
      summaryCursor = resolved.summaryCursor ?? null;
      summaryCursorAt = resolved.summaryCursorAt ?? null;
      summaryMessageCount = resolved.summaryMessageCount ?? 0;
      let sessionOrchestratorKey: string | null = null;
      try {
        const sessionRecord = await getOrchestrationSession({ sessionId: agentSessionId });
        const sessionOrganizationId = String(
          (sessionRecord as { organizationId?: unknown } | null)?.organizationId ?? ''
        );
        if (sessionOrganizationId && sessionOrganizationId !== org.organizationId) {
          return errorResponse(403, 'AGENT_NOT_AUTHORIZED', 'La sesión no pertenece al workspace activo.');
        }
        sessionOrchestratorKey = (sessionRecord as { orchestratorAgentKey?: string } | null)?.orchestratorAgentKey ?? null;
      } catch {
        sessionOrchestratorKey = null;
      }

      const identity = resolveAgentIdentity(
        {
          agentKey: resolved.agent.agentKey,
          name: resolved.agent.name,
          role: resolved.agent.role,
          meta: resolved.agent.meta,
        },
        { orchestratorAgentKey: sessionOrchestratorKey }
      );
      if (!identity.persona.authorized) {
        return errorResponse(
          403,
          'AGENT_NOT_AUTHORIZED',
          'El agente no tiene una identidad autorizada en esta sesión.'
        );
      }

      // Agente externo (seat): el runtime nativo conversa; las tools del Dashboard
      // quedan fuera de este camino hasta la fase de delegación.
      externalSeatRef = resolveExternalSeatRef(resolved.agent.meta);
      const externalMeta =
        resolved.agent.meta && typeof resolved.agent.meta === 'object' && !Array.isArray(resolved.agent.meta)
          ? (resolved.agent.meta as { external?: { connected?: boolean; runtimeEpoch?: unknown } }).external
          : undefined;
      externalDisconnected = Boolean(externalMeta && externalMeta.connected === false);
      externalEpoch = typeof externalMeta?.runtimeEpoch === 'number' ? externalMeta.runtimeEpoch : null;

      // Menciones estructuradas (I05): solo identidades reales de esta sesión.
      if (Array.isArray(body.mentions) && body.mentions.length) {
        try {
          const sessionAgents = (await listOrchestrationAgents({ sessionId: agentSessionId })) as Array<{
            agentKey: string;
            name: string;
          }>;
          const byKey = new Map(sessionAgents.map((agent) => [agent.agentKey, agent]));
          const seen = new Set<string>();
          for (const raw of body.mentions.slice(0, 5)) {
            const key = typeof raw?.agentKey === 'string' ? raw.agentKey.trim() : '';
            const row = byKey.get(key);
            if (!row || seen.has(key)) continue;
            seen.add(key);
            validatedMentions.push({ agentKey: row.agentKey, name: row.name });
          }
        } catch {
          validatedMentions = [];
        }
      }

      // Punto 3: el orquestador ve todas las tools; cada arnés solo las suyas.
      agentTools = externalSeatRef
        ? []
        : toolsForAgent(identity.persona.harnessType, {
            authorized: identity.persona.authorized,
            orchestrator: identity.persona.kind === 'orchestrator',
          });

      // Capacidades asignadas al agente (MCP y nativas). Si la consulta falla,
      // no se afirma "ninguna": se omite el bloque para no mentir al modelo.
      if (!externalSeatRef && actorAddress && identity.persona.kind !== 'generic') {
        try {
          const rows = await listSessionExtensions({
            sessionId: agentSessionId,
            agentKey: identity.agentKey,
            actorAddress,
          });
          agentCapabilities = rows.map((row) => ({
            key: row.key,
            name: row.name,
            type: row.type,
            enabled: row.extensionEnabled && row.assignmentEnabled,
            tools: row.allowedTools,
          }));
        } catch {
          agentCapabilities = undefined;
        }
      }

      // Company Blueprint del workspace (una sola entidad, compartida por todos
      // los agentes nativos autorizados). Si la consulta falla, se omite el bloque.
      if (!externalSeatRef && identity.persona.kind !== 'generic') {
        try {
          companyBlueprint = (await getWorkspaceBlueprint({ organizationId: org.organizationId })).blueprint;
        } catch {
          companyBlueprint = undefined;
        }
      }

      // Mensajes internos pendientes (I05): se entregan en el siguiente turno y
      // se marcan como delivered. No son una cola de ejecución.
      if (!externalSeatRef) {
        try {
          const inbox = await listAgentMessages({
            sessionId: agentSessionId,
            direction: 'inbox',
            agentKey: identity.agentKey,
            status: 'sent',
            limit: 5,
          });
          internalMessages = inbox.map((message) => ({
            messageId: message._id,
            threadId: message.threadId,
            fromAgentKey: message.fromAgentKey,
            fromAddress: message.fromAddress,
            purpose: message.purpose,
            subject: message.subject,
            body: message.body,
            requiresReply: message.requiresReply,
            createdAt: message.createdAt,
          }));
          if (internalMessages.length) {
            await Promise.all(
              inbox.map((message) =>
                updateAgentMessageStatus({
                  messageId: message._id,
                  status: 'delivered',
                  actor: `agent:${identity.agentKey}`,
                }).catch(() => undefined)
              )
            );
          }
        } catch {
          internalMessages = undefined;
        }
      }

      // Traza persistida de tools: da al modelo IDs reales de turnos anteriores
      // (evita que invente activityIds al consultar resultados).
      try {
        const calls = agentTools.length > 0 ? await listAgentToolCalls({ chatId, limit: 8 }) : [];
        recentToolCalls = [...calls]
          .reverse()
          .map((call: any) => {
            const tool = String(call.tool ?? '');
            const detail = toolCallDetail(tool, call.args);
            return {
              tool,
              ok: call.ok === true,
              ...(detail ? { detail } : {}),
              ...(typeof call.activityId === 'string' ? { activityId: call.activityId } : {}),
              ...(typeof call.runId === 'string' ? { runId: call.runId } : {}),
              ...(typeof call.createdAt === 'string' ? { at: call.createdAt } : {}),
            };
          })
          .filter((call) => call.tool);
      } catch {
        recentToolCalls = undefined;
      }

      // Intención persistida (se relee en cada turno; sobrevive a chats y cambios de modelo).
      try {
        sessionIntentions = await getSessionIntentions({ sessionId: agentSessionId });
      } catch {
        sessionIntentions = null;
      }

      let metacognitionLessons: string[] = [];
      try {
        const lessons = await getMetacognitionLessons({
          sessionId: agentSessionId,
          agentKey: identity.agentKey,
        });
        metacognitionLessons = selectRelevantLessons(
          lessons.map((lesson) => ({ lesson: lesson.lesson, status: lesson.status })),
          message
        );
      } catch {
        metacognitionLessons = [];
      }

      if (externalSeatRef) {
        // Agente externo: su fuente de verdad es el MCP, no el prompt nativo.
        systemPrompt = buildExternalAgentSystemPrompt(identity, {
          sessionId,
          intentions: sessionIntentions,
        });
      } else {
        systemPrompt = buildAgentSystemPrompt(identity, {
          sessionId,
          tools: agentTools,
          ...(agentCapabilities !== undefined ? { capabilities: agentCapabilities } : {}),
          ...(recentToolCalls !== undefined ? { recentToolCalls } : {}),
          ...(internalMessages !== undefined ? { internalMessages } : {}),
          ...(companyBlueprint !== undefined ? { companyBlueprint } : {}),
          blueprintMaxTokens: readMemoryConfig().blueprintMaxTokens,
          intentions: sessionIntentions,
          metacognitionLessons,
        });
      }
      intentionReminder = buildIntentionReminder(identity, sessionIntentions) ?? undefined;
      agentIdentity = identity;
    } else {
      const requestedChatId = chatIdFromBody as string;

      let existingChats: any[];
      try {
        existingChats = await listChats({ organizationId: org.organizationId });
      } catch (err) {
        return errorResponse(502, 'CONVEX_ERROR', 'Failed to validate chat against Convex.', {
          retryable: true,
          details: err instanceof Error ? err.message : String(err),
        });
      }

      if (!Array.isArray(existingChats) || !existingChats.some((c: any) => c?._id === requestedChatId)) {
        return errorResponse(400, 'CHAT_NOT_FOUND', 'Invalid chatId. The selected chat no longer exists.');
      }

      const currentChat = existingChats.find((c: any) => c?._id === requestedChatId) as
        | {
            _id: string;
            agentId?: string;
            agent?: { name: string; area?: string; subArea?: string };
            summary?: string;
            summaryUpdatedAt?: string;
            summaryCursor?: string;
            summaryCursorAt?: string;
            summaryMessageCount?: number;
            summaryTokens?: number;
          }
        | undefined;

      chatId = requestedChatId;
      agentId = currentChat?.agentId;
      area = currentChat?.agent?.area;
      subArea = currentChat?.agent?.subArea;
      summaryText = currentChat?.summary?.trim() || undefined;
      summaryCursor = currentChat?.summaryCursor ?? null;
      summaryCursorAt = currentChat?.summaryCursorAt ?? null;
      summaryMessageCount = currentChat?.summaryMessageCount ?? 0;
      systemPrompt = buildAvrilUnifiedSystemPrompt();
    }

    let userMessageId: string | null = null;
    try {
      userMessageId = await sendMessage({
        chatId,
        content: message,
        ...(validatedMentions.length ? { mentions: validatedMentions } : {}),
      });
    } catch (err) {
      return errorResponse(502, 'CONVEX_ERROR', 'Failed to persist user message.', {
        retryable: true,
        details: err instanceof Error ? err.message : String(err),
      });
    }

    // Una mención humana a OTRO agente se entrega a su inbox; no lo despierta
    // ni ejecuta nada. El agente actual ya está en la conversación.
    if (agentTarget && actorAddress && userMessageId && validatedMentions.length) {
      for (const mention of validatedMentions) {
        if (mention.agentKey === agentAuthorId) continue;
        try {
          const delivered = await createAgentMessage({
            sessionId: agentSessionId,
            organizationId: org.organizationId,
            fromKind: 'human',
            fromAddress: actorAddress,
            toAgentKey: mention.agentKey,
            purpose: 'mention',
            body: message,
            sourceMessageId: String(userMessageId),
            contextRefs: { chatId },
            requiresReply: false,
          });
          await appendCommunicationEvent({
            sessionId: agentSessionId,
            type: 'agent.message.mention.sent',
            payload: {
              messageId: delivered._id,
              threadId: delivered.threadId,
              from: 'human',
              to: mention.agentKey,
              bodyPreview: message.slice(0, 240),
            },
          }).catch(() => {});
        } catch {
          // La mención no debe romper el turno; el mensaje queda persistido.
        }
      }
    }

    // ── Agente externo (seat) ────────────────────────────────────────────
    // El Dashboard no conoce el runtime: resuelve `seatRef`, llama al router y
    // persiste la respuesta en el mismo hilo. Sin tools ni propuestas aquí.
    if (mode === 'agent' && externalSeatRef && externalDisconnected) {
      return errorResponse(
        409,
        'AGENT_DISCONNECTED',
        'Este agente externo está desconectado. Reconectalo desde Add Agent.'
      );
    }

    if (mode === 'agent' && externalSeatRef) {
      const runtimeSessionKey = externalEpoch
        ? `avril:${agentSessionId}:${agentAuthorId ?? 'agent'}:${externalEpoch}`
        : `avril:${agentSessionId}:${agentAuthorId ?? 'agent'}`;
      const routerResult = await callAgentRouter({
        seatRef: externalSeatRef,
        runtimeSessionKey,
        message,
        ...(systemPrompt ? { systemPrompt } : {}),
        timeoutMs: 120_000,
      });

      if (!routerResult.ok) {
        const status = routerResult.status === 503 ? 503 : 502;
        return errorResponse(
          status,
          routerResult.status === 503 ? 'AGENT_ROUTER_NOT_CONFIGURED' : 'AGENT_RUNTIME_FAILED',
          `El runtime externo (${externalSeatRef}) no respondió.`,
          { retryable: routerResult.status !== 503, details: routerResult.error }
        );
      }

      const externalMeta = {
        confidence: 'high' as const,
        sources: [`Agent Router · ${externalSeatRef}`],
        tools: [],
        unknowns: [],
        generatedAt: new Date().toISOString(),
      };

      try {
        await sendAgentMessage({
          chatId,
          content: routerResult.reply,
          authorId: agentAuthorId ?? 'agent',
          meta: externalMeta,
        });
      } catch (err) {
        return errorResponse(502, 'CONVEX_ERROR', 'Respuesta del runtime recibida, no se pudo persistir.', {
          retryable: true,
          details: err instanceof Error ? err.message : String(err),
        });
      }

      return NextResponse.json({
        ok: true,
        mode,
        chatId,
        ...(agentAuthorId ? { agentKey: agentAuthorId } : {}),
        provider: 'agent-router',
        reply: routerResult.reply,
        meta: externalMeta,
      });
    }

    const memoryConfig = readMemoryConfig();
    const memoryScope =
      mode === 'agent'
        ? { organizationId: org.organizationId, sessionId: agentSessionId, agentKey: agentAuthorId ?? '' }
        : { organizationId: org.organizationId };
    let contextMessages: NonNullable<BridgeInput['messages']> = [];
    let contextNote: string | undefined;

    try {
      // Se leen los MÁS RECIENTES (no los primeros) con una cota de seguridad;
      // la ventana real la decide el presupuesto de tokens, no un N fijo.
      const fetchLimit = Math.min(200, memoryConfig.recentMessageLimit + 1);
      const recent = await listRecentMessages({
        chatId,
        limit: fetchLimit,
        ...memoryScope,
      });
      // El mensaje actual ya se persistió arriba: no lo mandes otra vez como contexto.
      const history =
        recent.length > 0 && recent[recent.length - 1]?.content === message
          ? recent.slice(0, -1)
          : recent;

      const systemTokens =
        estimateTokens(systemPrompt) +
        estimateTokens(intentionReminder ?? '') +
        700 +
        estimateTokens(message);
      let summaryTokens = estimateTokens(summaryText ?? '');
      const historyBudget = () =>
        Math.max(memoryConfig.recentMinTokens, memoryConfig.maxContextTokens - systemTokens - summaryTokens);

      let selection = selectRecentMessages(history, historyBudget(), {
        maxMessageTokens: memoryConfig.messageMaxTokens,
      });

      // Si el cursor ya cubre el inicio de la ventana leída, no hay un hueco
      // más antiguo que compactar: evita consultas inútiles en hilos largos.
      const windowStartAt = history[0]?.createdAt ?? null;
      const cursorCoversWindowStart = Boolean(
        summaryCursorAt && windowStartAt && summaryCursorAt >= windowStartAt
      );
      const decision = decideCompaction({
        config: memoryConfig,
        systemTokens,
        summaryTokens,
        recentTokens: selection.usedTokens,
        unsummarizedTokens: sumMessageTokens(
          history
            .slice(0, selection.startIndex)
            .filter((entry) => !summaryCursorAt || entry.createdAt > summaryCursorAt)
        ),
        windowFull: recent.length >= fetchLimit && !cursorCoversWindowStart,
      });

      if (decision.needed) {
        const recentStartAt = selection.selected[0]?.createdAt ?? new Date().toISOString();
        const compacted = await compactChatMemory({
          chatId,
          previousSummary: summaryText?.trim() || null,
          previousCursor: summaryCursor,
          previousCursorAt: summaryCursorAt,
          previousMessageCount: summaryMessageCount,
          recentStartAt,
          intentions: mode === 'agent' ? sessionIntentions : null,
          scope: memoryScope,
          config: memoryConfig,
        });

        if (compacted.ok) {
          summaryText = compacted.summary;
          summaryCursor = compacted.cursor;
          summaryCursorAt = compacted.cursorAt;
          summaryMessageCount = compacted.messageCount;
          summaryTokens = estimateTokens(compacted.summary);
          selection = selectRecentMessages(history, historyBudget(), {
            maxMessageTokens: memoryConfig.messageMaxTokens,
          });
          if (compacted.remaining > 0) {
            contextNote = `Memoria: el resumen acumulativo cubre hasta ${compacted.cursorAt}; quedan ${compacted.remaining} mensajes de este tramo por compactar.`;
          }
        } else if (compacted.reason === 'cursor_mismatch' && compacted.currentSummary) {
          // Otro turno compactó antes; se usa su resumen y se conserva el cursor
          // que se recargará en el siguiente turno.
          summaryText = compacted.currentSummary;
          summaryTokens = estimateTokens(summaryText);
          selection = selectRecentMessages(history, historyBudget(), {
            maxMessageTokens: memoryConfig.messageMaxTokens,
          });
        } else if (compacted.reason !== 'no_messages') {
          console.warn('[memory] compactación omitida:', compacted.reason, compacted.message ?? '');
        }
      }

      if (selection.omittedCount > 0) {
        const covered = summaryCursorAt ? `hasta ${summaryCursorAt}` : 'sin cubrir todavía';
        contextNote = `Contexto: se omiten ${selection.omittedCount} mensajes de la ventana leída; resumen acumulativo ${covered}.`;
      } else if (selection.truncatedCount > 0) {
        contextNote = `Contexto: ${selection.truncatedCount} mensaje(s) muy largos se muestran recortados; el historial completo sigue guardado.`;
      }

      contextMessages = selection.selected.map((entry) => ({
        authorType: entry.authorType,
        authorId: entry.authorId ?? '',
        content: entry.content,
        createdAt: entry.createdAt,
      }));
    } catch (error) {
      // La memoria no debe tumbar el turno: se sigue sin contexto compactado.
      console.warn('[memory] contexto sin compactar:', error instanceof Error ? error.message : String(error));
    }

    const input: BridgeInput = {
      chatId,
      message,
      mode,
      agentId,
      area,
      subArea,
      systemPrompt,
      ...(intentionReminder ? { intentionReminder } : {}),
      ...(summaryText ? { summary: summaryText } : {}),
      ...(contextNote ? { contextNote } : {}),
      messages: contextMessages.length > 0 ? contextMessages : undefined,
      maxContextChars: Math.max(4_000, memoryConfig.maxContextTokens * 4),
    };

    const provider = resolveProvider(body.model);
    const wantsMock = provider === 'mock';
    if (wantsMock && mode !== 'agent') {
      return errorResponse(400, 'BAD_REQUEST', 'El modelo mock solo existe en modo agente.');
    }
    if (wantsMock && process.env.NODE_ENV === 'production') {
      return errorResponse(400, 'BAD_REQUEST', 'El modelo mock está deshabilitado en producción.');
    }

    const callModel = async (modelInput: BridgeInput) => {
      if (provider === 'mock') {
        return {
          ok: true as const,
          text: buildMockAgentReply(agentIdentity, modelInput.message, contextMessages.length),
        };
      }
      if (provider === 'openai') {
        const config = readInferenceConfig();
        if (!config.ok) {
          return {
            ok: false as const,
            code: 'INFERENCE_CONFIG_MISSING' as const,
            message: `Falta configuración de inferencia: ${config.missing.join(', ')}.`,
            retryable: false,
          };
        }
        return await callOpenAICompatible({
          config: config.config,
          messages: buildChatMessages(modelInput),
          temperature: inferenceTemperature(),
        });
      }
      if (provider === 'venice') return await callVeniceInference(modelInput);
      return await callOpenClawBridge({
        ...modelInput,
        model: body.model === 'opus' ? 'opus' : 'codex',
      });
    };

    const result = await callModel(input);

    if (!result.ok) {
      return errorResponse(502, result.code, result.message, {
        retryable: result.retryable,
        details: 'attempts' in result ? { attempts: result.attempts } : undefined,
      });
    }

    const toolCalls: Array<{
      tool: string;
      args: Record<string, unknown>;
      ok: boolean;
      error?: string;
      runId?: string;
      activityId?: string;
    }> = [];
    let pendingProposal: {
      id: string;
      expiresAt: number;
      tool: string;
      arguments: Record<string, unknown>;
      summary: string;
    } | null = null;
    let agentFinalText = result.text.trim();
    let lastObservation: string | null = null;

    if (mode === 'agent' && agentTools.length > 0) {
      const harnessScope = agentIdentity?.persona.harnessType ?? null;
      const toolScope = {
        authorized: agentIdentity?.persona.authorized ?? false,
        orchestrator: agentIdentity?.persona.kind === 'orchestrator',
      };
      // El loop aplica al orquestador y a los arneses en proveedores de texto:
      // ambos pueden encadenar lecturas (p. ej. list_extensions → invoke_extension
      // → get_activity_result). Los agentes genéricos no tienen tools.
      // El bridge conserva el flujo de una tool por turno.
      const loopEnabled =
        (provider === 'openai' || provider === 'venice') && agentIdentity?.persona.kind !== 'generic';
      const maxSteps = loopEnabled ? AGENT_LOOP_MAX_STEPS : 1;
      const loopStartedAt = Date.now();
      const loopMessages: NonNullable<BridgeInput['loopMessages']> = [];
      const seenCalls = new Set<string>();
      let readCount = 0;
      let directWriteCount = 0;
      let currentResult = result;
      let step = 0;

      while (true) {
        step += 1;
        const parsedCall = parseToolCall(currentResult.text);

        if (parsedCall.kind === 'none') {
          agentFinalText = stripToolBlocks(currentResult.text);
          break;
        }
        if (parsedCall.kind === 'invalid') {
          agentFinalText = stripToolBlocks(currentResult.text) || `No pude ejecutar la herramienta: ${parsedCall.error}`;
          break;
        }

        const call = parsedCall.call;
        const signature = `${call.tool}:${JSON.stringify(call.args)}`;
        if (seenCalls.has(signature)) {
          agentFinalText = 'Detuve el loop: la misma herramienta se repitió con los mismos argumentos sin progreso.';
          break;
        }
        seenCalls.add(signature);

        const callDef = getAgentTool(call.tool);
        if (!callDef || !isToolAllowedForAgent(callDef.name, harnessScope, toolScope)) {
          agentFinalText = 'Esa herramienta no está disponible para este agente.';
          break;
        }

        if (callDef.kind === 'read') {
          if (readCount >= AGENT_LOOP_MAX_READS) {
            agentFinalText = 'Detuve el loop: se alcanzó el máximo de lecturas para este turno.';
            break;
          }
          const outcome = await executeAgentTool(call, {
            sessionId: agentSessionId,
            harnessType: harnessScope,
            agentKey: agentAuthorId ?? 'agent',
            actorAddress,
            organizationId: org.organizationId,
          });
          readCount += 1;
          const readData = outcome.ok ? (outcome.data as any) : undefined;
          toolCalls.push({
            tool: outcome.tool,
            args: call.args,
            ok: outcome.ok,
            ...(outcome.ok ? {} : { error: outcome.error }),
            ...(typeof readData?.runId === 'string' ? { runId: readData.runId } : {}),
            ...(typeof readData?.activityId === 'string' ? { activityId: readData.activityId } : {}),
          });

          try {
            const data = readData;
            await recordAgentToolCall({
              chatId,
              sessionId: agentSessionId,
              agentKey: agentAuthorId ?? 'agent',
              tool: outcome.tool,
              args: call.args,
              ok: outcome.ok,
              error: outcome.ok ? undefined : outcome.error,
              runId: typeof data?.runId === 'string' ? data.runId : undefined,
              activityId: typeof data?.activityId === 'string' ? data.activityId : undefined,
            });
          } catch {
            // La traza no debe romper la respuesta.
          }

          let observation: string;
          if ((call.tool === 'get_activity_result' || call.tool === 'invoke_extension') && outcome.ok) {
            const resultJson = JSON.stringify(outcome.data, null, 2);
            observation =
              resultJson.length > AGENT_LOOP_MAX_OBSERVATION_CHARS
                ? `${resultJson.slice(0, AGENT_LOOP_MAX_OBSERVATION_CHARS)}\n…(resultado truncado)`
                : resultJson;
          } else {
            observation = summarizeToolOutcome(outcome);
          }
          // Para acompañar una propuesta se usa el resumen determinista, no el
          // JSON crudo de la observación (que puede ser enorme).
          lastObservation = summarizeToolOutcome(outcome);

          if (!loopEnabled) {
            // Conserva el comportamiento previo de una tool por turno para arneses/bridge.
            if (call.tool === 'get_activity_result' && outcome.ok) {
              const nowIso = new Date().toISOString();
              const followUp = await callModel({
                ...input,
                summary: undefined,
                messages: [
                  { authorType: 'human', authorId: 'user', content: message, createdAt: nowIso },
                  {
                    authorType: 'agent',
                    authorId: agentAuthorId ?? 'agent',
                    content: stripToolBlocks(currentResult.text) || `[tool:${call.tool}]`,
                    createdAt: nowIso,
                  },
                ],
                message: [
                  `[Resultado real de la herramienta ${call.tool}]`,
                  observation,
                  '',
                  'Interpreta este resultado real para el usuario: qué encontró, qué significa y cuál es el siguiente paso. No inventes datos.',
                ].join('\n'),
              });
              agentFinalText = followUp.ok
                ? stripToolBlocks(followUp.text) || summarizeToolOutcome(outcome)
                : `${summarizeToolOutcome(outcome)}\n\n(No pude interpretar el resultado con el modelo: ${followUp.message})`;
            } else {
              agentFinalText = summarizeToolOutcome(outcome);
            }
            break;
          }

          if (step >= maxSteps || Date.now() - loopStartedAt > AGENT_LOOP_MAX_MS) {
            agentFinalText = observation;
            break;
          }

          loopMessages.push({ role: 'assistant', content: currentResult.text.trim() });
          loopMessages.push({
            role: 'user',
            content: `[Observación de la herramienta ${call.tool}]\n${observation}`,
          });
          const next = await callModel({ ...input, loopMessages: [...loopMessages] });
          if (!next.ok) {
            agentFinalText = `${observation}\n\nNo pude continuar el loop: ${next.message}`;
            break;
          }
          currentResult = next;
          continue;
        }

        if (callDef.direct) {
          if (directWriteCount >= AGENT_LOOP_MAX_DIRECT_WRITES) {
            agentFinalText = 'Detuve el loop: se alcanzó el máximo de escrituras directas para este turno.';
            break;
          }
          const outcome = await executeConfirmedAgentTool(call, {
            sessionId: agentSessionId,
            organizationId: org.organizationId,
            harnessType: harnessScope,
            agentKey: agentAuthorId ?? 'agent',
          });
          directWriteCount += 1;
          const writeData = outcome.ok ? (outcome.data as any) : undefined;
          toolCalls.push({
            tool: outcome.tool,
            args: call.args,
            ok: outcome.ok,
            ...(outcome.ok ? {} : { error: outcome.error }),
            ...(typeof writeData?.runId === 'string' ? { runId: writeData.runId } : {}),
            ...(typeof writeData?.activityId === 'string' ? { activityId: writeData.activityId } : {}),
          });

          try {
            await recordAgentToolCall({
              chatId,
              sessionId: agentSessionId,
              agentKey: agentAuthorId ?? 'agent',
              tool: outcome.tool,
              args: call.args,
              ok: outcome.ok,
              error: outcome.ok ? undefined : outcome.error,
            });
          } catch {
            // La traza no debe romper la respuesta.
          }

          const observation = summarizeConfirmedToolOutcome(outcome);
          lastObservation = observation;
          if (!outcome.ok || !loopEnabled) {
            agentFinalText = observation;
            break;
          }
          if (step >= maxSteps || Date.now() - loopStartedAt > AGENT_LOOP_MAX_MS) {
            agentFinalText = observation;
            break;
          }

          loopMessages.push({ role: 'assistant', content: currentResult.text.trim() });
          loopMessages.push({
            role: 'user',
            content: `[Observación de la herramienta ${call.tool}]\n${observation}`,
          });
          const next = await callModel({ ...input, loopMessages: [...loopMessages] });
          if (!next.ok) {
            agentFinalText = `${observation}\n\nNo pude continuar el loop: ${next.message}`;
            break;
          }
          currentResult = next;
          continue;
        }

        // Escritura con confirmación: se persiste una propuesta y el loop termina.
        const requestedHarness =
          typeof call.args.harnessType === 'string' ? call.args.harnessType.trim() : '';
        const requestedActivity =
          typeof call.args.activity === 'string' ? call.args.activity.trim() : '';
        const wrongHarness = Boolean(harnessScope && requestedHarness && requestedHarness !== harnessScope);
        const wrongActivity = Boolean(
          harnessScope && requestedActivity && !isActivityForHarness(harnessScope, requestedActivity)
        );

        if (wrongHarness || wrongActivity) {
          agentFinalText = wrongHarness
            ? `Solo puedes asignar actividades del arnés \`${harnessScope}\`.`
            : `La actividad \`${requestedActivity}\` no pertenece al arnés \`${harnessScope}\`.`;
          break;
        }

        const proposalArgs =
          harnessScope && call.tool === 'assign_activity'
            ? { ...call.args, harnessType: harnessScope }
            : call.args;
        const summary = describeToolProposal({ tool: call.tool, args: proposalArgs });
        let createdProposal: { proposalId: string; expiresAt: number };
        try {
          createdProposal = await createAgentToolProposal({
            chatId,
            agentKey: agentAuthorId ?? '',
            tool: call.tool,
            args: proposalArgs,
            summary,
          });
        } catch (err) {
          return errorResponse(502, 'CONVEX_ERROR', 'No se pudo persistir la propuesta.', {
            retryable: true,
            details: err instanceof Error ? err.message : String(err),
          });
        }

        pendingProposal = {
          id: createdProposal.proposalId,
          expiresAt: createdProposal.expiresAt,
          tool: call.tool,
          arguments: proposalArgs,
          summary,
        };
        agentFinalText = [
          ...(lastObservation
            ? ['Resultado real de la herramienta:', compactObservation(lastObservation), '']
            : []),
          `Propongo ejecutar \`${call.tool}\`:`,
          summary,
          '',
          'No se ha ejecutado nada. Usa “Confirmar” para ejecutarlo o “Cancelar” para descartarlo.',
        ].join('\n');
        break;
      }
    }

    const turnMeta =
      mode === 'agent'
        ? buildTurnMeta({
            tools: toolCalls.map((call) => ({
              tool: call.tool,
              ok: call.ok,
              ...(call.error ? { error: call.error } : {}),
              ...(call.runId ? { runId: call.runId } : {}),
              ...(call.activityId ? { activityId: call.activityId } : {}),
            })),
            proposal: pendingProposal !== null,
            mock: wantsMock,
          })
        : null;

    const parsed =
      mode === 'agent'
        ? { displayText: agentFinalText, architectPayload: null as Record<string, unknown> | null }
        : parseAvrilAssistantReply(result.text);
    const displayText = parsed.displayText;
    const architectPayload = parsed.architectPayload;

    try {
      await sendAgentMessage({
        chatId,
        content: displayText,
        authorId: agentAuthorId ?? 'AvrilAgent',
        ...(turnMeta ? { meta: turnMeta } : {}),
      });
    } catch (err) {
      return errorResponse(502, 'CONVEX_ERROR', 'Agent reply received but failed to persist.', {
        retryable: true,
        details: err instanceof Error ? err.message : String(err),
      });
    }

    let ignitionReady = false;
    if (mode === 'architect' && architectPayload !== null) {
      const extracted = extractDraftFromArchitectPayload(architectPayload);
      if (extracted) {
        ignitionReady = extracted.nextStatus === 'ready';
        try {
          const organizationId = org.organizationId;
          await upsertChatIgnitionDraft({
            organizationId,
            chatId,
            phase: extracted.phase,
            captured: extracted.captured,
            ignitionPrompt: extracted.ignitionPrompt,
            handoffPayload: extracted.handoffPayload,
            lastArchitectPayload: architectPayload,
            nextStatus: extracted.nextStatus,
          });
        } catch {
          /* draft persistence must not break chat */
        }
      }
    }

    if (mode === 'architect' && isFolderAgentBriefMessage(message)) {
      try {
        const organizationId = org.organizationId;
        const capturedFromJson =
          architectPayload !== null &&
          typeof architectPayload.captured === 'object' &&
          architectPayload.captured !== null &&
          !Array.isArray(architectPayload.captured)
            ? (architectPayload.captured as Record<string, unknown>)
            : undefined;

        const h1Title = message.match(/^#\s+(.+)$/m)?.[1]?.trim().replace(/\s+/g, ' ');
        const h1Company =
          h1Title &&
          !/^agent\s*brief\b/i.test(h1Title) &&
          !/^(conservative|balanced|ambitious)$/i.test(h1Title)
            ? h1Title.slice(0, 56)
            : undefined;

        const ideaFromBrief =
          message.match(/^(?:company|venture|project|startup|idea)\s*(?:name)?\s*[:\-–]\s*(.+)$/im)?.[1]?.trim() ||
          message
            .split(/\n/)
            .map((l) => l.trim())
            .find(
              (l) =>
                l.length >= 4 &&
                !/^#+\s*/.test(l) &&
                !/^\*\*.+\*\*:?\s*$/.test(l) &&
                !/^[A-Za-z][\w\s/()&-]{2,70}:\s*$/.test(l) &&
                !/^agent\s*brief\b/i.test(l.replace(/^#+\s*/, '')),
            );

        const companyGuess =
          (typeof capturedFromJson?.companyName === 'string' && capturedFromJson.companyName.trim()) ||
          h1Company ||
          (typeof capturedFromJson?.rawIdea === 'string' && capturedFromJson.rawIdea.trim()) ||
          ideaFromBrief;

        await upsertChatIgnitionDraft({
          organizationId,
          chatId,
          phase: 'handoff_ready',
          captured: {
            ...(capturedFromJson ?? {}),
            ...(companyGuess
              ? {
                  companyName:
                    (typeof capturedFromJson?.companyName === 'string' && capturedFromJson.companyName.trim()) ||
                    companyGuess.slice(0, 56),
                  rawIdea:
                    (typeof capturedFromJson?.rawIdea === 'string' && capturedFromJson.rawIdea.trim()) ||
                    companyGuess,
                }
              : {}),
          },
          ignitionPrompt: message,
          handoffPayload: {
            kind: 'chat_intake_brief_v1',
            ...(companyGuess ? { companyName: companyGuess.slice(0, 56) } : {}),
            intakeSource: 'chat_intake',
          },
          lastArchitectPayload: architectPayload ?? undefined,
          nextStatus: 'ready',
        });
        ignitionReady = true;
      } catch {
        /* draft persistence must not break chat */
      }
    }

    return NextResponse.json({
      ok: true,
      mode,
      chatId,
      ...(agentAuthorId ? { agentKey: agentAuthorId } : {}),
      ...(toolCalls.length ? { toolCalls } : {}),
      ...(pendingProposal ? { requiresConfirmation: true, proposal: pendingProposal } : {}),
      ...(turnMeta ? { meta: turnMeta } : {}),
      provider,
      reply: displayText,
      ...(mode === 'architect' && architectPayload !== null ? { architectPayload } : {}),
      ...(ignitionReady ? { ignitionReady: true } : {}),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown server error';
    return errorResponse(500, 'INTERNAL_ERROR', message, { retryable: true });
  }
}
