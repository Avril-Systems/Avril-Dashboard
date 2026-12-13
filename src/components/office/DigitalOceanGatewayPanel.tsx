'use client';

import { useCallback, useEffect, useState } from 'react';
import { GlassPanel } from '@/components/patterns/glass-panel';

const DASHBOARD_TOKEN = process.env.NEXT_PUBLIC_DASHBOARD_APP_TOKEN ?? '';

function authHeaders(): Record<string, string> {
  return DASHBOARD_TOKEN ? { 'x-dashboard-token': DASHBOARD_TOKEN } : {};
}

type Connection = { id: string; provider: string; status: string };
type Status = {
  active: boolean;
  actorId?: string;
  endpointUrl?: string;
  connections: Connection[];
};
type Notice = { kind: 'ok' | 'error' | 'info'; text: string } | null;
type ConnectResult = { provider: string; status: string; connectUrl: string | null; verificationCode: string | null };

/**
 * DigitalOcean Action Gateway gestionado por Avril.
 *
 * - Activa el endpoint de la organización (actor derivado server-side).
 * - Conecta proveedores externos con enlace + código; el token lo custodia DO.
 * - Solo lectura: action_invoke y action_code están denegados por política.
 */
export default function DigitalOceanGatewayPanel({
  notice,
  onNotice,
}: {
  notice?: Notice;
  onNotice?: (notice: Notice) => void;
}) {
  const [status, setStatus] = useState<Status | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [provider, setProvider] = useState('gmail');
  const [connectResult, setConnectResult] = useState<ConnectResult | null>(null);
  const [message, setMessage] = useState<Notice>(notice ?? null);

  const publish = useCallback(
    (next: Notice) => {
      setMessage(next);
      onNotice?.(next);
    },
    [onNotice],
  );

  const refresh = useCallback(async () => {
    try {
      const response = await fetch('/api/integrations/digitalocean/status', {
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
        active: body.active === true,
        actorId: body.actorId ?? undefined,
        endpointUrl: body.endpointUrl ?? undefined,
        connections: Array.isArray(body.connections) ? body.connections : [],
      });
    } catch {
      setStatus(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function activate() {
    setBusy(true);
    publish(null);
    try {
      const response = await fetch('/api/integrations/digitalocean/provision', {
        method: 'POST',
        cache: 'no-store',
        credentials: 'include',
        headers: authHeaders(),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || body?.ok !== true) {
        const code = body?.error?.code ?? 'provision_failed';
        const reason = body?.error?.reason ? ` · ${body.error.reason}` : '';
        throw new Error(`${code}${reason}`);
      }
      await refresh();
      publish({
        kind: 'ok',
        text: body.created
          ? `Integración activa con ${body.tools} herramienta(s) de solo lectura.`
          : 'La integración ya estaba activa; no se crearon recursos.',
      });
    } catch (error) {
      publish({
        kind: 'error',
        text: `No se pudo activar: ${error instanceof Error ? error.message : 'error desconocido'}`,
      });
    } finally {
      setBusy(false);
    }
  }

  async function connect() {
    setBusy(true);
    publish(null);
    setConnectResult(null);
    try {
      const response = await fetch('/api/integrations/digitalocean/connections', {
        method: 'POST',
        cache: 'no-store',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ provider }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || body?.ok !== true) throw new Error(body?.error?.code ?? 'connect_failed');
      setConnectResult({
        provider: body.provider,
        status: body.status,
        connectUrl: body.connectUrl ?? null,
        verificationCode: body.verificationCode ?? null,
      });
      await refresh();
      publish(
        body.existing
          ? { kind: 'info', text: `Ya existe una conexión de ${body.provider} (${body.status}).` }
          : { kind: 'ok', text: 'Enlace de conexión generado. Compáralo con el código antes de autorizar.' },
      );
    } catch {
      publish({ kind: 'error', text: 'No se pudo iniciar la conexión del proveedor.' });
    } finally {
      setBusy(false);
    }
  }

  async function disconnect(connection: Connection) {
    setBusy(true);
    publish(null);
    try {
      const params = new URLSearchParams({ provider: connection.provider, connectionId: connection.id });
      const response = await fetch(`/api/integrations/digitalocean/connections?${params.toString()}`, {
        method: 'DELETE',
        cache: 'no-store',
        credentials: 'include',
        headers: authHeaders(),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || body?.ok !== true) throw new Error('disconnect_failed');
      await refresh();
      publish({ kind: 'ok', text: `Conexión de ${connection.provider} eliminada en DigitalOcean.` });
    } catch {
      publish({ kind: 'error', text: 'No se pudo desconectar el proveedor.' });
    } finally {
      setBusy(false);
    }
  }

  const active = status?.active === true;

  return (
    <GlassPanel className="space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium">DigitalOcean Action Gateway</p>
          <p className="text-xs text-muted-foreground">
            {loading
              ? 'Consultando integración…'
              : active
                ? `Activa · actor ${status?.actorId ?? '—'} · ${status?.connections.length ?? 0} conexión(es)`
                : 'Sin activar para esta organización.'}
          </p>
        </div>
        {!active ? (
          <button
            type="button"
            onClick={() => void activate()}
            disabled={busy}
            className="inline-flex items-center rounded-md border px-3 py-2 text-sm font-medium hover:bg-muted disabled:opacity-50"
          >
            {busy ? 'Activando…' : 'Activar integración'}
          </button>
        ) : null}
      </div>

      {active ? (
        <>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs text-muted-foreground">
              Proveedor
              <input
                value={provider}
                onChange={(event) => setProvider(event.target.value.toLowerCase())}
                className="ml-2 rounded-md border bg-background px-2 py-1 text-sm"
                placeholder="gmail"
              />
            </label>
            <button
              type="button"
              onClick={() => void connect()}
              disabled={busy || !provider}
              className="inline-flex items-center rounded-md border px-3 py-2 text-sm font-medium hover:bg-muted disabled:opacity-50"
            >
              {busy ? 'Conectando…' : 'Conectar cuenta'}
            </button>
            <button
              type="button"
              onClick={() => void refresh()}
              disabled={busy}
              className="inline-flex items-center rounded-md border px-3 py-2 text-sm font-medium hover:bg-muted disabled:opacity-50"
            >
              Verificar estado
            </button>
          </div>

          {connectResult?.connectUrl ? (
            <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-xs">
              <p className="font-medium">Autoriza en {connectResult.provider}</p>
              <a
                href={connectResult.connectUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-1 inline-block break-all underline"
              >
                Abrir enlace de conexión
              </a>
              {connectResult.verificationCode ? (
                <p className="mt-1">
                  Código de verificación: <span className="font-mono">{connectResult.verificationCode}</span>
                </p>
              ) : null}
              <p className="mt-1 text-muted-foreground">
                Compara el código en la página de DigitalOcean antes de aprobar. Avril no guarda este enlace.
              </p>
            </div>
          ) : null}

          <div className="space-y-1.5">
            {status?.connections.length ? (
              status.connections.map((connection) => (
                <div
                  key={connection.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/60 bg-background/40 px-2 py-1.5"
                >
                  <span className="font-mono text-[11px]">
                    {connection.provider} · {connection.status}
                  </span>
                  <button
                    type="button"
                    onClick={() => void disconnect(connection)}
                    disabled={busy}
                    className="rounded-md border px-2 py-1 text-[11px] hover:bg-muted disabled:opacity-50"
                  >
                    Desconectar
                  </button>
                </div>
              ))
            ) : (
              <p className="text-xs text-muted-foreground">Sin conexiones de proveedor para esta organización.</p>
            )}
          </div>
        </>
      ) : null}

      {message ? (
        <p role="status" className={message.kind === 'error' ? 'text-xs text-red-600' : 'text-xs text-muted-foreground'}>
          {message.text}
        </p>
      ) : null}
      <p className="text-[11px] text-muted-foreground">
        Solo lectura: las escrituras y <span className="font-mono">action_code</span> están bloqueadas. El token de
        DigitalOcean y las credenciales de proveedor nunca llegan al navegador.
      </p>
    </GlassPanel>
  );
}
