import { NextResponse } from 'next/server';
import {
  readActiveOrg,
  sessionBelongsToOrg,
  unauthorizedResponse,
} from '@/src/lib/orgSession';
import {
  getAgentChat,
  listChats,
  listMessages,
  sendMessage,
} from '@/src/lib/convexServer';
import { isSafeId } from '@/src/lib/swarmyServer';
import { assertExtensionAdmin } from '@/src/lib/swarmyServer';
import { oauthError, oauthRateLimited, sensitive } from '@/src/lib/oauth/http';
import { getIntegrationState } from '@/src/lib/integrations/status';
import { findPersistedAction, isActionExpired } from '@/src/lib/integrations/actions';
import {
  CapabilityAssignmentError,
  ensureIntegrationCapability,
} from '@/src/lib/integrations/capabilityAssignment';
import {
  connectDigitalOceanProvider,
  connectGoogleProvider,
  IntegrationConnectionError,
} from '@/src/lib/gateway/connection';

export const dynamic = 'force-dynamic';

type Body = {
  chatId?: string;
  messageId?: string;
  actionId?: string;
  intent?: 'connect' | 'request' | 'enable';
  sessionId?: string;
  agentKey?: string;
};

/**
 * Ejecuta una acción persistida en `messages.meta.genui`.
 *
 * El cliente solo envía IDs. El servidor revalida chat/organización/rol,
 * vigencia, estado real e idempotencia antes de ejecutar.
 */
