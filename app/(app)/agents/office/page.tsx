'use client';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Activity, CheckCircle2, ChevronsLeft, ChevronsRight, ShieldAlert, Users, X } from 'lucide-react';
import OfficeWorld2D from '@/src/components/office/OfficeWorld2D';
import SessionTimeline from '@/src/components/office/SessionTimeline';
import OfficeAgentChat from '@/src/components/office/OfficeAgentChat';
import TasksBoard from '@/src/components/office/TasksBoard';
import AgentExtensionsPanel from '@/src/components/office/AgentExtensionsPanel';
import AgentDelegationsPanel from '@/src/components/office/AgentDelegationsPanel';
import AgentMissionsPanel from '@/src/components/office/AgentMissionsPanel';
import BlueprintSidebar from '@/src/components/office/BlueprintSidebar';
import BlueprintWorkspace from '@/src/components/blueprint/BlueprintWorkspace';
import TeamSetupCard from '@/src/components/office/TeamSetupCard';
import OperationPrepCard from '@/src/components/office/OperationPrepCard';
import AddAgentDialog from '@/src/components/office/AddAgentDialog';
import { AgentControlStatus, HandoffChainPanel, HarnessPanel } from '@/src/components/office/SwarmyPanels';
import { Eyebrow } from '@/components/patterns/eyebrow';
import { GlassPanel } from '@/components/patterns/glass-panel';
import { SectionBackdrop } from '@/components/patterns/section-backdrop';
import { MarketingBrandButton } from '@/components/marketing/marketing-brand-button';
import { avrilTypography } from '@/lib/avril-tokens';
import { cn } from '@/lib/utils';
import { readLastOfficeSessionId, rememberOfficeSessionId } from '@/src/lib/officeSessionMemory';
import type { SessionIntentions } from '@/src/lib/convexServer';
import type { HarnessActivityRow } from '@/src/lib/swarmyServer';
import { ORCHESTRATION_DEMO_SHARED_ORG } from '@/src/lib/orchestrationDemoScope';
import { AnimatePresence, motion } from 'framer-motion';

const DASHBOARD_TOKEN = process.env.NEXT_PUBLIC_DASHBOARD_APP_TOKEN ?? '';

type Session = {
  _id: string;
  organizationId?: string;
  chatId?: string;
  companyName?: string;
  chatTitle?: string;
  orchestratorAgentKey?: string;
  status: 'queued' | 'spawning' | 'active' | 'failed' | 'completed';
  spawnRequestId?: string;
  vpsRef?: string;
  containerRef?: string;
  error?: string;
  purpose?: string | null;
  createdAt: string;
  updatedAt: string;
};

type SessionSummary = Session & {
  chatTitle?: string;
  companyName?: string;
  agentCount?: number;
};

