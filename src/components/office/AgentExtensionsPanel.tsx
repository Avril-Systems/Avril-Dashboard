'use client';

/**
 * Capacidades y ejecuciones de un agente (P5).
 *
 * Basado en el detalle de nodo de Kevin (PR #8) reducido a lo que nuestro
 * contrato soporta: sin datos simulados, sin polling y sin tokens en el
 * navegador. El actor viaja en la cookie de wallet firmada.
 */

import { useCallback, useEffect, useState } from 'react';
import { cn } from '@/lib/utils';

type CapabilityTool = { name: string; permission: string; requiresHumanApproval: boolean };

type Capability = {
  extensionId: string;
  assignmentId: string | null;
  key: string;
  name: string;
  type: string;
  tools: CapabilityTool[];
  extensionEnabled: boolean;
  assigned: boolean;
  assignmentEnabled: boolean;
  allowedTools: string[];
  updatedAt: string;
};

type Run = {
  activityId: string;
  runId: string;
  status: string;
  toolId: string;
  extensionKey: string;
  createdAt: string;
  finishedAt: string | null;
  error: string | null;
  summary: Record<string, unknown> | null;
};

type Tab = 'capabilities' | 'runs';

async function getJson(url: string, init?: RequestInit) {
  const res = await fetch(url, { cache: 'no-store', credentials: 'include', ...init });
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok && body?.ok === true, status: res.status, body };
}

function StatusBadge({ status }: { status: string }) {
  const tone =
    status === 'completed'
      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
      : status === 'running'
        ? 'border-sky-500/30 bg-sky-500/10 text-sky-300'
        : status === 'queued'
          ? 'border-white/15 bg-white/5 text-muted-foreground'
          : 'border-rose-500/30 bg-rose-500/10 text-rose-300';
  return (
    <span className={cn('rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide', tone)}>
      {status}
    </span>
  );
}

