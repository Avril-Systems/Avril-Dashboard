'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { GlassPanel } from '@/components/patterns/glass-panel';
import { avrilTypography } from '@/lib/avril-tokens';
import { cn } from '@/lib/utils';
import { HARNESS_CATALOG, isHarnessType } from '@/convex/lib/harnessActivities';
import { Pill } from '@/src/components/office/SwarmyPanels';
import SessionTimeline from '@/src/components/office/SessionTimeline';
import { HandoffChainPanel, HarnessPanel } from '@/src/components/office/SwarmyPanels';
import AgentDelegationsPanel from '@/src/components/office/AgentDelegationsPanel';
import type { HarnessActivityItem } from '@/src/components/office/HarnessActivityPanel';
import { displayAgentName } from '@/src/lib/agentDisplay';
import { humanActivityLabel } from '@/src/lib/activityDisplay';
import { resolveActivityAttribution } from '@/src/lib/activityAttribution';
import { toUiBadge } from '@/src/lib/statusBadge';

const DASHBOARD_TOKEN = process.env.NEXT_PUBLIC_DASHBOARD_APP_TOKEN ?? '';

type EventItem = {
  _id: string;
  type: string;
  payload?: unknown;
  createdAt: string;
};

type AgentLite = {
  agentKey: string;
  name: string;
  role?: string;
  status: string;
  meta?: unknown;
};

function formatDate(value: string): string {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toLocaleString() : '—';
}

function activityLabel(activity: HarnessActivityItem): string {
  return humanActivityLabel(activity);
}

/**
 * S1 — ejecutor verificable primero; `createdBy` es autor, no ejecutor.
 * El fallback por carril se marca para no presentarlo como identidad explícita.
 */
function responsibleAgent(activity: HarnessActivityItem, agents: AgentLite[]): string {
  const attribution = resolveActivityAttribution(activity, agents);
  const byKey = attribution.agentKey
    ? agents.find((agent) => agent.agentKey === attribution.agentKey)
    : undefined;
  if (byKey) {
    return attribution.source === 'lane'
      ? `${displayAgentName(byKey)} · por carril`
      : displayAgentName(byKey);
  }
  if (attribution.agentKey) return `${attribution.agentKey} · no está en la sesión`;
  if (attribution.lane && isHarnessType(attribution.lane)) {
    return `${HARNESS_CATALOG[attribution.lane].label} · sin agente atribuible`;
  }
  return 'Sin atribución verificable';
}

function resultSummary(activity: HarnessActivityItem): string {
  const result =
    activity.result && typeof activity.result === 'object' && !Array.isArray(activity.result)
      ? (activity.result as Record<string, unknown>)
      : {};
  const summary =
    activity.summary && typeof activity.summary === 'object' && !Array.isArray(activity.summary)
      ? (activity.summary as Record<string, unknown>)
      : result.summary && typeof result.summary === 'object' && !Array.isArray(result.summary)
        ? (result.summary as Record<string, unknown>)
        : {};
  const entries = Object.entries(summary).slice(0, 3);
  if (entries.length) {
    return entries.map(([key, value]) => `${key}: ${String(value).slice(0, 100)}`).join(' · ');
  }
  if (typeof activity.result === 'string') return activity.result.slice(0, 240);
  if (activity.error) return activity.error.slice(0, 240);
  if (activity.status === 'completed') return 'Completada sin resumen textual.';
  if (activity.status === 'running') return 'En ejecución.';
  return 'Sin resultado todavía.';
}

function matchingEvents(events: EventItem[], activity: HarnessActivityItem): EventItem[] {
  return events.filter((event) => {
    const payload =
      event.payload && typeof event.payload === 'object' && !Array.isArray(event.payload)
        ? (event.payload as Record<string, unknown>)
        : {};
    return payload.activityId === activity.activityId || payload.runId === activity.runId;
  });
}

