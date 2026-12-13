'use client';

import { useCallback, useEffect, useState } from 'react';
import { GlassPanel } from '@/components/patterns/glass-panel';

const DASHBOARD_TOKEN = process.env.NEXT_PUBLIC_DASHBOARD_APP_TOKEN ?? '';

function authHeaders(): Record<string, string> {
  return DASHBOARD_TOKEN ? { 'x-dashboard-token': DASHBOARD_TOKEN } : {};
}

type ConnectionStatus = {
  connected: boolean;
  status: string;
  configured?: boolean;
  missing?: string[];
  accountLabel: string | null;
  expiresAt: number | null;
  lastError: string | null;
};

type Notice = { kind: 'ok' | 'error' | 'info'; text: string } | null;

type Props = {
  /** digitalocean | google (extensible). */
  provider?: string;
  label?: string;
  description?: string;
  /** Body para /api/orchestration/extensions/discover. */
  discoverPayload?: Record<string, unknown>;
  notice?: Notice;
  onNotice?: (notice: Notice) => void;
};

function formatExpiry(expiresAt: number | null): string | null {
  if (!expiresAt) return null;
  try {
    return new Date(expiresAt).toLocaleString();
  } catch {
    return null;
  }
}

function defaultDiscoverPayload(provider: string): Record<string, unknown> {
  if (provider === 'google') {
    return { authMode: 'oauth', authProvider: 'google' };
  }
  return {
    key: 'digitalocean-action-gateway',
    name: 'DigitalOcean Action Gateway',
    authMode: 'oauth',
    authProvider: provider,
  };
}

/**
 * Conexión OAuth de la organización.
 *
 * - Solo muestra estado; los tokens viven en el servidor.
 * - "Descubrir" registra las tools read-only como capacidades de la organización.
 * - Conectar/desconectar exige rol admin (lo revalida Convex).
 */
