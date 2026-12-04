'use client';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Eye, EyeOff, X } from 'lucide-react';
import OfficeWorld2D from '@/src/components/office/OfficeWorld2D';
import SessionTimeline from '@/src/components/office/SessionTimeline';
import OfficeAgentChat from '@/src/components/office/OfficeAgentChat';
import AgentExtensionsPanel from '@/src/components/office/AgentExtensionsPanel';
import AddAgentDialog from '@/src/components/office/AddAgentDialog';
import { AgentControlStatus, HandoffChainPanel, HarnessPanel } from '@/src/components/office/SwarmyPanels';
import { Eyebrow } from '@/components/patterns/eyebrow';
import { GlassPanel } from '@/components/patterns/glass-panel';
import { SectionBackdrop } from '@/components/patterns/section-backdrop';
import { MarketingBrandButton } from '@/components/marketing/marketing-brand-button';
import { avrilTypography } from '@/lib/avril-tokens';
import { cn } from '@/lib/utils';
import {
  readHiddenSessionIds,
  readLastOfficeSessionId,
  rememberOfficeSessionId,
  toggleHiddenSessionId,
} from '@/src/lib/officeSessionMemory';
import type { SessionIntentions } from '@/src/lib/convexServer';
import { ORCHESTRATION_DEMO_SHARED_ORG } from '@/src/lib/orchestrationDemoScope';
import { AnimatePresence, motion } from 'framer-motion';

const DASHBOARD_TOKEN = process.env.NEXT_PUBLIC_DASHBOARD_APP_TOKEN ?? '';

type Session = {
  _id: string;
  chatId?: string;
  companyName?: string;
  chatTitle?: string;
  orchestratorAgentKey?: string;
  status: 'queued' | 'spawning' | 'active' | 'failed' | 'completed';
  spawnRequestId?: string;
  vpsRef?: string;
  containerRef?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
};

type SessionSummary = Session & {
  chatTitle?: string;
  companyName?: string;
  agentCount?: number;
};

function companyLabel(session: { companyName?: string; chatTitle?: string } | null | undefined) {
  const raw = session?.companyName?.trim() || session?.chatTitle?.trim() || '';
  if (!raw) return 'Untitled company';
  // Client-side guard while older Convex rows still carry Venice template titles.
  if (/^#?\s*agent\s*brief\b/i.test(raw)) return 'Untitled company';
  return raw;
}

type Agent = {
  _id: string;
  agentKey: string;
  parentAgentKey?: string;
  name: string;
  role?: string;
  status: 'spawning' | 'idle' | 'working' | 'blocked' | 'completed' | 'error';
  x?: number;
  y?: number;
  meta?: unknown;
};

type EventItem = {
  _id: string;
  type: string;
  payload?: unknown;
  createdAt: string;
};

function DebugStat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-border/60 bg-background/40 p-3">
      <p className="text-[11px] font-heading uppercase tracking-[0.12em] text-muted-foreground">{label}</p>
      <div className="mt-1 text-sm text-foreground">{children}</div>
    </div>
  );
}

function statusTone(status: Session['status']) {
  switch (status) {
    case 'active':
      return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300';
    case 'spawning':
    case 'queued':
      return 'border-amber-500/30 bg-amber-500/10 text-amber-200';
    case 'failed':
      return 'border-rose-500/30 bg-rose-500/10 text-rose-300';
    default:
      return 'border-border/60 bg-surface/50 text-muted-foreground';
  }
}

function useAuthHeaders() {
  return useMemo<Record<string, string>>(() => {
    const headers: Record<string, string> = {};
    if (DASHBOARD_TOKEN) headers['x-dashboard-token'] = DASHBOARD_TOKEN;
    return headers;
  }, []);
}

/** Prefer last-opened session, else newest company (API returns updatedAt desc). */
function pickDefaultSessionId(
  sessions: SessionSummary[],
  lastSessionId: string | null
): string | null {
  if (!sessions.length) return null;

  // DEMO: shared org — production should filter `sessions` by wallet user first.
  void ORCHESTRATION_DEMO_SHARED_ORG;

  const sorted = [...sessions].sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );

  if (lastSessionId && sorted.some((s) => s._id === lastSessionId)) {
    return lastSessionId;
  }

  return sorted[0]?._id ?? null;
}

