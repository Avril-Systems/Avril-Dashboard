'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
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
type Provider = {
  name: string;
  displayName: string;
  authTypes: string[];
  connectable: boolean;
  reason: string;
};
type Notice = { kind: 'ok' | 'error' | 'info'; text: string } | null;
type ConnectResult = { provider: string; status: string; connectUrl: string | null; verificationCode: string | null };

const REASON_LABEL: Record<string, string> = {
  requires_team_oauth_client: 'requiere OAuth app de Avril',
  requires_user_token: 'requiere API key (próximamente)',
  unavailable: 'no disponible',
};

/**
 * DigitalOcean Action Gateway gestionado por Avril.
 *
 * - Activa el endpoint de la organización (actor derivado server-side).
 * - Catálogo de 1,129 proveedores con búsqueda y disponibilidad real.
 * - Conecta proveedores con enlace + código; el token lo custodia DO.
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
  const [providers, setProviders] = useState<Provider[]>([]);
  const [providersMeta, setProvidersMeta] = useState({ total: 0, connectable: 0 });
  const [providersLoading, setProvidersLoading] = useState(false);
  const [providerQuery, setProviderQuery] = useState('');
  const [selected, setSelected] = useState<Provider | null>(null);
  const [connectResult, setConnectResult] = useState<ConnectResult | null>(null);
  const [message, setMessage] = useState<Notice>(notice ?? null);

  const publish = useCallback(
    (next: Notice) => {
      setMessage(next);
      onNotice?.(next);
    },
    [onNotice],
  );

  const refresh = useCallback(async (): Promise<Status | null> => {
    try {
      const response = await fetch('/api/integrations/digitalocean/status', {
        cache: 'no-store',
        credentials: 'include',
        headers: authHeaders(),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || body?.ok !== true) {
        setStatus(null);
        if (response.status === 403) {
          setMessage({ kind: 'error', text: 'Tu rol no permite ver esta integración.' });
        }
        return null;
      }
      const next: Status = {
        active: body.active === true,
        actorId: body.actorId ?? undefined,
        endpointUrl: body.endpointUrl ?? undefined,
        connections: Array.isArray(body.connections) ? body.connections : [],
      };
      setStatus(next);
      return next;
    } catch {
      setStatus(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  const loadProviders = useCallback(async () => {
    setProvidersLoading(true);
    try {
      const response = await fetch('/api/integrations/digitalocean/providers', {
        cache: 'no-store',
        credentials: 'include',
        headers: authHeaders(),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || body?.ok !== true) return;
      const rows = Array.isArray(body.providers) ? (body.providers as Provider[]) : [];
      setProviders(rows);
      setProvidersMeta({ total: body.total ?? rows.length, connectable: body.connectable ?? 0 });
      setSelected((current) => {
        if (current) return current;
        return rows.find((provider) => provider.name === 'gmail' && provider.connectable)
          ?? rows.find((provider) => provider.connectable)
          ?? null;
      });
    } finally {
      setProvidersLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (status?.active) void loadProviders();
  }, [status?.active, loadProviders]);

  // Al volver de la pestaña de DigitalOcean, refresca el estado solo.
  useEffect(() => {
    const onFocus = () => {
      void refresh();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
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

  async function connect(target: Provider | null = selected) {
    if (!target?.connectable) return;
    setBusy(true);
    publish(null);
    setConnectResult(null);
    try {
      // Si ya está activo, no se pide conectar otra vez.
      const latest = await refresh();
      const current = latest?.connections.find((connection) => connection.provider === target.name);
      if (current?.status === 'active') {
        publish({ kind: 'ok', text: `${target.displayName} ya está conectado.` });
        return;
      }

      const response = await fetch('/api/integrations/digitalocean/connections', {
        method: 'POST',
        cache: 'no-store',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ provider: target.name }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || body?.ok !== true) {
        const code = body?.error?.code ?? 'connect_failed';
        const detail = body?.error?.message ? `: ${body.error.message}` : '';
        throw new Error(`${code}${detail}`);
      }

      const after = await refresh();
      const updated = after?.connections.find((connection) => connection.provider === target.name);
      if (updated?.status === 'active') {
        setConnectResult(null);
        publish({ kind: 'ok', text: `${target.displayName} conectado.` });
        return;
      }

      setConnectResult({
        provider: body.provider,
        status: body.status,
        connectUrl: body.connectUrl ?? null,
        verificationCode: body.verificationCode ?? null,
      });
      publish({
        kind: 'info',
        text: body.existing
          ? `Autorización pendiente de ${target.displayName}. Abre el enlace para terminarla.`
          : `Enlace generado para ${target.displayName}. Compáralo con el código antes de autorizar.`,
      });
    } catch (error) {
      publish({
        kind: 'error',
        text: `No se pudo conectar: ${error instanceof Error ? error.message : 'error desconocido'}`,
      });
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

  const connectionByProvider = useMemo(() => {
    const map = new Map<string, Connection>();
    for (const connection of status?.connections ?? []) map.set(connection.provider, connection);
    return map;
  }, [status?.connections]);

  const providerName = useCallback(
    (slug: string) => providers.find((provider) => provider.name === slug)?.displayName ?? slug,
    [providers],
  );

  const connectionBadge = useCallback(
    (slug: string): { label: string; tone: string } | null => {
      const connection = connectionByProvider.get(slug);
      if (!connection) return null;
      if (connection.status === 'active') return { label: 'Conectado', tone: 'text-mint-text' };
      if (connection.status === 'pending') return { label: 'Pendiente', tone: 'text-amber-600' };
      if (connection.status === 'expired') return { label: 'Expirado', tone: 'text-red-600' };
      return { label: connection.status, tone: 'text-red-600' };
    },
    [connectionByProvider],
  );

  const selectedConnection = selected ? connectionByProvider.get(selected.name) : undefined;

  // Si la conexión pasó a activa, oculta el enlace viejo y confirma.
  useEffect(() => {
    if (!connectResult) return;
    const current = connectionByProvider.get(connectResult.provider);
    if (current?.status === 'active') {
      setConnectResult(null);
      setMessage({ kind: 'ok', text: `${providerName(connectResult.provider)} conectado.` });
    }
  }, [connectionByProvider, connectResult, providerName]);

  const filteredProviders = useMemo(() => {
    const query = providerQuery.trim().toLowerCase();
    const source = query
      ? providers.filter(
          (provider) =>
            provider.name.toLowerCase().includes(query) || provider.displayName.toLowerCase().includes(query),
        )
      : providers.filter((provider) => provider.connectable || connectionByProvider.has(provider.name));
    return [...source]
      .sort(
        (a, b) =>
          Number(connectionByProvider.has(b.name)) - Number(connectionByProvider.has(a.name)) ||
          a.displayName.localeCompare(b.displayName),
      )
      .slice(0, 40);
  }, [providers, providerQuery, connectionByProvider]);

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
                ? `Activa · actor ${status?.actorId ?? '—'} · ${
                    status?.connections.length
                      ? status.connections.map((connection) => `${providerName(connection.provider)} (${connection.status})`).join(', ')
                      : 'sin conexiones'
                  }`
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
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">
                {providersLoading
                  ? 'Cargando catálogo de proveedores…'
                  : `${providersMeta.total.toLocaleString('es-MX')} servicios en DigitalOcean · ${providersMeta.connectable} conectables ahora`}
              </span>
              <button
                type="button"
                onClick={() => void refresh()}
                disabled={busy}
                className="rounded-md border px-2 py-1 text-[11px] hover:bg-muted disabled:opacity-50"
              >
                Verificar estado
              </button>
            </div>
            <input
              value={providerQuery}
              onChange={(event) => setProviderQuery(event.target.value)}
              className="w-full rounded-md border bg-background px-2 py-1.5 text-sm"
              placeholder="Buscar proveedor: gmail, github, notion, slack…"
            />
            <div className="max-h-40 overflow-y-auto rounded-md border border-border/60">
              {filteredProviders.length ? (
                filteredProviders.map((provider) => (
                  <button
                    key={provider.name}
                    type="button"
                    onClick={() => setSelected(provider)}
                    className={`flex w-full flex-wrap items-center justify-between gap-2 border-b border-border/40 px-2 py-1.5 text-left text-xs last:border-0 hover:bg-muted/60 ${
                      selected?.name === provider.name ? 'border-l-2 border-brand bg-brand/15 text-foreground' : ''
                    }`}
                  >
                    <span>
                      {provider.displayName}{' '}
                      <span className="font-mono text-[10px] text-muted-foreground">{provider.name}</span>
                    </span>
                    {(() => {
                      const badge = connectionBadge(provider.name);
                      if (badge) return <span className={badge.tone}>{badge.label}</span>;
                      return (
                        <span className={provider.connectable ? 'text-muted-foreground' : 'text-muted-foreground'}>
                          {provider.connectable ? 'Conectar' : REASON_LABEL[provider.reason] ?? provider.reason}
                        </span>
                      );
                    })()}
                  </button>
                ))
              ) : (
                <p className="px-2 py-2 text-xs text-muted-foreground">
                  {providerQuery ? 'Sin resultados.' : 'Sin proveedores conectables en el catálogo.'}
                </p>
              )}
            </div>
            <p className="text-[11px] text-muted-foreground">
              {selected
                ? selectedConnection
                  ? `${selected.displayName}: ${selectedConnection.status === 'active' ? 'conectado' : selectedConnection.status === 'pending' ? 'pendiente de autorizar' : selectedConnection.status === 'expired' ? 'expirado; pulsa Reabrir autorización' : selectedConnection.status}.`
                  : selected.connectable
                    ? `Seleccionado: ${selected.displayName}. Pulsa Conectar cuenta.`
                    : `Seleccionado: ${selected.displayName} · ${REASON_LABEL[selected.reason] ?? selected.reason}.`
                : 'Selecciona un proveedor del catálogo.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void connect()}
              disabled={busy || !selected?.connectable || selectedConnection?.status === 'active'}
              className="inline-flex items-center rounded-md border px-3 py-2 text-sm font-medium hover:bg-muted disabled:opacity-50"
            >
              {busy
                ? 'Conectando…'
                : selectedConnection?.status === 'active'
                  ? 'Conectado'
                  : selectedConnection?.status === 'pending' || selectedConnection?.status === 'expired'
                    ? 'Reabrir autorización'
                    : 'Conectar cuenta'}
            </button>
          </div>

          {connectResult?.connectUrl ? (
            <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-xs">
              <p className="font-medium">Autoriza {providerName(connectResult.provider)}</p>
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
              status.connections.map((connection) => {
                const badge = connectionBadge(connection.provider);
                return (
                  <div
                    key={connection.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/60 bg-background/40 px-2 py-1.5"
                  >
                    <div>
                      <p className="text-xs font-medium">
                        {providerName(connection.provider)}{' '}
                        <span className="font-mono text-[10px] text-muted-foreground">{connection.provider}</span>
                      </p>
                      <p className={`text-[11px] ${badge?.tone ?? 'text-muted-foreground'}`}>
                        {badge?.label ?? connection.status}
                        {connection.status === 'pending' ? ' · falta autorizar en DigitalOcean' : ''}
                        {connection.status === 'expired' ? ' · autorización expirada; pulsa Reabrir autorización' : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void disconnect(connection)}
                      disabled={busy}
                      className="rounded-md border px-2 py-1 text-[11px] hover:bg-muted disabled:opacity-50"
                    >
                      Desconectar
                    </button>
                  </div>
                );
              })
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
