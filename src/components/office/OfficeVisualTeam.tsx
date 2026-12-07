'use client';

import { useEffect, useMemo, useState } from 'react';
import OfficeWorld2D from '@/src/components/office/OfficeWorld2D';
import type { HarnessActivityItem } from '@/src/components/office/HarnessActivityPanel';
import { displayAgentName } from '@/src/lib/agentDisplay';

const DASHBOARD_TOKEN = process.env.NEXT_PUBLIC_DASHBOARD_APP_TOKEN ?? '';

const TRANSFER_STATUS: Record<string, string> = {
  queued: 'en cola',
  running: 'en curso',
  completed: 'completada',
  failed: 'fallida',
  blocked: 'bloqueada',
  cancelled: 'cancelada',
};

type VisualAgent = {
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

type DelegationLite = {
  parentAgentKey?: string;
  childAgentKey?: string;
  status?: string;
};

/**
 * Canvas operativo de Team: organigrama real y transferencias observadas.
 * No dibuja colaboraciones sin una delegación persistida.
 */
export default function OfficeVisualTeam({
  sessionId,
  agents,
  selectedAgentKey,
  onSelectAgent,
}: {
  sessionId: string;
  agents: VisualAgent[];
  selectedAgentKey: string | null;
  onSelectAgent: (agentKey: string) => void;
}) {
  const [activities, setActivities] = useState<HarnessActivityItem[]>([]);
  const [delegations, setDelegations] = useState<DelegationLite[]>([]);

  useEffect(() => {
    let live = true;
    const headers: Record<string, string> = DASHBOARD_TOKEN
      ? { 'x-dashboard-token': DASHBOARD_TOKEN }
      : {};
    async function load() {
      try {
        const [activitiesRes, delegationsRes] = await Promise.all([
          fetch(
            `/api/orchestration/harness/activities?sessionId=${encodeURIComponent(sessionId)}&includeResult=false&limit=50`,
            { credentials: 'include', cache: 'no-store', headers }
          ).catch(() => null),
          fetch(`/api/orchestration/delegations?sessionId=${encodeURIComponent(sessionId)}`, {
            credentials: 'include',
            cache: 'no-store',
            headers,
          }).catch(() => null),
        ]);
        if (!live) return;
        if (activitiesRes?.ok) {
          const body = await activitiesRes.json().catch(() => ({}));
          setActivities(Array.isArray(body?.activities) ? body.activities : []);
        }
        if (delegationsRes?.ok) {
          const body = await delegationsRes.json().catch(() => ({}));
          setDelegations(Array.isArray(body?.delegations) ? body.delegations : []);
        }
      } catch {
        // El canvas conserva la última lectura buena.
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

  const latestActivityByAgent = useMemo(() => {
    const ordered = [...activities].sort(
      (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)
    );
    const byHarness = new Map<string, HarnessActivityItem>();
    for (const activity of ordered) {
      if (!byHarness.has(activity.harnessType)) byHarness.set(activity.harnessType, activity);
    }
    const result: Record<string, string> = {};
    for (const agent of agents) {
      const harness = agent.role === 'orchestrator' ? 'orchestrator' : agent.role || agent.agentKey;
      const activity = byHarness.get(harness);
      result[agent.agentKey] = activity?.title || activity?.activity || 'Sin actividad actual';
    }
    return result;
  }, [activities, agents]);

  const orchestrator = agents.find(
    (agent) =>
      agent.role === 'orchestrator' ||
      agent.agentKey === 'swarm-strategy' ||
      (agent.meta &&
        typeof agent.meta === 'object' &&
        (agent.meta as Record<string, unknown>).orchestrator === true)
  );
  const knownKeys = new Set(agents.map((agent) => agent.agentKey));
  const explicitHierarchy = agents
    .filter((agent) => agent.parentAgentKey && knownKeys.has(agent.parentAgentKey))
    .map((agent) => `${displayAgentName(
      agents.find((candidate) => candidate.agentKey === agent.parentAgentKey) ?? null
    )} → ${displayAgentName(agent)}`);
  const hierarchy = orchestrator
    ? agents.filter((agent) => agent.agentKey !== orchestrator.agentKey)
    : [];
  const transfers = [...new Map(
    delegations
      .filter((delegation) => delegation.parentAgentKey && delegation.childAgentKey)
      .filter(
        (delegation) =>
          knownKeys.has(String(delegation.parentAgentKey)) &&
          knownKeys.has(String(delegation.childAgentKey))
      )
      .map((delegation) => [
        `${delegation.parentAgentKey}:${delegation.childAgentKey}`,
        delegation,
      ])
  ).values()];

  return (
    <div className="space-y-2">
      <OfficeWorld2D
        agents={agents}
        selectedAgentKey={selectedAgentKey}
        onSelectAgent={onSelectAgent}
        lastActivityByAgent={latestActivityByAgent}
      />

      <div className="flex flex-col gap-1 rounded-xl border border-border/50 bg-background/30 px-3 py-2 text-[10px] text-muted-foreground">
        <p>
          <span className="font-heading uppercase tracking-wide text-foreground/70">Jerarquía:</span>{' '}
          {explicitHierarchy.length
            ? explicitHierarchy.join(' · ')
            : orchestrator
              ? `${displayAgentName(orchestrator)} → ${
                  hierarchy.length
                    ? hierarchy.map((agent) => displayAgentName(agent)).join(', ')
                    : 'sin especialistas'
                }`
              : 'sin coordinador registrado'}
        </p>
        <p>
          <span className="font-heading uppercase tracking-wide text-foreground/70">Transferencias reales:</span>{' '}
          {transfers.length
            ? transfers
                .map(
                  (delegation) =>
                    `${displayAgentName(
                      agents.find((agent) => agent.agentKey === delegation.parentAgentKey) ?? null
                    )} → ${displayAgentName(
                      agents.find((agent) => agent.agentKey === delegation.childAgentKey) ?? null
                    )} (${TRANSFER_STATUS[delegation.status ?? ''] ?? delegation.status ?? 'registrada'})`
                )
                .join(' · ')
            : 'sin delegaciones registradas'}
        </p>
      </div>
    </div>
  );
}