function stateTone(status: string) {
  switch (status) {
    case 'working':
    case 'active':
      return 'border-active-line bg-active-soft text-active-text';
    case 'running':
      return 'border-active-line bg-active-soft text-active-text';
    case 'completed':
      return 'border-success-line bg-success-soft text-success-text';
    case 'blocked':
    case 'queued':
    case 'spawning':
      return 'border-approval-line bg-approval-soft text-approval-text';
    case 'failed':
    case 'error':
      return 'border-danger-line bg-danger-soft text-danger-text';
    default:
      return 'border-neutral-line bg-neutral-soft text-neutral-text';
  }
}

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
          // 429 = límite temporal del servidor: se reintenta solo en el próximo ciclo.
          if (res.status !== 429) {
            setError(data?.error?.message || 'Failed to load companies');
          }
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
  onCollapse,
}: {
  sessions: SessionSummary[];
  loading: boolean;
  error: string;
  activeSessionId: string;
  onSelect: (sessionId: string) => void;
  onCollapse?: () => void;
}) {
  return (
    <aside className="flex h-full min-h-0 w-full flex-col border-r border-border/50 bg-surface/30">
      <div className="shrink-0 border-b border-border/50 px-3 py-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 space-y-1">
            <p className="text-[11px] font-heading uppercase tracking-[0.12em] text-muted-foreground">
              Sessions
            </p>
            <p className="text-xs text-muted-foreground">Sessions in your active workspace</p>
          </div>
          {onCollapse && (
            <button
              type="button"
              onClick={onCollapse}
              aria-label="Contraer sesiones"
              title="Contraer sesiones"
              className="hidden shrink-0 rounded-lg border border-border/70 p-1.5 text-muted-foreground hover:text-foreground xl:inline-flex"
            >
              <ChevronsLeft size={14} aria-hidden />
            </button>
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/40 px-3 py-2">
        <Link href="/start" className="text-[11px] text-brand hover:underline">
          + New session
        </Link>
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
            <p className="text-[11px]">Create one via Form/Chat → Send to OpenClaw.</p>
          </div>
        ) : (
          <ul className="space-y-1">
            {sessions.map((session) => {
              const selected = session._id === activeSessionId;
              return (
                <li key={session._id}>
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
type OfficeView = 'office' | 'chat' | 'team' | 'intentions' | 'blueprint' | 'tasks' | 'runs';

const OFFICE_VIEWS: Array<{ id: OfficeView; label: string }> = [
  { id: 'office', label: 'Office' },
  { id: 'chat', label: 'Chat' },
  { id: 'team', label: 'Team' },
  { id: 'intentions', label: 'Intentions' },
  { id: 'blueprint', label: 'Blueprint' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'runs', label: 'Runs' },
];

function OfficeSessionWorkspace({ sessionId }: { sessionId: string }) {
  const [session, setSession] = useState<Session | null>(null);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [events, setEvents] = useState<EventItem[]>([]);
  const [selectedAgentKey, setSelectedAgentKey] = useState<string | null>(null);
  const [view, setView] = useState<OfficeView>('office');
  const [intentions, setIntentions] = useState<SessionIntentions | null>(null);
  const [proposals, setProposals] = useState<Array<Record<string, unknown>>>([]);
  const [activities, setActivities] = useState<HarnessActivityRow[]>([]);
  const [teamMode, setTeamMode] = useState<'list' | 'map'>('list');
  const [intentionsLoading, setIntentionsLoading] = useState(false);
  const [intentionsError, setIntentionsError] = useState('');
  const [intentionDraft, setIntentionDraft] = useState('');
  const [editingIntention, setEditingIntention] = useState(false);
  const [savingIntention, setSavingIntention] = useState(false);
  const [chatDraft, setChatDraft] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [connectionWarning, setConnectionWarning] = useState(false);
  const [showChat, setShowChat] = useState(false);
  const [showDebug, setShowDebug] = useState(false);
  const [showAddAgent, setShowAddAgent] = useState(false);
  const [blueprintCollapsed, setBlueprintCollapsed] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [operatingSummary, setOperatingSummary] = useState<{
    plans: number;
    activePlans: number;
    tasks: number;
    openTasks: number;
    doneTasks: number;
    objectives: number;
  } | null>(null);

  const authHeaders = useAuthHeaders();

  useEffect(() => {
    let cancelled = false;
    if (!sessionId) return undefined;
    fetch(`/api/orchestration/tasks/summary?sessionId=${encodeURIComponent(sessionId)}`, {
      credentials: 'include',
      cache: 'no-store',
      headers: authHeaders,
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!cancelled && res.ok && data?.ok) {
          setOperatingSummary({
            plans: Number(data.plans) || 0,
            activePlans: Number(data.activePlans) || 0,
            tasks: Number(data.tasks) || 0,
            openTasks: Number(data.openTasks) || 0,
            doneTasks: Number(data.doneTasks) || 0,
            objectives: Number(data.objectives) || 0,
          });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [sessionId, view, reloadNonce, authHeaders]);

  useEffect(() => {
    rememberOfficeSessionId(sessionId);
    setSelectedAgentKey(null);
    setShowChat(false);
    setStatusMessage('');
    setShowDebug(false);
  }, [sessionId]);

  useEffect(() => {
    try {
      setBlueprintCollapsed(window.localStorage.getItem('avril-dashboard:office-blueprint-collapsed') === '1');
    } catch {
      // ignore
    }
  }, []);

  function toggleBlueprint() {
    setBlueprintCollapsed((value) => {
      const next = !value;
      try {
        window.localStorage.setItem('avril-dashboard:office-blueprint-collapsed', next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  }

useEffect(() => {
    let active = true;

    let failures = 0;

    async function loadState() {
      // Con la pestaña en segundo plano no se refresca: evita gastar cupo.
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      try {
        const res = await fetch(`/api/orchestration/session?sessionId=${encodeURIComponent(sessionId)}`, {
          cache: 'no-store',
          credentials: 'include',
          headers: authHeaders,
        });
        if (!active) return;

        // 429 es transitorio (protección del servidor): no se pinta como error.
        if (res.status === 429) {
          failures += 1;
          if (failures >= 5) setConnectionWarning(true);
          return;
        }

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          failures += 1;
          if (failures >= 5) setConnectionWarning(true);
          return;
        }

        failures = 0;
        setConnectionWarning(false);
        setSession(data.session ?? null);
        setAgents(Array.isArray(data.agents) ? data.agents : []);
        setEvents(Array.isArray(data.events) ? data.events : []);
        setStatusMessage('');
      } catch {
        if (!active) return;
        failures += 1;
        if (failures >= 5) setConnectionWarning(true);
      }
    }

    void loadState();
    const id = setInterval(loadState, 1200);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void loadState();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      active = false;
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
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

  const workingAgents = agents.filter((agent) => agent.status === 'working').length;
  const blockedAgents = agents.filter((agent) => agent.status === 'blocked');
  const completedActivities = activities.filter((activity) => activity.status === 'completed').length;
  const failedActivities = activities.filter(
    (activity) => activity.status === 'failed' || activity.status === 'blocked'
  );
  const recentActivities = activities.slice(0, 6);

  const specialistAgents = agents.filter(
    (agent) => agent.role !== 'orchestrator' && agent.agentKey !== 'swarm-strategy'
  );
  const hasTeam = specialistAgents.length > 0;
  const hasIntention = Boolean(intentions?.strategic?.trim());
  const hasActivity = activities.length > 0;
  const hasPlan = (operatingSummary?.plans ?? 0) > 0 || (operatingSummary?.tasks ?? 0) > 0;
  const hasWork = hasPlan || hasActivity;
  const showOperational = hasIntention && hasTeam && hasWork;
  const stage: 'direccion' | 'equipo' | 'planificacion' | 'operacion' = !hasIntention
    ? 'direccion'
    : !hasTeam
      ? 'equipo'
      : !hasWork
        ? 'planificacion'
        : 'operacion';
  const stageHint = {
    direccion: 'Define la intención estratégica; después revisaremos el Company Blueprint.',
    equipo: 'El orquestador ya está listo. Activa solo los especialistas que necesites.',
    planificacion: 'Construye la estrategia y organiza las primeras tareas con el orquestador.',
    operacion: 'Supervisa resultados, aprueba lo pendiente y ajusta la intención.',
  }[stage];
  const stageCta = {
    direccion: { label: 'Definir intención', onClick: () => setEditingIntention(true) },
    equipo: { label: 'Activar equipo', onClick: () => setView('team') },
    planificacion: { label: 'Construir estrategia', onClick: () => openChat() },
    operacion: { label: 'Ver Runs', onClick: () => setView('runs') },
  }[stage];

  const defaultChatPrompt = useMemo(() => {
    const goal = intentions?.strategic?.trim();
    if (!goal) {
      return 'Ayúdame a definir la intención estratégica de esta sesión. Hazme solo las preguntas necesarias y propón una formulación concreta. No actives el equipo ni ejecutes actividades todavía.';
    }
    if (!hasTeam) {
      return `Tengo esta intención general: “${goal}”. Antes de recomendar equipo, haz esto en orden:
1. Consulta el Company Blueprint de este workspace y dime qué sabemos y qué falta.
2. Si está vacío o falta la URL, pídeme únicamente la URL pública de mi empresa. No me pidas que explique toda la empresa ni lo que ya esté en el Blueprint.
3. Cuando te dé la URL, investígala con tus capacidades de lectura (web-fetch/You.com) y guarda en el Blueprint solo lo verificable: identidad, sitio, propuesta de valor, cliente ideal, productos, canales y lo que falte.
4. Devuélveme un resumen de lo que encontraste y lo que sigue siendo hipótesis o desconocido, para que yo pueda editar la tarjeta.
5. Después recomiéndame qué arneses activar y por qué.
No actives el equipo ni ejecutes actividades sin mi confirmación.`;
    }
    const team = specialistAgents.map((agent) => agent.name).join(', ');
    if (!hasPlan) {
      return `Tengo esta intención general: “${goal}”. El equipo activo es: ${team}. Construye un plan estratégico breve, objetivos medibles y las primeras tareas en Backlog. Revisa el Company Blueprint y los contratos antes de proponer. No ejecutes actividades.`;
    }
    return `Tengo esta intención general: “${goal}”. El equipo activo es: ${team}. Revisa el plan, las tareas y la evidencia actual; dime qué falta y propón el siguiente ajuste sin ejecutar actividades.`;
  }, [intentions?.strategic, hasTeam, hasPlan, specialistAgents]);

  const openChat = useCallback(
    (prompt?: string) => {
      setChatDraft(prompt ?? null);
      setSelectedAgentKey(orchestratorAgent?.agentKey ?? null);
      setView('chat');
    },
    [defaultChatPrompt, orchestratorAgent?.agentKey]
  );

  const askOrchestrator = useCallback((prompt: string) => {
    setChatDraft(prompt);
    setSelectedAgentKey(orchestratorAgent?.agentKey ?? null);
    setView('chat');
  }, [orchestratorAgent?.agentKey]);

  const RESPONSIBILITY: Record<string, string> = {
    orchestrator: 'Coordina al equipo y delega el trabajo',
    support: 'Atención al cliente y triaje de incidencias',
    b2b: 'Cualificación y relación con cuentas',
    prospecting: 'Descubrimiento de oportunidades',
    marketing: 'Posicionamiento y auditoría de sitio',
  };
  const responsibilityOf = (agent: Agent) => RESPONSIBILITY[agent.role ?? ''] ?? 'Trabajo del equipo';

  const activityForAgent = (agent: Agent) => {
    if (agent.role === 'orchestrator') return null;
    const rows = activities.filter((activity) => activity.harnessType === agent.role);
    return rows.find((activity) => activity.status === 'running' || activity.status === 'queued') ?? rows[0] ?? null;
  };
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
      if (res.status === 429) return; // transitorio: se reintenta al refrescar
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
    void loadIntentions();
  }, [loadIntentions]);

  useEffect(() => {
    if (!editingIntention) setIntentionDraft(intentions?.strategic ?? '');
  }, [intentions, editingIntention]);

  async function saveIntention() {
    const value = intentionDraft.trim();
    if (value.length < 3) return;
    setSavingIntention(true);
    try {
      const res = await fetch('/api/orchestration/intentions', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ sessionId, strategic: value }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        setIntentionsError(data?.error?.message || 'No se pudo guardar la intención.');
        return;
      }
      setIntentions({ strategic: data.strategic ?? null, harness: data.harness ?? {}, updatedAt: data.updatedAt ?? null });
      setEditingIntention(false);
    } catch (error) {
      setIntentionsError(error instanceof Error ? error.message : 'Error de red');
    } finally {
      setSavingIntention(false);
    }
  }

  // Aprobaciones y actividades de la sesión (datos reales, sin polling extra:
  // se recargan al montar y cuando cambia reloadNonce).
  useEffect(() => {
    let active = true;
    async function loadSupervision() {
      const headers = { ...authHeaders };
      const [proposalRes, activityRes] = await Promise.all([
        fetch(`/api/orchestration/proposals?sessionId=${encodeURIComponent(sessionId)}`, {
          cache: 'no-store',
          credentials: 'include',
          headers,
        }).catch(() => null),
        fetch(`/api/orchestration/harness/activities?sessionId=${encodeURIComponent(sessionId)}&limit=20`, {
          cache: 'no-store',
          credentials: 'include',
          headers,
        }).catch(() => null),
      ]);
      if (!active) return;
      if (proposalRes?.ok) {
        const data = await proposalRes.json().catch(() => ({}));
        setProposals(Array.isArray(data?.proposals) ? data.proposals : []);
      }
      if (activityRes?.ok) {
        const data = await activityRes.json().catch(() => ({}));
        setActivities(Array.isArray(data?.activities) ? (data.activities as HarnessActivityRow[]) : []);
      }
    }
    void loadSupervision();
    return () => {
      active = false;
    };
  }, [sessionId, authHeaders, reloadNonce]);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <header className="shrink-0 space-y-3 border-b border-border/50 px-4 py-3 md:px-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <h2 className={cn(avrilTypography.display, 'truncate text-xl md:text-2xl')}>
              {session ? companyLabel(session) : 'Agent Office'}
            </h2>
            <p className="max-w-2xl truncate text-xs text-muted-foreground">
              {session?.purpose?.trim() || 'Sin propósito definido todavía.'}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Link
              href="/blueprint"
              className="rounded-full border border-border/70 bg-surface/60 px-3 py-1.5 font-heading text-xs text-muted-foreground transition-colors hover:border-brand/40 hover:text-brand"
            >
              Blueprint
            </Link>
            <Link
              href="/data"
              className="rounded-full border border-border/70 bg-surface/60 px-3 py-1.5 font-heading text-xs text-muted-foreground transition-colors hover:border-brand/40 hover:text-brand"
            >
              Datos
            </Link>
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

      {connectionWarning && (
        <p className="mx-4 mt-3 rounded-lg border border-border/60 bg-surface/50 px-3 py-2 text-[11px] text-muted-foreground">
          Sin conexión con el servidor, reintentando…
        </p>
      )}

      {statusMessage && (
        <p className="mx-4 mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          {statusMessage}
        </p>
      )}

      <div
        className={cn(
          'min-h-0 flex-1',
          view === 'chat' ? 'overflow-hidden' : 'overflow-y-auto overscroll-contain [scrollbar-gutter:stable]'
        )}
      >
        {view === 'office' && (
          <div className="p-4 md:p-5">
            <div
              className={cn(
                'grid gap-4',
                blueprintCollapsed
                  ? 'xl:grid-cols-[minmax(0,1fr)_52px]'
                  : 'xl:grid-cols-[minmax(0,1fr)_340px]'
              )}
            >
            <div className="space-y-4">
            {/* 1. Dirección estratégica */}
            <div
              id="session-intention"
              className="space-y-3 rounded-2xl border p-5"
              style={{ backgroundColor: 'var(--sem-mint-soft)', borderColor: 'var(--sem-mint-line)' }}
            >
              <p className="text-[10px] font-heading uppercase tracking-[0.16em] text-mint-text">
                1 · Dirección estratégica
              </p>

              {!hasIntention && !editingIntention ? (
                <>
                  <h3 className={cn(avrilTypography.display, 'text-xl text-foreground md:text-2xl')}>
                    ¿Qué vamos a conseguir?
                  </h3>
                  <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">
                    Define el objetivo de esta sesión. El orquestador ya está listo; el Company Blueprint y el equipo se completan después.
                  </p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setEditingIntention(true)}
                      className="rounded-full border border-mint bg-mint px-4 py-1.5 font-heading text-xs font-semibold text-black transition-opacity hover:opacity-90"
                    >
                      Definir intención
                    </button>
                    <button
                      type="button"
                      onClick={() => openChat()}
                      className="rounded-full border border-mint-line bg-surface/60 px-4 py-1.5 font-heading text-xs text-foreground transition-colors hover:bg-surface"
                    >
                      Hablar con el orquestador
                    </button>
                  </div>
                </>
              ) : editingIntention ? (
                <>
                  <h3 className={cn(avrilTypography.display, 'text-lg')}>
                    {hasIntention ? 'Modificar la intención' : '¿Qué vamos a conseguir?'}
                  </h3>
                  <textarea
                    value={intentionDraft}
                    onChange={(event) => setIntentionDraft(event.target.value)}
                    rows={3}
                    maxLength={600}
                    placeholder="Ejemplo: conseguir los primeros 10 clientes de Avril en México."
                    className="w-full rounded-xl border border-border/70 bg-black/30 px-3 py-2 text-sm text-foreground outline-none focus:border-brand/50"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={savingIntention || intentionDraft.trim().length < 3}
                      onClick={() => void saveIntention()}
                      className="rounded-full border border-mint bg-mint px-4 py-1.5 font-heading text-xs font-semibold text-black transition-opacity hover:opacity-90 disabled:opacity-50"
                    >
                      {savingIntention ? 'Guardando…' : 'Guardar intención'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingIntention(false);
                        setIntentionDraft(intentions?.strategic ?? '');
                      }}
                      className="rounded-full border border-border/70 px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground"
                    >
                      Cancelar
                    </button>
                    <span className="text-[11px] text-muted-foreground">{intentionDraft.trim().length}/600</span>
                  </div>
                </>
              ) : (
                <>
                  <h3 className="text-lg leading-relaxed text-foreground">{intentions?.strategic}</h3>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setEditingIntention(true)}
                      className="rounded-full border border-mint-line px-3 py-1.5 font-heading text-xs text-mint-text hover:bg-mint-soft"
                    >
                      Modificar
                    </button>
                    <button
                      type="button"
                      onClick={() => openChat()}
                      className="rounded-full border border-mint bg-mint px-3 py-1.5 font-heading text-xs font-semibold text-black hover:opacity-90"
                    >
                      Hablar con el orquestador
                    </button>
                    {intentions?.updatedAt && (
                      <span className="text-[11px] text-muted-foreground">
                        Actualizada {new Date(intentions.updatedAt).toLocaleString()}
                      </span>
                    )}
                  </div>
                  {Object.keys(intentions?.harness ?? {}).length > 0 && (
                    <div className="space-y-1 border-t border-border/50 pt-2">
                      <p className="text-[10px] font-heading uppercase tracking-[0.12em] text-muted-foreground">
                        Intenciones individuales
                      </p>
                      <ul className="space-y-1">
                        {Object.entries(intentions?.harness ?? {}).map(([harness, body]) => (
                          <li key={harness} className="text-xs text-muted-foreground">
                            <span className="font-heading text-foreground/80">{harness}</span> · {body}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              )}

              {intentionsError && (
                <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                  {intentionsError}
                </p>
              )}
            </div>

            <OperationPrepCard
              sessionId={sessionId}
              agents={agents.map((agent) => ({
                agentKey: agent.agentKey,
                name: agent.name,
                role: agent.role ?? '',
                status: agent.status,
              }))}
              onOpenBlueprint={() => setView('blueprint')}
              onOpenTeam={() => setView('team')}
              onAskOrchestrator={askOrchestrator}
            />

            <div className={cn('space-y-4', showOperational && 'hidden')}>
            <TeamSetupCard
              sessionId={sessionId}
              agents={agents.map((agent) => ({
                agentKey: agent.agentKey,
                name: agent.name,
                role: agent.role ?? '',
                status: agent.status,
              }))}
              intention={intentions?.strategic ?? ''}
              onChanged={() => setReloadNonce((value) => value + 1)}
              onOpenTeam={() => setView('team')}
            />

            {hasTeam && (
              <GlassPanel className="flex flex-wrap items-center justify-between gap-2 p-4">
                <div>
                  <p className="font-heading text-[10px] uppercase tracking-[0.16em] text-muted-foreground">4 · Estrategia y Kanban</p>
                  <p className="mt-0.5 text-sm text-foreground">Convierte la intención y el equipo en plan, objetivos y tareas.</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      askOrchestrator(
                        `Tengo esta intención: “${intentions?.strategic ?? ''}”. El equipo activo está listo. Construye un plan estratégico breve, objetivos medibles y las primeras tareas en Backlog. Revisa el Company Blueprint y los contratos antes de proponer. No ejecutes actividades.`
                      )
                    }
                    className="rounded-full border border-brand/40 bg-brand/15 px-3 py-1.5 text-[11px] text-brand"
                  >
                    Construir estrategia
                  </button>
                  <button
                    type="button"
                    onClick={() => setView('tasks')}
                    className="rounded-full border border-border/60 px-3 py-1.5 text-[11px] text-muted-foreground hover:text-foreground"
                  >
                    Abrir Kanban
                  </button>
                </div>
              </GlassPanel>
            )}
            </div>

            {/* 2. Siguiente paso */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-step-line bg-step-soft px-4 py-2.5">
              <p className="text-xs text-muted-foreground">
                <span className="font-heading uppercase tracking-[0.12em] text-step-text">Siguiente paso</span>
                <span className="mx-2 text-border">·</span>
                {stageHint}
              </p>
              <button
                type="button"
                onClick={stageCta.onClick}
                className="rounded-full border border-step-line bg-step px-3 py-1 font-heading text-[11px] font-semibold text-black transition-opacity hover:opacity-90"
              >
                {stageCta.label}
              </button>
            </div>

            {/* 3. Indicadores */}
            <div className={cn('grid grid-cols-2 gap-3 lg:grid-cols-4', !showOperational && 'hidden')}>
              {[
                {
                  label: 'Agentes',
                  value: agents.length,
                  hint: 'en la sesión',
                  icon: Users,
                  tone: 'neutral',
                  borderColor: 'var(--sem-neutral-line)',
                  accent: 'text-neutral-text',
                },
                {
                  label: 'Trabajando',
                  value: workingAgents,
                  hint: 'ahora mismo',
                  icon: Activity,
                  tone: 'active',
                  borderColor: 'var(--sem-active-line)',
                  accent: 'text-active-text',
                },
                {
                  label: 'Aprobaciones',
                  value: proposals.length,
                  hint: 'pendientes',
                  icon: ShieldAlert,
                  tone: 'approval',
                  borderColor: 'var(--sem-approval-line)',
                  accent: 'text-approval-text',
                },
                {
                  label: 'Completadas',
                  value: completedActivities,
                  hint: 'actividades',
                  icon: CheckCircle2,
                  tone: 'success',
                  borderColor: 'var(--sem-success-line)',
                  accent: 'text-success-text',
                },
              ].map((stat) => {
                const Icon = stat.icon;
                return (
                  <GlassPanel
                    key={stat.label}
                    className="space-y-1 border p-4"
                    style={{ borderColor: stat.borderColor }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[10px] font-heading uppercase tracking-[0.14em] text-muted-foreground">
                        {stat.label}
                      </p>
                      <Icon size={14} className={stat.accent} aria-hidden />
                    </div>
                    <p className={cn('text-2xl font-heading', stat.value > 0 ? stat.accent : 'text-foreground')}>
                      {stat.value}
                    </p>
                    <p className="text-[11px] text-muted-foreground">{stat.hint}</p>
                  </GlassPanel>
                );
              })}
            </div>

            <div className={cn('grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_340px]', !showOperational && 'hidden')}>
              <div className="space-y-4">
                {/* 4. Equipo */}
                <GlassPanel className="space-y-3 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className={cn(avrilTypography.card, 'text-sm')}>Equipo</h4>
                    <div className="flex gap-1" role="tablist" aria-label="Vista del equipo">
                      {(['list', 'map'] as const).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          role="tab"
                          aria-selected={teamMode === mode}
                          onClick={() => setTeamMode(mode)}
                          className={cn(
                            'rounded-full border px-2.5 py-1 text-[11px] font-heading transition-colors',
                            teamMode === mode
                              ? 'border-brand/40 bg-brand/15 text-brand'
                              : 'border-border/70 bg-surface/60 text-muted-foreground hover:text-foreground'
                          )}
                        >
                          {mode === 'list' ? 'Lista' : 'Mapa'}
                        </button>
                      ))}
                    </div>
                  </div>

                  {agents.length === 0 ? (
                    <div className="space-y-2 rounded-xl border border-border/60 bg-surface/40 p-4">
                      <p className="text-sm text-foreground">Esta sesión todavía no tiene agentes.</p>
                      <p className="text-xs text-muted-foreground">
                        La sesión existe y está vacía a propósito. Añade el orquestador y los arneses desde Team.
                      </p>
                      <button
                        type="button"
                        onClick={() => setView('team')}
                        className="rounded-full border border-brand/40 bg-brand/15 px-3 py-1.5 font-heading text-xs text-brand hover:bg-brand/25"
                      >
                        Ir a Team
                      </button>
                    </div>
                  ) : teamMode === 'list' ? (
                    <ul className="space-y-1.5">
                      {agents.map((agent) => {
                        const current = activityForAgent(agent);
                        const selected = agent.agentKey === selectedAgentKey;
                        return (
                          <li key={agent.agentKey}>
                            <button
                              type="button"
                              onClick={() => setSelectedAgentKey(agent.agentKey)}
                              className={cn(
                                'flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left transition-colors',
                                selected ? '' : 'border-white/10 bg-surface/60 hover:border-white/20'
                              )}
                              style={
                                selected
                                  ? {
                                      backgroundColor: 'var(--sem-direction-soft)',
                                      borderColor: 'var(--sem-direction-line)',
                                    }
                                  : undefined
                              }
                            >
                              <span className="min-w-0">
                                <span className="block truncate text-sm font-medium text-foreground">{agent.name}</span>
                                <span className="block truncate text-[11px] text-muted-foreground">
                                  {responsibilityOf(agent)}
                                </span>
                                {current && (
                                  <span className="block truncate text-[11px] text-muted-foreground/80">
                                    Ahora: {current.title || current.activity}
                                  </span>
                                )}
                              </span>
                              <span
                                className={cn(
                                  'shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-heading uppercase tracking-wide',
                                  stateTone(agent.status)
                                )}
                              >
                                {agent.status}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <OfficeWorld2D
                      agents={agents}
                      selectedAgentKey={selectedAgentKey}
                      onSelectAgent={setSelectedAgentKey}
                    />
                  )}
                </GlassPanel>

                {/* 5. Supervisión */}
                <GlassPanel className="space-y-3 p-4">
                  <h4 className={cn(avrilTypography.card, 'text-sm')}>Supervisión</h4>
                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    <div className="space-y-2">
                      <p className="text-[10px] font-heading uppercase tracking-[0.12em] text-muted-foreground">
                        Requiere tu atención
                      </p>
                      {proposals.length === 0 && blockedAgents.length === 0 && failedActivities.length === 0 ? (
                        <p className="text-xs text-muted-foreground">Nada pendiente. Todo en orden.</p>
                      ) : (
                        <ul className="space-y-1.5 text-xs">
                          {proposals.slice(0, 4).map((proposal, index) => (
                            <li
                              key={String(proposal._id ?? index)}
                              className="rounded-lg border border-approval-line bg-approval-soft px-2.5 py-1.5 text-approval-text"
                            >
                              Aprobación pendiente · {String(proposal.summary ?? proposal.tool ?? 'acción')}
                            </li>
                          ))}
                          {blockedAgents.map((agent) => (
                            <li
                              key={`blocked-${agent.agentKey}`}
                              className="rounded-lg border border-danger-line bg-danger-soft px-2.5 py-1.5 text-danger-text"
                            >
                              {agent.name} está bloqueado
                            </li>
                          ))}
                          {failedActivities.slice(0, 3).map((activity) => (
                            <li
                              key={activity.activityId}
                              className="rounded-lg border border-danger-line bg-danger-soft px-2.5 py-1.5 text-danger-text"
                            >
                              {activity.title || activity.activity} · {activity.status}
                            </li>
                          ))}
                        </ul>
                      )}
                      <button
                        type="button"
                        onClick={() => openChat()}
                        className="text-[11px] text-brand hover:underline"
                      >
                        Revisar en Chat →
                      </button>
                    </div>

                    <div className="space-y-2">
                      <p className="text-[10px] font-heading uppercase tracking-[0.12em] text-muted-foreground">
                        Actividad reciente
                      </p>
                      {recentActivities.length === 0 ? (
                        <p className="text-xs text-muted-foreground">Sin actividad todavía.</p>
                      ) : (
                        <ul className="space-y-1.5">
                          {recentActivities.slice(0, 5).map((activity) => (
                            <li
                              key={activity.activityId}
                              className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-surface/40 px-2.5 py-1.5"
                            >
                              <span className="min-w-0">
                                <span className="block truncate text-[11px] text-foreground">
                                  {activity.title || activity.activity}
                                </span>
                                <span className="block truncate font-mono text-[10px] text-muted-foreground">
                                  {activity.harnessType} · {new Date(activity.createdAt).toLocaleString()}
                                </span>
                              </span>
                              <span
                                className={cn(
                                  'shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-heading uppercase tracking-wide',
                                  stateTone(activity.status)
                                )}
                              >
                                {activity.status}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                      <button
                        type="button"
                        onClick={() => setView('runs')}
                        className="text-[11px] text-brand hover:underline"
                      >
                        Ver Runs →
                      </button>
                    </div>
                  </div>
                </GlassPanel>
              </div>

              {/* Inspector contextual */}
              <div className="min-w-0">
                <GlassPanel className="space-y-3 p-4">
                  <h4 className={cn(avrilTypography.card, 'text-sm')}>Inspector</h4>
                  {!selectedAgent ? (
                    <p className="text-xs text-muted-foreground">
                      Selecciona un agente en el equipo para ver su estado, su actividad y abrir su chat.
                    </p>
                  ) : (
                    <>
                      <div className="space-y-1">
                        <p className="text-sm font-heading font-semibold text-foreground">{selectedAgent.name}</p>
                        <p className="text-[11px] text-muted-foreground">{responsibilityOf(selectedAgent)}</p>
                        <span
                          className={cn(
                            'inline-block rounded-full border px-2 py-0.5 text-[10px] font-heading uppercase tracking-wide',
                            stateTone(selectedAgent.status)
                          )}
                        >
                          {selectedAgent.status}
                        </span>
                      </div>

                      <div className="rounded-lg border border-border/60 bg-surface/40 p-2.5">
                        <p className="text-[10px] font-heading uppercase tracking-[0.12em] text-muted-foreground">
                          Actividad actual
                        </p>
                        {(() => {
                          const current = activityForAgent(selectedAgent);
                          if (!current) {
                            return <p className="text-xs text-muted-foreground">Sin actividad en curso.</p>;
                          }
                          return (
                            <p className="text-xs text-foreground">
                              {current.title || current.activity} · {current.status}
                            </p>
                          );
                        })()}
                      </div>

                      <button
                        type="button"
                        onClick={() => openChat()}
                        className="w-full rounded-full border border-direction bg-direction px-3 py-1.5 font-heading text-xs font-semibold text-black hover:opacity-90"
                      >
                        Abrir chat
                      </button>

                      <div className="flex flex-wrap gap-2 border-t border-border/50 pt-2">
                        <button
                          type="button"
                          onClick={() => void sendAgentCommand('pause')}
                          className="rounded-full border border-neutral-line bg-neutral-soft px-2.5 py-1 text-[11px] text-neutral-text hover:bg-surface"
                        >
                          Pause
                        </button>
                        <button
                          type="button"
                          onClick={() => void sendAgentCommand('kill')}
                          className="rounded-full border border-danger-line bg-danger-soft px-2.5 py-1 text-[11px] text-danger-text hover:opacity-90"
                        >
                          Kill
                        </button>
                      </div>
                    </>
                  )}
                </GlassPanel>
              </div>
            </div>
            </div>
            <BlueprintSidebar
              intention={intentions?.strategic ?? ''}
              onEditIntention={() => {
                setEditingIntention(true);
                document.getElementById('session-intention')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
              }}
              onAskOrchestrator={askOrchestrator}
              sessionId={sessionId}
              collapsed={blueprintCollapsed}
              onToggle={toggleBlueprint}
            />
            </div>
          </div>
        )}

        {view === 'chat' && (
          <div className="mx-auto flex h-full min-h-0 w-full max-w-4xl flex-col gap-2 p-3 md:p-4">
            <div className="flex items-center justify-between gap-2">
              <h4 className={cn(avrilTypography.card, 'text-sm')}>Chat de la sesión</h4>
              <span className="text-[11px] text-muted-foreground">Orquestador y agentes</span>
            </div>
            <div
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2"
              style={{ backgroundColor: 'var(--sem-mint-soft)', borderColor: 'var(--sem-mint-line)' }}
            >
              <p className="min-w-0 text-sm text-foreground/90">
                <span className="font-heading uppercase tracking-[0.12em] text-mint-text">Intención</span>
                <span className="mx-2 text-mint-text/50">·</span>
                {intentions?.strategic?.trim() || 'Sin definir todavía.'}
              </p>
              <button
                type="button"
                onClick={() => setView('office')}
                className="shrink-0 text-[11px] text-mint-text hover:underline"
              >
                {intentions?.strategic?.trim() ? 'Ver en Office' : 'Definir en Office'}
              </button>
            </div>
            <div id="office-agent-chat" className="min-h-0 flex-1">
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
                draft={chatDraft}
                starterPrompt={defaultChatPrompt}
                onDraftConsumed={() => setChatDraft(null)}
                draftScope={`${session?.organizationId ?? 'org'}:${sessionId}`}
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
              <AgentMissionsPanel sessionId={sessionId} />
              <AgentDelegationsPanel sessionId={sessionId} />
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

        {view === 'blueprint' && (
          <div className="p-4 md:p-5">
            <BlueprintWorkspace sessionId={sessionId} />
          </div>
        )}

        {view === 'tasks' && (
          <div className="h-full min-h-0">
            {sessionId ? (
              <TasksBoard sessionId={sessionId} />
            ) : (
              <div className="mx-auto w-full max-w-3xl p-4 md:p-6">
                <GlassPanel className="space-y-2 p-6">
                  <h4 className={cn(avrilTypography.card, 'text-sm')}>Operaciones</h4>
                  <p className="text-xs text-muted-foreground">Abre o crea una sesión para usar el tablero.</p>
                </GlassPanel>
              </div>
            )}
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
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [autoOpenAttempted, setAutoOpenAttempted] = useState(false);

  useEffect(() => {
    setLastSessionId(readLastOfficeSessionId());
    try {
      setSidebarCollapsed(window.localStorage.getItem('avril-dashboard:office-sidebar-collapsed') === '1');
    } catch {
      // ignore
    }
  }, [sessionId]);

  function toggleSidebar() {
    setSidebarCollapsed((value) => {
      const next = !value;
      try {
        window.localStorage.setItem('avril-dashboard:office-sidebar-collapsed', next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  }

  // Si el workspace activo cambió, el `sessionId` de la URL puede pertenecer a
  // la organización anterior. Nunca dejamos la página consultando una sesión
  // ajena: se sustituye por una sesión válida del workspace o por el selector.
  useEffect(() => {
    if (!sessionId || loading) return;
    if (sessions.some((session) => String(session._id) === String(sessionId))) return;
    const fallback = pickDefaultSessionId(sessions, null);
    router.replace(
      fallback
        ? `/agents/office?sessionId=${encodeURIComponent(fallback)}`
        : '/agents/office'
    );
  }, [sessionId, loading, sessions, router]);

  // Default: open last / best company in the agents workspace (no empty picker).
  useEffect(() => {
    if (sessionId || loading || autoOpenAttempted) return;
    setAutoOpenAttempted(true);
    const defaultId = pickDefaultSessionId(sessions, readLastOfficeSessionId());
    if (!defaultId) return;
    rememberOfficeSessionId(defaultId);
    router.replace(`/agents/office?sessionId=${encodeURIComponent(defaultId)}`);
  }, [sessionId, loading, sessions, autoOpenAttempted, router]);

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

        {sidebarCollapsed && (
          <div className="hidden w-[52px] shrink-0 flex-col items-center gap-3 border-r border-border/50 bg-surface/30 py-3 xl:flex">
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label="Expandir sesiones"
              title="Expandir sesiones"
              className="rounded-lg border border-border/70 p-1.5 text-muted-foreground hover:text-foreground"
            >
              <ChevronsRight size={14} aria-hidden />
            </button>
            <span
              className="text-[10px] font-heading uppercase tracking-[0.24em] text-muted-foreground"
              style={{ writingMode: 'vertical-rl' }}
            >
              Sessions
            </span>
          </div>
        )}

        <div
          className={cn(
            'min-h-0',
            sidebarCollapsed ? 'xl:hidden' : 'xl:flex xl:h-full xl:w-[260px] xl:shrink-0',
            sidebarOpenMobile ? 'flex max-h-[36vh] shrink-0 xl:max-h-none xl:h-full' : 'hidden xl:flex'
          )}
        >
          <OfficeCompaniesSidebar
            sessions={sessions}
            loading={loading}
            error={error}
            activeSessionId={sessionId}
            onSelect={openSession}
            onCollapse={toggleSidebar}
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
