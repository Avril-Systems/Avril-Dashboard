'use client';

import { useCallback, useEffect, useState } from 'react';
import type { ActionBlock } from '@/src/modules/generativeUi/schema';

type ActionStatus = ActionBlock['props']['status'];
import { BlockShell } from './block-shell';
import { ToneChip } from './tones';
import { useGenUiActions, type ChatActionIntent } from './actions-context';
import { useMessageId } from './message-context';

const STATUS_LABEL: Record<string, string> = {
  connected: 'Conectado',
  pending: 'Pendiente de autorizar',
  disconnected: 'Sin conectar',
  not_provisioned: 'Gateway sin activar',
  requested: 'Solicitud enviada',
  blocked: 'No disponible',
  expired: 'Expirado',
};

const STATUS_TONE: Record<string, 'success' | 'warning' | 'danger' | 'neutral'> = {
  connected: 'success',
  pending: 'warning',
  disconnected: 'neutral',
  not_provisioned: 'neutral',
  requested: 'warning',
  blocked: 'danger',
  expired: 'neutral',
};

function scopeLabel(scope: string): string {
  const tail = scope.split('/').filter(Boolean).pop() ?? scope;
  return tail.replace(/\.readonly$/, '').replace(/_/g, ' ');
}

/**
 * Acción `connect_integration` compartida por OfficeAgentChat y /chats.
 * No conoce proveedores concretos: source/provider vienen del servidor.
 */
