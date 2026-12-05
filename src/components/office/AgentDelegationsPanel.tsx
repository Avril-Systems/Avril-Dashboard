'use client';

import { useCallback, useEffect, useState } from 'react';
import { cn } from '@/lib/utils';

type Delegation = {
  _id: string;
  parentAgentKey: string;
  childAgentKey: string;
  status: string;
  objective: string;
  inputTokens: number | null;
  outputTokens: number | null;
  calls: number | null;
  checkpointId: string | null;
  result: { summary?: string; text?: string } | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
  parentResumedAt: string | null;
};

const TONE: Record<string, string> = {
  queued: 'border-approval-line bg-approval-soft text-approval-text',
  running: 'border-active-line bg-active-soft text-active-text',
  completed: 'border-success-line bg-success-soft text-success-text',
  failed: 'border-danger-line bg-danger-soft text-danger-text',
  cancelled: 'border-neutral-line bg-neutral-soft text-neutral-text',
  blocked: 'border-danger-line bg-danger-soft text-danger-text',
};

export default function AgentDelegationsPanel({ sessionId }: { sessionId: string }) {
  const [rows, setRows] = useState<Delegation[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/orchestration/delegations?sessionId=${encodeURIComponent(sessionId)}`, {
        cache: 'no-store',
        credentials: 'include',
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body?.ok !== true) throw new Error(body?.error?.message ?? 'No se pudieron leer las delegaciones.');
      setRows(Array.isArray(body.delegations) ? body.delegations : []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error leyendo delegaciones.');
    }
  }, [sessionId]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 4_000);
    return () => clearInterval(timer);
  }, [load]);

  return (
    <section className="space-y-2 rounded-lg border border-border/60 bg-background/40 p-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-xs font-heading uppercase tracking-[0.12em] text-muted-foreground">Delegaciones</p>
          <p className="text-[10px] text-muted-foreground">Runs independientes de especialistas, con su propio presupuesto y checkpoint.</p>
        </div>
        <button type="button" onClick={() => void load()} className="rounded border border-border px-2 py-1 text-[10px] text-muted-foreground hover:text-foreground">
          Actualizar
        </button>
      </div>
      {error ? <p className="text-[11px] text-danger-text">{error}</p> : null}
      {!error && rows.length === 0 ? <p className="text-[11px] text-muted-foreground">Aún no hay delegaciones en esta sesión.</p> : null}
      <div className="space-y-1.5">
        {rows.map((row) => (
          <article key={row._id} className="rounded border border-border/50 bg-background/30 p-2">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <p className="text-[11px] font-medium text-foreground">
                @{row.parentAgentKey} → @{row.childAgentKey}
              </p>
              <span className={cn('rounded-full border px-2 py-0.5 text-[9px] uppercase tracking-wide', TONE[row.status] ?? TONE.queued)}>
                {row.status}
              </span>
            </div>
            <p className="mt-1 line-clamp-2 text-[10px] text-muted-foreground">{row.objective}</p>
            <p className="mt-1 text-[9px] text-muted-foreground">
              {row.inputTokens != null ? `${row.inputTokens} tok in · ${row.outputTokens ?? 0} out · ${row.calls ?? 0} calls` : 'sin métricas todavía'}
              {row.checkpointId ? ` · checkpoint ${row.checkpointId.slice(0, 10)}…` : ''}
              {row.parentResumedAt ? ' · padre reanudado' : ''}
            </p>
            {row.error ? <p className="text-[10px] text-danger-text">{row.error}</p> : null}
            {row.result?.summary ? <p className="mt-1 line-clamp-2 text-[10px] text-foreground/80">{row.result.summary}</p> : null}
          </article>
        ))}
      </div>
    </section>
  );
}