export default function AgentExtensionsPanel({ sessionId, agentKey }: { sessionId: string; agentKey: string }) {
  const [tab, setTab] = useState<Tab>('capabilities');
  const [capabilities, setCapabilities] = useState<Capability[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [loading, setLoading] = useState(false);
  const [runsLoading, setRunsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadCapabilities = useCallback(async () => {
    setLoading(true);
    setError(null);
    const { ok, status, body } = await getJson(
      `/api/orchestration/extensions?sessionId=${encodeURIComponent(sessionId)}&agentKey=${encodeURIComponent(agentKey)}`,
    );
    if (ok) setCapabilities(body.capabilities ?? []);
    else setError(status === 401 ? 'Inicia sesión con tu wallet para ver capacidades.' : body?.error?.message ?? 'No se pudieron cargar las capacidades.');
    setLoading(false);
  }, [sessionId, agentKey]);

  const loadRuns = useCallback(async () => {
    setRunsLoading(true);
    setError(null);
    const { ok, status, body } = await getJson(
      `/api/orchestration/extensions/runs?sessionId=${encodeURIComponent(sessionId)}&agentKey=${encodeURIComponent(agentKey)}`,
    );
    if (ok) setRuns(body.runs ?? []);
    else setError(status === 401 ? 'Inicia sesión con tu wallet para ver ejecuciones.' : body?.error?.message ?? 'No se pudieron cargar las ejecuciones.');
    setRunsLoading(false);
  }, [sessionId, agentKey]);

  useEffect(() => {
    void loadCapabilities();
  }, [loadCapabilities]);

  useEffect(() => {
    if (tab === 'runs') void loadRuns();
  }, [tab, loadRuns]);

  async function toggle(capability: Capability) {
    const nextEnabled = !(capability.assigned && capability.assignmentEnabled);
    setBusyId(capability.extensionId);
    setError(null);
    const { ok, status, body } = await getJson('/api/orchestration/extensions/toggle', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sessionId,
        agentKey,
        extensionId: capability.extensionId,
        enabled: nextEnabled,
      }),
    });
    if (!ok) {
      setError(
        status === 403
          ? body?.error?.message ?? 'Tu rol no permite administrar capacidades.'
          : body?.error?.message ?? 'No se pudo actualizar la capacidad.',
      );
    }
    await loadCapabilities();
    setBusyId(null);
  }

  return (
    <div className="space-y-2 rounded-xl border border-border/60 bg-background/40 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-1">
          {(['capabilities', 'runs'] as Tab[]).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setTab(value)}
              className={cn(
                'rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors',
                tab === value ? 'bg-white/10 text-foreground' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {value === 'capabilities' ? 'Capacidades' : 'Ejecuciones'}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => (tab === 'runs' ? void loadRuns() : void loadCapabilities())}
          className="rounded-lg border border-white/10 px-2 py-1 text-[10px] text-muted-foreground hover:text-foreground"
        >
          Actualizar
        </button>
      </div>

      {error && <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-200">{error}</p>}

      {tab === 'capabilities' && (
        <div className="space-y-1.5">
          {loading && <p className="text-xs text-muted-foreground">Cargando capacidades…</p>}
          {!loading && capabilities.length === 0 && (
            <p className="text-xs text-muted-foreground">Esta organización no tiene capacidades registradas.</p>
          )}
          {capabilities.map((capability) => {
            const enabled = capability.assigned && capability.assignmentEnabled;
            return (
              <div key={capability.extensionId} className="rounded-lg border border-border/60 bg-background/40 p-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-foreground">{capability.name}</p>
                    <p className="font-mono text-[10px] text-muted-foreground">
                      {capability.key} · {capability.type} · {capability.tools.length} tool(s)
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusBadge status={enabled ? 'enabled' : 'disabled'} />
                    <button
                      type="button"
                      disabled={busyId === capability.extensionId || !capability.extensionEnabled}
                      onClick={() => void toggle(capability)}
                      className={cn(
                        'rounded-lg border px-2 py-1 text-[10px] font-medium transition-colors',
                        enabled
                          ? 'border-rose-500/30 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20'
                          : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20',
                        (busyId === capability.extensionId || !capability.extensionEnabled) && 'opacity-50',
                      )}
                    >
                      {busyId === capability.extensionId ? '…' : enabled ? 'Deshabilitar' : 'Habilitar'}
                    </button>
                  </div>
                </div>
                <p className="mt-1 font-mono text-[10px] text-muted-foreground">
                  tools: {capability.tools.map((tool) => `${tool.name}(${tool.permission})`).join(', ')}
                  {capability.assigned ? ` · permitidas: ${capability.allowedTools.join(', ') || '—'}` : ' · sin asignar'}
                </p>
              </div>
            );
          })}
        </div>
      )}

      {tab === 'runs' && (
        <div className="space-y-1.5">
          {runsLoading && <p className="text-xs text-muted-foreground">Cargando ejecuciones…</p>}
          {!runsLoading && runs.length === 0 && (
            <p className="text-xs text-muted-foreground">Sin ejecuciones de capacidades para este agente.</p>
          )}
          {runs.map((run) => (
            <div key={run.activityId} className="rounded-lg border border-border/60 bg-background/40 p-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-mono text-[10px] text-foreground">
                  {run.extensionKey} · {run.toolId}
                </p>
                <StatusBadge status={run.status} />
              </div>
              <p className="mt-1 text-[10px] text-muted-foreground">
                {new Date(run.createdAt).toLocaleString()} · {run.activityId}
                {typeof run.summary?.latencyMs === 'number' ? ` · ${run.summary.latencyMs} ms` : ''}
                {typeof run.summary?.httpStatus === 'number' ? ` · HTTP ${run.summary.httpStatus}` : ''}
              </p>
              {run.error && <p className="mt-1 text-[10px] text-rose-300">{run.error}</p>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