export function ConnectIntegrationCard({ block }: { block: ActionBlock }) {
  const actions = useGenUiActions();
  const messageId = useMessageId();
  const { displayName, source, provider, scopes, canConnect, canRequest, requiresRole, actionId } = block.props;
  const [status, setStatus] = useState(block.props.status);
  const [assigned, setAssigned] = useState(block.props.assigned === true);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<{ connectUrl: string | null; verificationCode: string | null } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const poll = useCallback(async () => {
    try {
      const params = new URLSearchParams({ source, provider });
      if (actions?.sessionId) params.set('sessionId', actions.sessionId);
      if (actions?.agentKey) params.set('agentKey', actions.agentKey);
      const response = await fetch(`/api/integrations/status?${params.toString()}`, {
        cache: 'no-store',
        credentials: 'include',
      });
      const body = await response.json().catch(() => null);
      if (response.ok && body?.ok) {
        setStatus(body.status as ActionStatus);
        if (body.assigned === true) setAssigned(true);
        if (body.status === 'connected') setLink(null);
      }
    } catch {
      // silencio: el siguiente tick reintenta
    }
  }, [source, provider, actions?.sessionId, actions?.agentKey]);

  useEffect(() => {
    void poll();
    if (assigned) return;
    const timer = setInterval(() => void poll(), 5000);
    return () => clearInterval(timer);
  }, [status, assigned, poll]);

  async function run(intent: ChatActionIntent) {
    if (!actions?.onAction || !messageId || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await actions.onAction(messageId, actionId, intent);
      if (!result.ok) {
        setError(result.error?.message ?? 'No se pudo ejecutar la acción.');
        return;
      }
      if (result.status) setStatus(result.status as ActionStatus);
      if (result.assigned === true) setAssigned(true);
      if (result.connectUrl) {
        setLink({ connectUrl: result.connectUrl, verificationCode: result.verificationCode ?? null });
      }
      if (result.message) setNotice(result.message);
      if (result.status === 'requested') setNotice('Solicitud enviada. Un owner o admin debe autorizarla.');
    } catch {
      setError('No se pudo ejecutar la acción.');
    } finally {
      setBusy(false);
    }
  }

  const tone = STATUS_TONE[status] ?? 'neutral';
  const label = STATUS_LABEL[status] ?? status;
  const connected = status === 'connected';

  return (
    <BlockShell title={`Conectar ${displayName}`} subtitle={`${source} · ${provider}`} sources={block.sources}>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <ToneChip tone={tone}>{label}</ToneChip>
        <span className="text-[9px] text-muted-foreground">
          Permisos: {scopes?.length ? scopes.slice(0, 4).map(scopeLabel).join(', ') : 'solo lectura'}
        </span>
      </div>

      <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
        {connected
          ? assigned
            ? `${displayName} está conectado y habilitado para este agente. Puedes continuar.`
            : `${displayName} está conectado. Habilítalo para este agente para que el orquestador pueda consultar sus datos.`
          : status === 'pending'
            ? 'Falta autorizar en el proveedor. Abre el enlace y compara el código antes de aprobar.'
            : status === 'expired'
              ? 'La autorización expiró. Reábrela para generar un enlace nuevo.'
              : status === 'requested'
              ? 'La solicitud quedó registrada en el chat; un owner o admin puede conectar el servicio.'
              : `Avril necesita acceso de solo lectura a ${displayName}. La autorización la das tú; el modelo nunca ve credenciales.`}
      </p>

      {link?.connectUrl ? (
        <div className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-[10px]">
          <a href={link.connectUrl} target="_blank" rel="noreferrer" className="break-all underline">
            Abrir autorización de {displayName}
          </a>
          {link.verificationCode ? (
            <p className="mt-1">
              Código: <span className="font-mono">{link.verificationCode}</span>
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="mt-2 flex flex-wrap gap-1.5">
        {connected && assigned ? (
          <button
            type="button"
            onClick={() => messageId && actions?.onContinue?.(messageId, actionId, block.props.continuation)}
            disabled={!actions?.onContinue || !messageId || busy}
            className="rounded-full border border-brand/40 bg-brand/10 px-3 py-1 text-[11px] text-brand disabled:opacity-50"
          >
            Continuar
          </button>
        ) : null}

        {connected && !assigned ? (
          block.props.canEnable ? (
            <button
              type="button"
              onClick={() => void run('enable')}
              disabled={busy || !actions?.onAction || !messageId}
              className="rounded-full border border-brand/40 bg-brand/10 px-3 py-1 text-[11px] text-brand disabled:opacity-50"
            >
              {busy ? 'Habilitando…' : 'Habilitar para este agente'}
            </button>
          ) : block.props.canRequestEnable ? (
            <button
              type="button"
              onClick={() => void run('request')}
              disabled={busy || !actions?.onAction || !messageId}
              className="rounded-full border px-3 py-1 text-[11px] text-muted-foreground hover:text-foreground disabled:opacity-50"
            >
              {busy ? 'Enviando…' : 'Solicitar habilitación'}
            </button>
          ) : null
        ) : null}

        <button
          type="button"
          onClick={() => void poll()}
          disabled={busy}
          className="rounded-full border px-3 py-1 text-[11px] text-muted-foreground hover:text-foreground disabled:opacity-50"
        >
          Actualizar estado
        </button>
        {!connected && (status === 'pending' || status === 'disconnected' || status === 'not_provisioned' || status === 'expired') ? (
          canConnect ? (
            <button
              type="button"
              onClick={() => void run('connect')}
              disabled={busy || !actions?.onAction || !messageId}
              className="rounded-full border border-brand/40 bg-brand/10 px-3 py-1 text-[11px] text-brand disabled:opacity-50"
            >
              {busy ? 'Conectando…' : status === 'not_provisioned' ? 'Activar y conectar' : status === 'pending' || status === 'expired' ? 'Reabrir autorización' : 'Conectar'}
            </button>
          ) : canRequest ? (
            <button
              type="button"
              onClick={() => void run('request')}
              disabled={busy || !actions?.onAction || !messageId}
              className="rounded-full border px-3 py-1 text-[11px] text-muted-foreground hover:text-foreground disabled:opacity-50"
            >
              {busy ? 'Enviando…' : 'Solicitar autorización'}
            </button>
          ) : (
            <span className="text-[10px] text-muted-foreground">
              Requiere rol {requiresRole === 'admin' ? 'owner o admin' : requiresRole}.
            </span>
          )
        ) : null}
      </div>

      {notice ? <p className="mt-2 text-[10px] text-muted-foreground">{notice}</p> : null}
      {error ? <p className="mt-2 text-[10px] text-danger">{error}</p> : null}
    </BlockShell>
  );
}
