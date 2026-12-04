'use client';

/**
 * Mapa jerárquico del equipo (Office).
 *
 * No es una oficina virtual: es un organigrama legible. El orquestador arriba,
 * una línea de distribución y los arneses debajo, cada uno con su estado real y
 * su avatar. Sin agentes no se renderiza nada (la vista muestra su estado vacío).
 */

import Image from 'next/image';
import { cn } from '@/lib/utils';

type AgentStatus = 'spawning' | 'idle' | 'working' | 'blocked' | 'completed' | 'error';

type AgentNode = {
  _id: string;
  agentKey: string;
  parentAgentKey?: string;
  name: string;
  role?: string;
  status: AgentStatus;
  x?: number;
  y?: number;
  meta?: unknown;
};

const AGENT_AVATAR_IMAGES: Record<string, string> = {
  ava: '/agents/ava-alien.png',
};
const DEFAULT_AGENT_IMAGE = '/agents/ava-alien.png';

const STATUS_META: Record<AgentStatus, { label: string; dot: string; text: string }> = {
  idle: { label: 'Disponible', dot: 'bg-emerald-400', text: 'text-emerald-300' },
  working: { label: 'Trabajando', dot: 'bg-sky-400', text: 'text-sky-300' },
  spawning: { label: 'Iniciando', dot: 'bg-amber-400', text: 'text-amber-300' },
  blocked: { label: 'Requiere aprobación', dot: 'bg-amber-400', text: 'text-amber-300' },
  completed: { label: 'Completado', dot: 'bg-emerald-400', text: 'text-emerald-300' },
  error: { label: 'Error', dot: 'bg-rose-400', text: 'text-rose-300' },
};

function isOrchestrator(agent: AgentNode): boolean {
  const meta = agent.meta && typeof agent.meta === 'object' ? (agent.meta as Record<string, unknown>) : {};
  return meta.orchestrator === true || agent.role === 'orchestrator' || agent.agentKey === 'swarm-strategy';
}

function AgentCard({
  agent,
  selected,
  onSelect,
}: {
  agent: AgentNode;
  selected: boolean;
  onSelect: () => void;
}) {
  const status = STATUS_META[agent.status] ?? STATUS_META.idle;
  const orchestrator = isOrchestrator(agent);
  const avatar = AGENT_AVATAR_IMAGES[agent.agentKey] ?? DEFAULT_AGENT_IMAGE;

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={cn(
        'flex w-full max-w-[230px] flex-col gap-1 rounded-2xl border bg-surface/60 p-3 text-left transition-colors hover:bg-surface/80',
        selected ? 'border-brand/60 ring-2 ring-brand/30' : 'border-border/60'
      )}
    >
      <span className="flex min-w-0 items-center gap-2">
        <Image
          src={avatar}
          alt=""
          width={28}
          height={28}
          className="h-7 w-7 shrink-0 rounded-full border border-white/10 object-cover"
        />
        <span className={cn('h-2 w-2 shrink-0 rounded-full', status.dot)} aria-hidden />
        <span className="truncate text-sm font-heading font-semibold text-foreground">{agent.name}</span>
      </span>
      <span className={cn('pl-1 text-xs', status.text)}>{status.label}</span>
      <span className="pl-1 text-[10px] uppercase tracking-wide text-muted-foreground">
        {orchestrator ? 'Coordinación' : 'Arnés nativo'}
      </span>
    </button>
  );
}

export default function OfficeWorld2D({
  agents,
  selectedAgentKey,
  onSelectAgent,
}: {
  agents: AgentNode[];
  selectedAgentKey?: string | null;
  onSelectAgent: (agentKey: string) => void;
}) {
  if (agents.length === 0) return null;

  const orchestrator = agents.find(isOrchestrator) ?? null;
  const harnesses = agents.filter((agent) => agent !== orchestrator);
  const columns = Math.max(1, harnesses.length);
  // La línea horizontal une los centros de la primera y la última columna.
  const edge = 50 / columns;

  return (
    <div className="w-full overflow-x-auto rounded-2xl border border-border/50 bg-background/40 p-5 md:p-6">
      <div className="mx-auto flex min-w-[620px] max-w-3xl flex-col items-center">
        {orchestrator && (
          <AgentCard
            agent={orchestrator}
            selected={selectedAgentKey === orchestrator.agentKey}
            onSelect={() => onSelectAgent(orchestrator.agentKey)}
          />
        )}

        {harnesses.length > 0 && (
          <>
            {orchestrator && <div className="h-5 w-px bg-border" aria-hidden />}

            <div className="relative w-full pt-0">
              <div
                className="absolute top-0 h-px bg-border"
                style={{ left: `${edge}%`, right: `${edge}%` }}
                aria-hidden
              />

              <div
                className="grid gap-3"
                style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
              >
                {harnesses.map((agent) => (
                  <div key={agent.agentKey} className="flex flex-col items-center">
                    <div className="h-5 w-px bg-border" aria-hidden />
                    <AgentCard
                      agent={agent}
                      selected={selectedAgentKey === agent.agentKey}
                      onSelect={() => onSelectAgent(agent.agentKey)}
                    />
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