function useCompanySessions(authHeaders: Record<string, string>, reloadKey = '') {
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const res = await fetch('/api/orchestration/sessions?limit=50', {
          cache: 'no-store',
          credentials: 'include',
          headers: authHeaders,
        });
        const data = await res.json().catch(() => ({}));
        if (!active) return;
        if (!res.ok) {
          setError(data?.error?.message || 'Failed to load companies');
          setSessions([]);
          return;
        }
        setSessions(Array.isArray(data.sessions) ? data.sessions : []);
        setError('');
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed to load companies');
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    const id = setInterval(load, 15_000);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [authHeaders, reloadKey]);

  return { sessions, loading, error };
}

function OfficeCompaniesSidebar({
  sessions,
  loading,
  error,
  activeSessionId,
  onSelect,
  hiddenIds,
  showHidden,
  onToggleHidden,
  onToggleShowHidden,
}: {
  sessions: SessionSummary[];
  loading: boolean;
  error: string;
  activeSessionId: string;
  onSelect: (sessionId: string) => void;
  hiddenIds: string[];
  showHidden: boolean;
  onToggleHidden: (sessionId: string) => void;
  onToggleShowHidden: () => void;
}) {
  return (
    <aside className="flex h-full min-h-0 w-full flex-col border-r border-border/50 bg-surface/30">
      <div className="shrink-0 space-y-1 border-b border-border/50 px-3 py-3">
        <p className="text-[11px] font-heading uppercase tracking-[0.12em] text-muted-foreground">
          Sessions
        </p>
        <p className="text-xs text-muted-foreground">Sessions in your active workspace</p>
      </div>

      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/40 px-3 py-2">
        <Link href="/start" className="text-[11px] text-brand hover:underline">
          + New session
        </Link>
        {hiddenIds.length > 0 && (
          <button
            type="button"
            onClick={onToggleShowHidden}
            className="inline-flex items-center gap-1 rounded-full border border-border/70 px-2 py-0.5 text-[10px] text-muted-foreground hover:text-foreground"
          >
            {showHidden ? <EyeOff size={11} aria-hidden /> : <Eye size={11} aria-hidden />}
            {showHidden ? 'Ocultar' : `Ocultas (${hiddenIds.length})`}
          </button>
        )}
      </div>

      {error && (
        <p className="mx-3 mt-3 shrink-0 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-200">
          {error}
        </p>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-2 [scrollbar-gutter:stable]">
        {loading && sessions.length === 0 ? (
          <p className="px-2 py-3 text-xs text-muted-foreground">Loading…</p>
        ) : sessions.length === 0 ? (
          <div className="space-y-2 px-2 py-3 text-xs text-muted-foreground">
            <p>No office sessions yet.</p>
            <p className="text-[11px]">Crea la primera con “+ New session”.</p>
          </div>
        ) : (
          <ul className="space-y-1">
            {sessions.map((session) => {
              const selected = session._id === activeSessionId;
              const hidden = hiddenIds.includes(session._id);
              return (
                <li key={session._id} className={cn('group relative', hidden && 'opacity-60')}>
                  <button
                    type="button"
                    onClick={() => onSelect(session._id)}
                    className={cn(
                      'w-full rounded-xl border px-2.5 py-2.5 text-left transition-colors',
                      selected
                        ? 'border-brand/40 bg-brand/10'
                        : 'border-transparent bg-transparent hover:border-border/60 hover:bg-background/40'
                    )}
                  >
                    <p
                      className={cn(
                        'truncate text-sm font-heading',
                        selected ? 'text-foreground' : 'text-foreground/90'
                      )}
                    >
                      {companyLabel(session)}
                    </p>
                    <p className="mt-0.5 truncate font-mono text-[10px] text-muted-foreground">
                      {new Date(session.updatedAt).toLocaleString()}
                    </p>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      <span
                        className={cn(
                          'rounded-full border px-1.5 py-0.5 text-[9px] font-heading uppercase tracking-wide',
                          statusTone(session.status)
                        )}
                      >
                        {session.status}
                      </span>
                      <span className="rounded-full border border-border/60 bg-surface/40 px-1.5 py-0.5 text-[9px] text-muted-foreground">
                        {session.agentCount ?? 0} agents
                      </span>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleHidden(session._id)}
                    aria-label={hidden ? 'Mostrar sesión' : 'Ocultar sesión'}
                    title={hidden ? 'Mostrar sesión' : 'Ocultar sesión'}
                    className="absolute right-1.5 top-1.5 rounded-md border border-border/60 bg-background/80 p-1 text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
                  >
                    {hidden ? <Eye size={12} aria-hidden /> : <EyeOff size={12} aria-hidden />}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </aside>
  );
}

function OfficeEmptyState({
  loading,
  onResumeLast,
}: {
  loading?: boolean;
  onResumeLast?: () => void;
}) {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center p-6">
      <GlassPanel className="max-w-md space-y-4 p-6 text-center">
        <Eyebrow>Agent Office</Eyebrow>
        <div>
          <h2 className={cn(avrilTypography.display, 'text-2xl')}>
            {loading ? 'Opening your company…' : 'No companies yet'}
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            {loading
              ? 'Restoring your latest Agent Office session.'
              : 'Create one via Build from my idea → Send to OpenClaw. It will open here automatically next time.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          {onResumeLast && (
            <MarketingBrandButton label="Resume last" onClick={onResumeLast} className="!min-w-0" />
          )}
          <MarketingBrandButton label="Build from my idea" href="/start/idea" className="!min-w-0" />
        </div>
      </GlassPanel>
    </div>
  );
}
type OfficeView = 'office' | 'chat' | 'team' | 'intentions' | 'tasks' | 'runs';

const OFFICE_VIEWS: Array<{ id: OfficeView; label: string }> = [
  { id: 'office', label: 'Office' },
  { id: 'chat', label: 'Chat' },
  { id: 'team', label: 'Team' },
  { id: 'intentions', label: 'Intentions' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'runs', label: 'Runs' },
];

function OfficeSessionWorkspace({ sessionId }: { sessionId: string }) {
  const [session, setSession] = useState<Session | null>(null);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [events, setEvents] = useState<EventItem[]>([]);
  const [selectedAgentKey, setSelectedAgentKey] = useState<string | null>(null);
  const [dismissedReady, setDismissedReady] = useState(false);
  const [view, setView] = useState<OfficeView>('office');
  const [intentions, setIntentions] = useState<SessionIntentions | null>(null);
  const [intentionsLoading, setIntentionsLoading] = useState(false);
  const [intentionsError, setIntentionsError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [showChat, setShowChat] = useState(false);
  const [showDebug, setShowDebug] = useState(false);
  const [showAddAgent, setShowAddAgent] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  const authHeaders = useAuthHeaders();

  useEffect(() => {
    rememberOfficeSessionId(sessionId);
    setSelectedAgentKey(null);
    setShowChat(false);
    setStatusMessage('');
    setShowDebug(false);
  }, [sessionId]);

useEffect(() => {
    let active = true;

    async function loadState() {
      try {
        const res = await fetch(`/api/orchestration/session?sessionId=${encodeURIComponent(sessionId)}`, {
          cache: 'no-store',
          credentials: 'include',
          headers: authHeaders,
        });
        const data = await res.json();
        if (!active) return;
        if (!res.ok) {
          setStatusMessage(data?.error?.message || 'Failed to load office state');
          return;
        }
        setSession(data.session ?? null);
        setAgents(Array.isArray(data.agents) ? data.agents : []);
        setEvents(Array.isArray(data.events) ? data.events : []);
        setStatusMessage('');
      } catch (err) {
        if (!active) return;
        setStatusMessage(err instanceof Error ? err.message : 'Failed to load office state');
      }
    }

    void loadState();
    const id = setInterval(loadState, 1200);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [sessionId, authHeaders, reloadNonce]);

  const selectedAgent = useMemo(
    () => agents.find((a) => a.agentKey === selectedAgentKey) ?? null,
    [agents, selectedAgentKey]
  );

  // Con equipo pero sin selección, abrir el orquestador: es la acción natural.
  useEffect(() => {
    if (selectedAgentKey || agents.length === 0) return;
    const metaOf = (agent: Agent) =>
      agent.meta && typeof agent.meta === 'object' ? (agent.meta as Record<string, unknown>) : {};
    const orchestrator =
      agents.find((agent) => metaOf(agent).orchestrator === true) ??
      agents.find((agent) => agent.role === 'orchestrator') ??
      agents.find((agent) => agent.agentKey === 'swarm-strategy');
    if (orchestrator) setSelectedAgentKey(orchestrator.agentKey);
  }, [agents, selectedAgentKey]);
  const orchestratorAgent = useMemo(() => {
    const metaOf = (agent: Agent) =>
      agent.meta && typeof agent.meta === 'object' ? (agent.meta as Record<string, unknown>) : {};
    return (
      agents.find((agent) => metaOf(agent).orchestrator === true) ??
      agents.find((agent) => agent.role === 'orchestrator') ??
      agents.find((agent) => agent.agentKey === 'swarm-strategy') ??
      null
    );
  }, [agents]);

  const lastEvent = events[events.length - 1] ?? null;
  const wsStatus = useMemo(() => {
    for (let i = events.length - 1; i >= 0; i -= 1) {
      const t = events[i]?.type;
      if (t === 'gateway.connected') return 'connected';
      if (t === 'gateway.connecting') return 'connecting';
      if (t === 'gateway.disconnected') return 'disconnected';
    }
    return 'connecting';
  }, [events]);

  async function sendAgentCommand(command: 'pause' | 'kill') {
    if (!sessionId || !selectedAgent) return;
    const res = await fetch('/api/orchestration/control', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders,
      },
      body: JSON.stringify({ sessionId, agentKey: selectedAgent.agentKey, command }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setStatusMessage(data?.error?.message || `Failed to ${command} agent`);
      return;
    }
    setStatusMessage(`Solicitud de ${command} enviada a ${selectedAgent.name}. Esperando confirmación del backend.`);
  }

  async function setOrchestrator(agentKey: string | null) {
    if (!sessionId) return;
    const res = await fetch('/api/orchestration/agents/orchestrator', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({ sessionId, agentKey }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.ok) {
      setStatusMessage(data?.error?.message || 'No se pudo cambiar el orquestador.');
      return;
    }
    setStatusMessage(agentKey ? `Orquestador de la sesión: ${agentKey}.` : 'Orquestador nativo de Avril.');
    setReloadNonce((value) => value + 1);
  }

  const loadIntentions = useCallback(async () => {
    if (!sessionId) return;
    setIntentionsLoading(true);
    setIntentionsError('');
    try {
      const res = await fetch(`/api/orchestration/intentions?sessionId=${encodeURIComponent(sessionId)}`, {
        cache: 'no-store',
        credentials: 'include',
        headers: authHeaders,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        setIntentionsError(data?.error?.message || 'No se pudieron cargar las intenciones.');
        return;
      }
      setIntentions({ strategic: data.strategic ?? null, harness: data.harness ?? {}, updatedAt: data.updatedAt ?? null });
    } catch (error) {
      setIntentionsError(error instanceof Error ? error.message : 'Error de red');
    } finally {
      setIntentionsLoading(false);
    }
  }, [sessionId, authHeaders]);

  useEffect(() => {
    if (view === 'intentions') void loadIntentions();
  }, [view, loadIntentions]);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <header className="shrink-0 space-y-3 border-b border-border/50 px-4 py-3 md:px-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <Eyebrow pulse>Operator console</Eyebrow>
            <h2 className={cn(avrilTypography.display, 'truncate text-xl md:text-2xl')}>
              {session ? companyLabel(session) : 'Agent Office'}
            </h2>
            <p className="truncate font-mono text-[11px] text-muted-foreground">
              Session · {sessionId || '—'}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {session && (
              <span
                className={cn(
                  'rounded-full border px-3 py-1 text-xs font-heading uppercase tracking-wide',
                  statusTone(session.status)
                )}
              >
                {session.status}
              </span>
            )}
            <span className="rounded-full border border-border/70 bg-surface/60 px-3 py-1 text-xs font-heading text-muted-foreground">
              {agents.length} {agents.length === 1 ? 'agent' : 'agents'}
            </span>
          </div>
        </div>

        <nav className="flex gap-1 overflow-x-auto pb-1 [scrollbar-width:none]" aria-label="Agent Office sections">
          {OFFICE_VIEWS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setView(item.id)}
              aria-current={view === item.id ? 'page' : undefined}
              className={cn(
                'shrink-0 rounded-full border px-3 py-1.5 font-heading text-xs transition-colors',
                view === item.id
                  ? 'border-brand/40 bg-brand/15 text-brand'
                  : 'border-border/70 bg-surface/60 text-muted-foreground hover:text-foreground'
              )}
            >
              {item.label}
            </button>
          ))}
        </nav>
      </header>

      {statusMessage && (
        <p className="mx-4 mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          {statusMessage}
        </p>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-gutter:stable]">
        {view === 'office' && (
          <div className="space-y-4 p-4 md:p-5">
            {agents.length > 0 && !dismissedReady && !events.some((event) => event.type?.startsWith('activity.')) && (
              <GlassPanel className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1">
                  <p className="text-sm font-heading font-semibold text-foreground">Equipo listo</p>
                  <p className="text-xs text-muted-foreground">
                    {agents.length} agentes en esta sesión. Pídele trabajo al orquestador o revisa Runs.
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  {orchestratorAgent && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedAgentKey(orchestratorAgent.agentKey);
                        setView('chat');
                      }}
                      className="rounded-full border border-brand/40 bg-brand/15 px-3 py-1.5 font-heading text-xs text-brand hover:bg-brand/25"
                    >
                      Pedirle trabajo al orquestador
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setView('runs')}
                    className="rounded-full border border-border/70 px-3 py-1.5 font-heading text-xs text-muted-foreground hover:text-foreground"
                  >
                    Ver Runs
                  </button>
                  <button
                    type="button"
                    onClick={() => setDismissedReady(true)}
                    aria-label="Cerrar aviso"
                    className="rounded-full border border-border/70 p-1.5 text-muted-foreground hover:text-foreground"
                  >
                    <X size={12} aria-hidden />
                  </button>
                </div>
              </GlassPanel>
            )}

            <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
              <div className="min-w-0">
                {agents.length === 0 ? (
                  <GlassPanel className="flex flex-col items-start gap-3 p-6">
                    <div className="space-y-1">
                      <p className="text-sm font-heading font-semibold text-foreground">Esta sesión todavía no tiene agentes</p>
                      <p className="text-xs text-muted-foreground">
                        La sesión existe y está vacía a propósito. Añade el orquestador y los arneses para empezar.
                      </p>
                    </div>
                    <MarketingBrandButton
                      label="Añadir agentes"
                      onClick={() => setView('team')}
                      className="!min-w-0"
                    />
                  </GlassPanel>
                ) : (
                  <OfficeWorld2D
                    agents={agents}
                    selectedAgentKey={selectedAgentKey}
                    onSelectAgent={setSelectedAgentKey}
                  />
                )}
              </div>

              <div className="flex min-w-0 flex-col gap-4">
                {agents.length === 0 ? (
                  <GlassPanel className="space-y-2 p-4">
                    <h4 className={cn(avrilTypography.card, 'text-sm')}>Primeros pasos</h4>
                    <ol className="space-y-1.5 text-xs text-muted-foreground">
                      <li>1. Ve a Team y añade el orquestador.</li>
                      <li>2. Añade los arneses que necesites.</li>
                      <li>3. Pídele trabajo al orquestador desde Chat.</li>
                    </ol>
                  </GlassPanel>
                ) : (
                  <GlassPanel className="shrink-0 p-4">
                    <div className="mb-3 flex items-center justify-between gap-2">
                      <h4 className={cn(avrilTypography.card, 'text-sm')}>Agent Controls</h4>
                      <button
                        type="button"
                        onClick={() => setShowChat((v) => !v)}
                        className={cn(
                          'rounded-full border px-3 py-1 text-xs font-heading transition-colors',
                          showChat
                            ? 'border-brand/40 bg-brand/15 text-brand'
                            : 'border-border/70 bg-surface/60 text-muted-foreground hover:text-foreground'
                        )}
                      >
                        {showChat ? 'Hide Timeline' : 'Timeline'}
                      </button>
                    </div>

                    <AnimatePresence initial={false}>
                      {showChat && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: 220, opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{ duration: 0.3, ease: 'easeInOut' }}
                          className="overflow-hidden"
                        >
                          <div className="h-[220px] pb-3">
                            <SessionTimeline events={events} />
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>

                    {!selectedAgent && (
                      <p className="text-xs text-muted-foreground">Selecciona un agente en el mapa para inspeccionarlo.</p>
                    )}
                    {selectedAgent && (
                      <div className="space-y-3">
                        <div>
                          <p className="text-sm font-heading font-semibold text-foreground">{selectedAgent.name}</p>
                          <p className="text-xs text-muted-foreground">Role · {selectedAgent.role || '—'}</p>
                          <p className="text-xs text-muted-foreground">Status · {selectedAgent.status}</p>
                          <AgentControlStatus events={events} agentKey={selectedAgent.agentKey} />
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <MarketingBrandButton
                            label="Pause"
                            onClick={() => void sendAgentCommand('pause')}
                            className="!min-w-0"
                          />
                          <button
                            type="button"
                            onClick={() => void sendAgentCommand('kill')}
                            className="inline-flex h-[46px] min-w-[100px] items-center justify-center rounded-full border border-rose-500/40 bg-rose-500/10 px-5 font-heading text-sm font-medium text-rose-300 transition-colors hover:bg-rose-500/20"
                          >
                            Kill
                          </button>
                        </div>
                      </div>
                    )}
                  </GlassPanel>
                )}

                {agents.length > 0 && <HarnessPanel agents={agents} />}
              </div>
            </div>
          </div>
        )}

        {view === 'chat' && (
          <div className="mx-auto flex w-full max-w-4xl flex-col gap-3 p-4 md:p-6">
            <div className="flex items-center justify-between gap-2">
              <h4 className={cn(avrilTypography.card, 'text-sm')}>Chat de la sesión</h4>
              <span className="text-[11px] text-muted-foreground">Orquestador y agentes</span>
            </div>
            <div id="office-agent-chat" className="min-h-[520px]">
              <OfficeAgentChat
                agents={agents.map((a) => ({
                  agentKey: a.agentKey,
                  name: a.name,
                  role: a.role,
                  status: a.status,
                }))}
                sessionId={sessionId}
                selectedAgentKey={selectedAgentKey}
                onSelectAgent={setSelectedAgentKey}
              />
            </div>
          </div>
        )}

        {view === 'team' && (
          <div className="grid grid-cols-1 gap-4 p-4 md:p-5 xl:grid-cols-[minmax(0,1fr)_360px]">
            <div className="space-y-4">
              <GlassPanel className="space-y-3 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className={cn(avrilTypography.card, 'text-sm')}>Agentes de la sesión</h4>
                  <MarketingBrandButton
                    label="Añadir agente"
                    onClick={() => setShowAddAgent(true)}
                    className="!min-w-0"
                  />
                </div>

                {agents.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    Todavía no hay agentes. Añade el orquestador y los arneses para constituir el equipo.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {agents.map((agent) => {
                      const isSelected = agent.agentKey === selectedAgentKey;
                      const isOrchestrator = agent.role === 'orchestrator';
                      return (
                        <li
                          key={agent.agentKey}
                          className={cn(
                            'flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3',
                            isSelected ? 'border-brand/40 bg-brand/10' : 'border-border/60 bg-surface/40'
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedAgentKey(agent.agentKey)}
                            className="min-w-0 flex-1 text-left"
                          >
                            <p className="truncate text-sm font-medium text-foreground">{agent.name}</p>
                            <p className="truncate font-mono text-[10px] text-muted-foreground">
                              {agent.agentKey} · {agent.role || '—'} · {agent.status}
                              {isOrchestrator ? ' · orquestador' : ''}
                            </p>
                          </button>
                          {!isOrchestrator && (
                            <button
                              type="button"
                              onClick={() => void setOrchestrator(agent.agentKey)}
                              className="rounded-full border border-border/70 px-2.5 py-1 text-[10px] text-muted-foreground hover:text-foreground"
                            >
                              Hacer orquestador
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </GlassPanel>

              {selectedAgent && (
                <AgentExtensionsPanel sessionId={sessionId} agentKey={selectedAgent.agentKey} />
              )}
            </div>

            <div className="space-y-4">
              <GlassPanel className="space-y-3 p-4">
                <h4 className={cn(avrilTypography.card, 'text-sm')}>Quién coordina la sesión</h4>
                <p className="text-xs text-muted-foreground">
                  Actual: {session?.orchestratorAgentKey ?? 'Avril (nativo)'}
                </p>
                <button
                  type="button"
                  disabled={!session?.orchestratorAgentKey}
                  onClick={() => void setOrchestrator(null)}
                  className="rounded-full border border-border/70 px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground disabled:opacity-50"
                >
                  Usar Avril (nativo)
                </button>
              </GlassPanel>

              <HarnessPanel agents={agents} />
            </div>
          </div>
        )}

        {view === 'intentions' && (
          <div className="mx-auto w-full max-w-3xl space-y-4 p-4 md:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className={cn(avrilTypography.card, 'text-sm')}>Intenciones de la sesión</h4>
              <button
                type="button"
                onClick={() => void loadIntentions()}
                className="rounded-full border border-border/70 px-3 py-1 text-[11px] text-muted-foreground hover:text-foreground"
              >
                Actualizar
              </button>
            </div>

            {intentionsError && (
              <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">{intentionsError}</p>
            )}

            {intentionsLoading && <p className="text-xs text-muted-foreground">Cargando intenciones…</p>}

            {!intentionsLoading && intentions && (
              <>
                <GlassPanel className="space-y-2 p-4">
                  <p className="text-[11px] font-heading uppercase tracking-[0.12em] text-muted-foreground">Intención estratégica</p>
                  <p className="text-sm text-foreground">
                    {intentions.strategic?.trim() || 'Sin definir. Pídesela al orquestador en el chat.'}
                  </p>
                </GlassPanel>

                <GlassPanel className="space-y-3 p-4">
                  <p className="text-[11px] font-heading uppercase tracking-[0.12em] text-muted-foreground">Intenciones por arnés</p>
                  {Object.keys(intentions.harness).length === 0 ? (
                    <p className="text-xs text-muted-foreground">Ningún arnés tiene intención propia todavía.</p>
                  ) : (
                    <ul className="space-y-2">
                      {Object.entries(intentions.harness).map(([harness, body]) => (
                        <li key={harness} className="rounded-xl border border-border/60 bg-surface/40 p-3">
                          <p className="text-[10px] font-heading uppercase tracking-wide text-muted-foreground">{harness}</p>
                          <p className="text-sm text-foreground">{body}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </GlassPanel>

                <p className="text-[11px] text-muted-foreground">
                  Las intenciones se editan desde el chat: «fija la intención estratégica…» o «define la intención de Soporte…».
                </p>
              </>
            )}
          </div>
        )}

        {view === 'tasks' && (
          <div className="mx-auto w-full max-w-3xl p-4 md:p-6">
            <GlassPanel className="space-y-2 p-6">
              <h4 className={cn(avrilTypography.card, 'text-sm')}>Tasks</h4>
              <p className="text-xs text-muted-foreground">
                Aquí vivirá el Kanban de la sesión: backlog, en curso, bloqueado y hecho. Todavía no está implementado.
              </p>
              <p className="text-[11px] text-muted-foreground">
                Mientras tanto, el trabajo se asigna desde el chat del orquestador y se sigue en Runs.
              </p>
            </GlassPanel>
          </div>
        )}

        {view === 'runs' && (
          <div className="grid grid-cols-1 gap-4 p-4 md:p-5 xl:grid-cols-2">
            <div className="space-y-4">
              <GlassPanel className="space-y-2 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className={cn(avrilTypography.card, 'text-sm')}>Timeline de la sesión</h4>
                  <Link
                    href="/agents/swarmy"
                    className="rounded-full border border-brand/40 bg-brand/15 px-3 py-1 font-heading text-[11px] text-brand hover:bg-brand/25"
                  >
                    Abrir consola de Runs
                  </Link>
                </div>
                <div className="h-[420px]">
                  <SessionTimeline events={events} />
                </div>
              </GlassPanel>
            </div>
            <div className="space-y-4">
              <HandoffChainPanel events={events} />
              <GlassPanel className="space-y-2 p-4">
                <h4 className={cn(avrilTypography.card, 'text-sm')}>Actividades y evidencias</h4>
                <p className="text-xs text-muted-foreground">
                  La consola de Runs reúne actividades, aprobaciones, ejecuciones y resultados de esta sesión.
                </p>
                <Link
                  href="/agents/swarmy"
                  className="inline-flex rounded-full border border-border/70 px-3 py-1.5 font-heading text-[11px] text-muted-foreground hover:text-foreground"
                >
                  Ver actividades
                </Link>
              </GlassPanel>
            </div>
          </div>
        )}
      </div>

      {showAddAgent && (
        <AddAgentDialog
          sessionId={sessionId}
          orchestratorAgentKey={session?.orchestratorAgentKey ?? null}
          onClose={() => setShowAddAgent(false)}
          onChanged={() => setReloadNonce((value) => value + 1)}
        />
      )}
    </div>
  );
}

function AgentOfficePageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const sessionId = searchParams.get('sessionId')?.trim() || '';
  const authHeaders = useAuthHeaders();
  const { sessions, loading, error } = useCompanySessions(authHeaders, sessionId);
  const [lastSessionId, setLastSessionId] = useState<string | null>(null);
  const [sidebarOpenMobile, setSidebarOpenMobile] = useState(false);
  const [hiddenIds, setHiddenIds] = useState<string[]>([]);
  const [showHidden, setShowHidden] = useState(false);
  const [autoOpenAttempted, setAutoOpenAttempted] = useState(false);

  useEffect(() => {
    setLastSessionId(readLastOfficeSessionId());
    setHiddenIds(readHiddenSessionIds());
  }, [sessionId]);

  const visibleSessions = useMemo(
    () => sessions.filter((session) => !hiddenIds.includes(session._id)),
    [sessions, hiddenIds]
  );

  function toggleHiddenSession(sessionIdToToggle: string) {
    const next = toggleHiddenSessionId(sessionIdToToggle);
    setHiddenIds(next);
    if (next.includes(sessionIdToToggle) && sessionIdToToggle === sessionId) {
      const fallback = sessions.find((session) => !next.includes(session._id));
      if (fallback) openSession(fallback._id);
    }
  }

  // Default: open last / best company in the agents workspace (no empty picker).
  useEffect(() => {
    if (sessionId || loading || autoOpenAttempted) return;
    setAutoOpenAttempted(true);
    const defaultId = pickDefaultSessionId(visibleSessions, readLastOfficeSessionId());
    if (!defaultId) return;
    rememberOfficeSessionId(defaultId);
    router.replace(`/agents/office?sessionId=${encodeURIComponent(defaultId)}`);
  }, [sessionId, loading, visibleSessions, autoOpenAttempted, router]);

  function openSession(nextId: string) {
    rememberOfficeSessionId(nextId);
    setSidebarOpenMobile(false);
    router.push(`/agents/office?sessionId=${encodeURIComponent(nextId)}`);
  }

  const showLoadingEmpty = !sessionId && (loading || (!autoOpenAttempted && sessions.length > 0));

  return (
    <SectionBackdrop className="avril-marketing flex h-[calc(100dvh-5rem)] min-h-0 flex-col overflow-hidden md:h-[calc(100dvh-6.5rem)]">
      <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-border/50 bg-background/30 xl:flex-row">
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/50 px-3 py-2 xl:hidden">
          <button
            type="button"
            onClick={() => setSidebarOpenMobile((v) => !v)}
            className="rounded-full border border-border/70 bg-surface/60 px-3 py-1 text-xs font-heading text-muted-foreground transition-colors hover:text-foreground"
          >
            {sidebarOpenMobile ? 'Hide sessions' : 'Sessions'}
          </button>
          {sessionId ? (
            <p className="truncate font-mono text-[10px] text-muted-foreground">{sessionId.slice(0, 16)}…</p>
          ) : (
            <p className="text-xs text-muted-foreground">Opening company…</p>
          )}
        </div>

        <div
          className={cn(
            'min-h-0 xl:flex xl:h-full xl:w-[260px] xl:shrink-0',
            sidebarOpenMobile ? 'flex max-h-[36vh] shrink-0 xl:max-h-none xl:h-full' : 'hidden xl:flex'
          )}
        >
          <OfficeCompaniesSidebar
            sessions={showHidden ? sessions : visibleSessions}
            loading={loading}
            error={error}
            activeSessionId={sessionId}
            onSelect={openSession}
            hiddenIds={hiddenIds}
            showHidden={showHidden}
            onToggleHidden={toggleHiddenSession}
            onToggleShowHidden={() => setShowHidden((value) => !value)}
          />
        </div>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {sessionId ? (
            <OfficeSessionWorkspace sessionId={sessionId} />
          ) : (
            <OfficeEmptyState
              loading={showLoadingEmpty}
              onResumeLast={
                lastSessionId
                  ? () => {
                      openSession(lastSessionId);
                    }
                  : undefined
              }
            />
          )}
        </div>
      </div>
    </SectionBackdrop>
  );
}

export default function AgentOfficePage() {
  return (
    <Suspense fallback={<div className="p-8 text-sm text-muted-foreground">Loading office…</div>}>
      <AgentOfficePageContent />
    </Suspense>
  );
}
