'use client';

import { useMemo, useState } from 'react';
import { Check, CircleAlert, Sparkles, Users } from 'lucide-react';
import { GlassPanel } from '@/components/patterns/glass-panel';
import { avrilTypography } from '@/lib/avril-tokens';
import { cn } from '@/lib/utils';
import { recommendHarnesses } from '@/src/modules/team/recommendation';

type Agent = { agentKey: string; name: string; role: string; status: string };

const OPTIONS = [
  { key: 'marketing', label: 'Marketing', hint: 'Posicionamiento, landing y campañas' },
  { key: 'prospecting', label: 'Prospección', hint: 'Descubrimiento de oportunidades' },
  { key: 'b2b', label: 'B2B', hint: 'Cualificación y relación con cuentas' },
  { key: 'support', label: 'Soporte', hint: 'Tickets, incidencias y handoff' },
] as const;


export default function TeamSetupCard({
  sessionId,
  agents,
  intention,
  onChanged,
  onOpenTeam,
}: {
  sessionId: string;
  agents: Agent[];
  intention: string;
  onChanged: () => void;
  onOpenTeam: () => void;
}) {
  const orchestrator = agents.find((agent) => agent.role === 'orchestrator' || agent.agentKey === 'swarm-strategy');
  const active = new Set(agents.map((agent) => agent.agentKey));
  const recommendations = useMemo(() => recommendHarnesses(intention), [intention]);
  // Las recomendaciones se muestran, pero no se preseleccionan: el usuario decide.
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const activeSpecialists = agents.filter((agent) => agent.role !== 'orchestrator' && agent.agentKey !== 'swarm-strategy');

  async function addAgents(keys: string[]) {
    if (!keys.length) return;
    setBusy(true);
    setError(null);
    try {
      for (const kind of keys) {
        const res = await fetch('/api/orchestration/agents/native', {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId, kind }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.ok) throw new Error(data?.error?.message ?? `No se pudo activar ${kind}.`);
      }
      setSelected([]);
      onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo activar el equipo.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <GlassPanel className="space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-heading text-[10px] uppercase tracking-[0.16em] text-muted-foreground">3 · Equipo</p>
          <h4 className={cn(avrilTypography.card, 'mt-0.5 text-sm')}>El orquestador recomienda</h4>
          <p className="mt-1 text-[11px] text-muted-foreground">Tú eliges qué especialistas activar. No se activan los cuatro por defecto.</p>
        </div>
        <button type="button" onClick={onOpenTeam} className="text-[10px] text-brand hover:underline">Abrir Team</button>
      </div>

      <div className="flex items-center gap-2 rounded-lg border border-emerald-400/30 bg-emerald-400/10 px-2.5 py-2">
        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-400/20 text-[9px] text-emerald-200">O</span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-foreground">{orchestrator?.name ?? 'Orquestador'}</p>
          <p className="text-[10px] text-muted-foreground">Activo por defecto · coordina el equipo</p>
        </div>
        {!orchestrator && (
          <button
            type="button"
            className="rounded-full border border-emerald-400/40 px-2 py-1 text-[10px] text-emerald-200"
            onClick={() => void addAgents(['orchestrator'])}
            disabled={busy}
          >
            Crear orquestador
          </button>
        )}
      </div>

      {activeSpecialists.length > 0 && (
        <div className="rounded-lg border border-border/50 bg-surface/30 px-2.5 py-2">
          <p className="text-[10px] font-heading uppercase tracking-wide text-muted-foreground">Equipo activo</p>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {activeSpecialists.map((agent) => (
              <span key={agent.agentKey} className="rounded-full border border-border/60 px-2 py-0.5 text-[10px] text-muted-foreground">{agent.name}</span>
            ))}
          </div>
        </div>
      )}

      <div className="space-y-1.5">
        {recommendations.map((recommendation) => {
          const option = OPTIONS.find((entry) => entry.key === recommendation.key);
          if (!option) return null;
          const already = active.has(option.key);
          const checked = already || selected.includes(option.key);
          return (
            <label
              key={option.key}
              className={cn(
                'flex cursor-pointer items-start gap-2 rounded-lg border px-2.5 py-2',
                checked ? 'border-brand/40 bg-brand/10' : 'border-border/50 bg-surface/20',
                already && 'cursor-default opacity-80'
              )}
            >
              <input
                type="checkbox"
                className="mt-0.5"
                checked={checked}
                disabled={already || busy}
                onChange={() =>
                  setSelected((current) =>
                    current.includes(option.key) ? current.filter((key) => key !== option.key) : [...current, option.key]
                  )
                }
              />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                  {option.label}
                  <span className="rounded-full border border-brand/30 bg-brand/10 px-1.5 py-0.5 text-[8px] text-brand">
                    <Sparkles className="mr-0.5 inline h-2.5 w-2.5" /> recomendado
                  </span>
                  {already && <span className="inline-flex items-center gap-0.5 text-[9px] text-emerald-300"><Check className="h-2.5 w-2.5" /> activo</span>}
                </span>
                <span className="mt-0.5 block text-[10px] text-muted-foreground">{option.hint}</span>
                <span className="mt-0.5 block text-[10px] text-muted-foreground/80">{recommendation.reason}</span>
              </span>
            </label>
          );
        })}
      </div>

      {error && <p className="rounded-lg border border-rose-400/30 bg-rose-400/10 px-2.5 py-1.5 text-[11px] text-rose-200">{error}</p>}

      <div className="flex flex-wrap items-center gap-2 border-t border-border/40 pt-2">
        <button
          type="button"
          disabled={busy || selected.length === 0}
          onClick={() => void addAgents(selected)}
          className="rounded-full border border-brand/40 bg-brand/15 px-3 py-1 text-[11px] text-brand disabled:opacity-40"
        >
          {busy
            ? 'Activando…'
            : selected.length
              ? `Activar ${selected.length} especialista${selected.length === 1 ? '' : 's'}`
              : 'Activar especialistas'}
        </button>
        <button type="button" onClick={onOpenTeam} className="text-[10px] text-muted-foreground hover:text-foreground">
          Añadir otro agente
        </button>
        <span className="ml-auto inline-flex items-center gap-1 text-[10px] text-muted-foreground/70"><Users className="h-3 w-3" /> sin aprovisionamiento externo</span>
      </div>
    </GlassPanel>
  );
}