export default function OAuthConnectionPanel({
  provider = 'digitalocean',
  label,
  description,
  discoverPayload,
  notice,
  onNotice,
}: Props) {
  const [status, setStatus] = useState<ConnectionStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Notice>(notice ?? null);

  const title = label ?? (provider === 'google' ? 'Google Workspace' : 'DigitalOcean Action Gateway');
  const helper =
    description ??
    (provider === 'google'
      ? 'Solo lectura. Conecta la cuenta de Google que la organización autoriza; los agentes verán lo que esa cuenta pueda ver.'
      : 'Conexión OAuth de la organización con el Action Gateway. Solo se habilitan herramientas de lectura.');

  const publish = useCallback(
    (next: Notice) => {
      setMessage(next);
      onNotice?.(next);
    },
    [onNotice],
  );


  const refresh = useCallback(async () => {
    try {
      const response = await fetch(`/api/oauth/${encodeURIComponent(provider)}/status`, {
        cache: 'no-store',
        credentials: 'include',
        headers: authHeaders(),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || body?.ok !== true) {
        setStatus(null);
        return;
      }
      setStatus({
        connected: body.connected === true,
        status: String(body.status ?? 'disconnected'),
        accountLabel: body.accountLabel ?? null,
        expiresAt: typeof body.expiresAt === 'number' ? body.expiresAt : null,
        lastError: body.lastError ?? null,
        configured: body.configured !== false,
        missing: Array.isArray(body.missing) ? body.missing : [],
      });
    } catch {
      setStatus(null);
    } finally {
      setLoading(false);
    }
  }, [provider]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function disconnect() {
    setBusy(true);
    publish(null);
    try {
      const response = await fetch(`/api/oauth/${encodeURIComponent(provider)}/disconnect`, {
        method: 'POST',
        cache: 'no-store',
        credentials: 'include',
        headers: authHeaders(),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || body?.ok !== true) throw new Error('disconnect_failed');
      await refresh();
      publish({
        kind: 'ok',
        text: body.remoteGrantRevoked
          ? 'Conexión eliminada y consentimiento revocado en el proveedor.'
          : 'Conexión eliminada del workspace. El proveedor no confirmó la revocación remota.',
      });
    } catch {
      publish({ kind: 'error', text: 'No se pudo desconectar la cuenta. Revisa tu rol o inténtalo de nuevo.' });
    } finally {
      setBusy(false);
    }
  }

  async function discover() {
    setBusy(true);
    publish(null);
    try {
      const response = await fetch('/api/orchestration/extensions/discover', {
        method: 'POST',
        cache: 'no-store',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify(discoverPayload ?? defaultDiscoverPayload(provider)),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || body?.ok !== true) {
        const code = body?.error?.code ?? 'DISCOVERY_FAILED';
        throw new Error(String(code));
      }
      const extensionCount = Array.isArray(body.extensions) ? body.extensions.length : 0;
      const toolCount = Array.isArray(body.tools)
        ? body.tools.length
        : Array.isArray(body.extensions)
          ? body.extensions.reduce((sum: number, extension: { tools?: unknown[] }) => sum + (extension.tools?.length ?? 0), 0)
          : 0;
      publish({
        kind: 'ok',
        text:
          extensionCount > 0
            ? `Registrados ${extensionCount} pack(s) con ${toolCount} herramienta(s) de solo lectura. Asígnalos a los agentes que los necesiten.`
            : `Capacidad registrada con ${toolCount} herramienta(s) de solo lectura. Asígnalas a un agente desde Extensions.`,
      });
    } catch (error) {
      const code = error instanceof Error ? error.message : 'DISCOVERY_FAILED';
      const text =
        code === 'OAUTH_NOT_CONNECTED'
          ? 'Conecta primero la cuenta antes de descubrir herramientas.'
          : code === 'OAUTH_REAUTH_REQUIRED'
            ? 'La conexión caducó o fue revocada. Vuelve a conectar la cuenta.'
            : code === 'GOOGLE_SCOPES_MISSING'
              ? 'La cuenta no concedió los scopes necesarios. Reconecta y acepta los permisos de lectura.'
              : code === 'MCP_NO_READ_ONLY_TOOLS'
                ? 'El proveedor no expuso herramientas de solo lectura.'
                : 'No se pudo descubrir el catálogo del proveedor.';
      publish({ kind: 'error', text });
    } finally {
      setBusy(false);
    }
  }

  const expiry = formatExpiry(status?.expiresAt ?? null);
  const needsReauth = status?.status === 'reauth_required' || status?.status === 'error';
  const notConfigured = status?.configured === false;
  const missingVars = (status?.missing ?? []).join(', ');

  return (
    <GlassPanel className="space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium">{title}</p>
          <p className="text-xs text-muted-foreground">
            {loading
              ? 'Consultando conexión…'
              : status?.connected
                ? `Conectado${status.accountLabel ? ` · ${status.accountLabel}` : ''}${expiry ? ` · token válido hasta ${expiry}` : ''}`
                : needsReauth
                  ? 'La conexión necesita reconectarse (token caducado o revocado).'
                  : 'Sin conexión OAuth para esta organización.'}
          </p>
          {notConfigured ? (
            <p className="mt-1 text-xs text-amber-600">
              Google Workspace directo no está configurado{missingVars ? ` (falta ${missingVars})` : ''}. Para Gmail usa
              DigitalOcean Action Gateway; para Drive/Calendar configura la app OAuth de Google.
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {notConfigured ? (
            <span className="inline-flex items-center rounded-md border px-3 py-2 text-sm font-medium opacity-50">
              No configurado
            </span>
          ) : (
            <a
              href={`/api/oauth/${encodeURIComponent(provider)}/start`}
              className="inline-flex items-center rounded-md border px-3 py-2 text-sm font-medium hover:bg-muted"
            >
              {status?.connected || needsReauth ? 'Reconectar cuenta' : 'Conectar cuenta'}
            </a>
          )}
          {status?.connected ? (
            <>
              <button
                type="button"
                onClick={() => void discover()}
                disabled={busy}
                className="inline-flex items-center rounded-md border px-3 py-2 text-sm font-medium hover:bg-muted disabled:opacity-50"
              >
                Descubrir herramientas
              </button>
              <button
                type="button"
                onClick={() => void disconnect()}
                disabled={busy}
                className="inline-flex items-center rounded-md border px-3 py-2 text-sm font-medium hover:bg-muted disabled:opacity-50"
              >
                {busy ? 'Desconectando…' : 'Desconectar'}
              </button>
            </>
          ) : null}
        </div>
      </div>
      {message ? (
        <p
          role="status"
          className={message.kind === 'error' ? 'text-xs text-red-600' : 'text-xs text-muted-foreground'}
        >
          {message.text}
        </p>
      ) : null}
      <p className="text-[11px] text-muted-foreground">
        {helper} El token se guarda cifrado y solo lo usan el servidor y el worker. Cualquier acción de
        escritura requiere aprobación humana fuera de este panel.
      </p>
    </GlassPanel>
  );
}