export default function RunsOverview({
  sessionId,
  agents,
  events,
}: {
  sessionId: string;
  agents: AgentLite[];
  events: EventItem[];
}) {
  const [activities, setActivities] = useState<HarnessActivityItem[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    const headers: Record<string, string> = DASHBOARD_TOKEN
      ? { 'x-dashboard-token': DASHBOARD_TOKEN }
      : {};
    async function load() {
      try {
        const response = await fetch(
          `/api/orchestration/harness/activities?sessionId=${encodeURIComponent(sessionId)}&includeResult=true&limit=50`,
          { credentials: 'include', cache: 'no-store', headers }
        );
        const body = await response.json().catch(() => ({}));
        if (!live) return;
        if (!response.ok || body?.ok !== true) {
          setError('No se pudieron leer las actividades.');
          return;
        }
        setActivities(Array.isArray(body.activities) ? body.activities : []);
        setError('');
      } catch {
        if (live) setError('No se pudieron leer las actividades.');
      }
    }
    void load();
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') void load();
    }, 5_000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [sessionId]);

  const ordered = useMemo(
    () => [...activities].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
    [activities]
  );

  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 p-4 md:p-5">
      <GlassPanel className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className={cn(avrilTypography.card, 'text-sm')}>Runs de la sesión</h4>
            <p className="mt-1 text-[11px] text-muted-foreground">
              Actividad, agente responsable, estado, fecha y resultado. La trazabilidad técnica queda en cada detalle.
            </p>
          </div>
          <Link
            href="/agents/swarmy"
            className="rounded-full border border-brand/40 bg-brand/15 px-3 py-1 font-heading text-[11px] text-brand hover:bg-brand/25"
          >
            Abrir consola de Runs
          </Link>
        </div>

        {error ? <p className="text-[11px] text-amber-200">{error}</p> : null}

        {ordered.length === 0 ? (
          <p className="rounded-xl border border-border/50 bg-background/30 px-3 py-2 text-[11px] text-muted-foreground">
            Sin actividades registradas en esta sesión.
          </p>
        ) : (
          <div className="space-y-2">
            {ordered.map((activity) => {
              const badge = toUiBadge(activity.status);
              const relatedEvents = matchingEvents(events, activity);
              return (
                <details key={activity.activityId} className="rounded-xl border border-border/60 bg-background/30">
                  <summary className="cursor-pointer p-3">
                    <div className="grid grid-cols-1 gap-1.5 text-[11px] md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_auto_auto] md:items-center md:gap-3">
                      <span className="min-w-0 truncate font-medium text-foreground">{activityLabel(activity)}</span>
                      <span className="truncate text-muted-foreground">{responsibleAgent(activity, agents)}</span>
                      <span><Pill label={badge.label} tone={badge.tone} /></span>
                      <span className="text-muted-foreground">{formatDate(activity.createdAt)}</span>
                      <span className="line-clamp-2 text-muted-foreground md:col-span-4">{resultSummary(activity)}</span>
                    </div>
                  </summary>

                  <div className="space-y-3 border-t border-border/50 px-3 py-3">
                    <div className="grid grid-cols-1 gap-1 text-[10px] text-muted-foreground sm:grid-cols-2">
                      <p>Activity ID: <span className="break-all font-mono text-foreground/70">{activity.activityId}</span></p>
                      <p>Run ID: <span className="break-all font-mono text-foreground/70">{activity.runId}</span></p>
                      <p>
                        Carril de ejecución:{' '}
                        <span className="font-mono text-foreground/70">
                          {activity.executionHarnessType || activity.harnessType}
                        </span>
                      </p>
                      <p>
                        Solicitada por: <span className="font-mono text-foreground/70">{activity.createdBy}</span>
                      </p>
                      <p>
                        Agente ejecutor:{' '}
                        <span className="font-mono text-foreground/70">
                          {activity.agentKey || 'sin identidad persistida'}
                        </span>
                      </p>
                    </div>

                    {activity.error ? (
                      <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2 py-1.5 text-[11px] text-rose-200">
                        {activity.error}
                      </p>
                    ) : null}

                    <details className="rounded-lg border border-border/50 bg-background/20 px-2.5 py-2">
                      <summary className="cursor-pointer text-[10px] text-muted-foreground">JSON de la actividad</summary>
                      <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-words text-[10px] text-foreground/80">
                        {JSON.stringify(activity, null, 2).slice(0, 30_000)}
                      </pre>
                    </details>

                    <details className="rounded-lg border border-border/50 bg-background/20 px-2.5 py-2">
                      <summary className="cursor-pointer text-[10px] text-muted-foreground">
                        Eventos y logs ({relatedEvents.length})
                      </summary>
                      {relatedEvents.length ? (
                        <div className="mt-2 max-h-72 overflow-auto">
                          <SessionTimeline events={relatedEvents} />
                        </div>
                      ) : (
                        <p className="mt-1 text-[10px] text-muted-foreground">Sin eventos asociados a esta actividad.</p>
                      )}
                    </details>
                  </div>
                </details>
              );
            })}
          </div>
        )}
      </GlassPanel>

      <details className="rounded-xl border border-border/50 bg-background/20">
        <summary className="cursor-pointer px-3 py-2 text-[11px] text-muted-foreground">
          Timeline completo y cadena de handoff
        </summary>
        <div className="grid grid-cols-1 gap-4 border-t border-border/50 p-3 lg:grid-cols-2">
          <div className="h-[420px] min-h-0">
            <SessionTimeline events={events} />
          </div>
          <HandoffChainPanel events={events} />
        </div>
      </details>

      {/* S2 — delegaciones y diagnóstico técnico viven en trazabilidad, no en Team. */}
      <details className="rounded-xl border border-border/50 bg-background/20">
        <summary className="cursor-pointer px-3 py-2 text-[11px] text-muted-foreground">
          Delegaciones y diagnóstico técnico
        </summary>
        <div className="grid grid-cols-1 gap-4 border-t border-border/50 p-3 lg:grid-cols-2">
          <AgentDelegationsPanel sessionId={sessionId} />
          <HarnessPanel agents={agents} />
        </div>
      </details>
    </div>
  );
}