export async function POST(req: Request) {
  const session = readActiveOrg(req);
  if (!session) {
    return unauthorizedResponse();
  }
  if (oauthRateLimited(req, 'chat-action', 30)) {
    return oauthError(429, 'RATE_LIMITED', 'Demasiadas acciones seguidas.');
  }

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return oauthError(400, 'BAD_REQUEST', 'JSON inválido.');
  }

  const chatId = body.chatId?.trim() ?? '';
  const messageId = body.messageId?.trim() ?? '';
  const actionId = body.actionId?.trim() ?? '';
  const intent = body.intent === 'request' ? 'request' : body.intent === 'enable' ? 'enable' : 'connect';
  if (!isSafeId(chatId) || !isSafeId(actionId) || !messageId) {
    return oauthError(400, 'BAD_REQUEST', 'chatId, messageId y actionId son obligatorios.');
  }

  // Pertenencia del chat a la organización y al agente/sesión cuando aplica.
  if (body.sessionId && body.agentKey) {
    if (!isSafeId(body.sessionId) || !isSafeId(body.agentKey)) {
      return oauthError(400, 'BAD_REQUEST', 'sessionId/agentKey inválidos.');
    }
    if (!(await sessionBelongsToOrg(body.sessionId, session.organizationId))) {
      return oauthError(403, 'FORBIDDEN', 'La sesión no pertenece a tu organización.');
    }
    const resolved = await getAgentChat({ sessionId: body.sessionId, agentKey: body.agentKey });
    if (!resolved || resolved.chatId !== chatId) {
      return oauthError(404, 'CHAT_NOT_FOUND', 'El chat no pertenece a esa sesión/agente.');
    }
  } else {
    const chats = await listChats({ organizationId: session.organizationId });
    if (!Array.isArray(chats) || !chats.some((chat: any) => String(chat?._id) === chatId)) {
      return oauthError(404, 'CHAT_NOT_FOUND', 'El chat no pertenece a tu organización.');
    }
  }

  let messages: any[] = [];
  try {
    messages = (await listMessages({ chatId })) as any[];
  } catch {
    return oauthError(502, 'CHAT_LOAD_FAILED', 'No se pudo cargar el mensaje.');
  }
  const message = messages.find((row) => String(row?._id) === messageId);
  if (!message || message.authorType !== 'agent') {
    return oauthError(404, 'MESSAGE_NOT_FOUND', 'La acción no pertenece a un mensaje del agente.');
  }

  const persisted = findPersistedAction(message?.meta?.genui, actionId);
  if (!persisted) {
    return oauthError(404, 'ACTION_NOT_FOUND', 'La acción no existe en este mensaje.');
  }
  const action = persisted.block;
  if (isActionExpired(action)) {
    return oauthError(409, 'ACTION_EXPIRED', 'La acción expiró; pide al agente que la proponga de nuevo.');
  }
  if (action.props.kind !== 'connect_integration') {
    return oauthError(400, 'ACTION_UNSUPPORTED', 'Tipo de acción no soportado.');
  }

  const live = await getIntegrationState({
    source: action.props.source,
    provider: action.props.provider,
    organizationId: session.organizationId,
    actorAddress: session.address,
    role: session.role,
  }).catch(() => null);
  if (!live) {
    return oauthError(502, 'INTEGRATION_STATUS_FAILED', 'No se pudo verificar el estado de la integración.');
  }

  if (live.status === 'connected' && intent === 'connect') {
    return sensitive(
      NextResponse.json({
        ok: true,
        status: 'connected',
        source: live.source,
        provider: live.provider,
        connectUrl: null,
        verificationCode: null,
      }),
    );
  }
  if (live.status === 'blocked') {
    return oauthError(409, 'INTEGRATION_BLOCKED', 'La integración no está disponible para esta organización.');
  }

  if (intent === 'enable') {
    if (session.role !== 'owner' && session.role !== 'admin') {
      return oauthError(403, 'FORBIDDEN', 'Solo owner o admin pueden habilitar capacidades.');
    }
    if (!body.sessionId || !body.agentKey) {
      return oauthError(400, 'SESSION_REQUIRED', 'Habilitar una capacidad requiere sesión y agente.');
    }
    if (live.status !== 'connected') {
      return oauthError(409, 'INTEGRATION_NOT_CONNECTED', 'Conecta la integración antes de habilitarla.');
    }
    try {
      await assertExtensionAdmin(session.organizationId, session.address);
      const result = await ensureIntegrationCapability({
        organizationId: session.organizationId,
        actorAddress: session.address,
        sessionId: body.sessionId,
        agentKey: body.agentKey,
        source: live.source,
        provider: live.provider,
      });
      return sensitive(
        NextResponse.json({
          ok: true,
          status: 'connected',
          assigned: true,
          alreadyAssigned: result.alreadyAssigned,
          tools: result.tools,
          source: live.source,
          provider: live.provider,
          connectUrl: null,
          verificationCode: null,
        }),
      );
    } catch (error) {
      if (error instanceof CapabilityAssignmentError) {
        return oauthError(409, error.code, error.message);
      }
      return oauthError(502, 'CAPABILITY_ENABLE_FAILED', 'No se pudo habilitar la capacidad.');
    }
  }

  if (intent === 'request') {
    if (session.role !== 'operator') {
      return oauthError(403, 'FORBIDDEN', 'Solo un operator puede solicitar autorización.');
    }
    try {
      await sendMessage({
        chatId,
        authorId: session.address,
        content: [
          `Solicitud de conexión/habilitación: ${live.displayName} (${live.source}/${live.provider}).`,
          'Un owner o admin debe autorizarla desde Ajustes → Herramientas y MCPs conectados.',
          `Acción: ${actionId}.`,
        ].join(' '),
      });
    } catch {
      return oauthError(502, 'REQUEST_FAILED', 'No se pudo registrar la solicitud en el chat.');
    }
    return sensitive(
      NextResponse.json({
        ok: true,
        status: 'requested',
        source: live.source,
        provider: live.provider,
        message: 'Solicitud registrada en el chat.',
      }),
    );
  }

  if (!live.canConnect) {
    return oauthError(403, 'FORBIDDEN', 'Solo owner o admin pueden conectar integraciones.');
  }

  // Revalidación real de rol admin contra Convex (no solo la cookie).
  try {
    await assertExtensionAdmin(session.organizationId, session.address);
  } catch {
    return oauthError(403, 'FORBIDDEN', 'Tu rol no permite conectar integraciones.');
  }

  try {
    const result =
      live.source === 'google'
        ? await connectGoogleProvider({
            organizationId: session.organizationId,
            actorAddress: session.address,
            provider: live.provider,
            role: session.role,
          })
        : await connectDigitalOceanProvider({
            organizationId: session.organizationId,
            actorAddress: session.address,
            provider: live.provider,
          });
    return sensitive(
      NextResponse.json({
        ok: true,
        source: result.source,
        provider: result.provider,
        status: result.status,
        connectUrl: result.connectUrl,
        verificationCode: result.verificationCode,
      }),
    );
  } catch (error) {
    if (error instanceof IntegrationConnectionError) {
      return oauthError(error.status, error.code, error.message);
    }
    return oauthError(502, 'CONNECTION_FAILED', 'No se pudo iniciar la conexión.');
  }
}
