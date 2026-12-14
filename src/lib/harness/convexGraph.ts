/**
 * Candidatos de recuperación desde los datos reales del Dashboard para la
 * sesión/organización autorizada: Company Blueprint, Avril Data, topología de
 * agentes, provenance y eventos de interacción. RootRouter aplica presupuesto.
 */
import { listOrchestrationAgents, listOrchestrationEvents } from '../convexServer.ts';
import { getWorkspaceBlueprint } from '../blueprintServer.ts';
import { listCollections } from '../dataServer.ts';
import type { GraphContextCandidate } from '../../../packages/harness-runtime/src/graphContext.ts';

function truncate(value: string, max = 500): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

export async function loadConvexGraphCandidates(input: {
  organizationId: string;
  sessionId: string;
  agentKey: string;
  now?: string;
}): Promise<GraphContextCandidate[]> {
  const now = input.now ?? new Date().toISOString();
  const candidates: GraphContextCandidate[] = [];

  // Dominio: Company Blueprint del workspace/sesión.
  try {
    const response = await getWorkspaceBlueprint({
      organizationId: input.organizationId,
      sessionId: input.sessionId,
    });
    for (const section of response.blueprint?.sections ?? []) {
      if (!section.values?.length || section.status === 'unknown') continue;
      candidates.push({
        id: `graph:blueprint:${section.key}`,
        text: truncate(`Company Blueprint · ${section.key} [${section.status}]: ${section.values.join(' · ')}`),
        kind: 'domain',
        timestamp: section.updatedAt,
      });
    }
  } catch {
    // Sin Blueprint accesible: se degrada la recuperación, no el turno.
  }

  // Dominio/datos: colecciones legibles por agentes en esta organización.
  try {
    for (const collection of await listCollections(input.organizationId)) {
      if (collection.agentAccess === 'none') continue;
      candidates.push({
        id: `graph:data:${collection.key}`,
        text: truncate(
          `Avril Data · colección ${collection.name} (${collection.key}); ${collection.recordCount} registros; acceso ${collection.agentAccess}`,
        ),
        kind: 'data',
        timestamp: collection.lastRecordAt ?? undefined,
      });
    }
  } catch {
    // Sin Avril Data accesible: se omite esta fuente.
  }

  // Topología: agentes reales de la sesión.
  try {
    for (const agent of await listOrchestrationAgents({ sessionId: input.sessionId })) {
      const meta = (agent.meta ?? {}) as Record<string, unknown>;
      const harness = typeof meta.harnessType === 'string' ? meta.harnessType : typeof meta.harness === 'string' ? meta.harness : null;
      candidates.push({
        id: `graph:topology:${agent.agentKey}`,
        text: `Agente ${agent.name ?? agent.agentKey} (${agent.agentKey}); rol ${agent.role ?? 'sin rol'}${harness ? `; arnés ${harness}` : ''}`,
        kind: 'topology',
      });
    }
  } catch {
    // Sin snapshot de agentes: se omite.
  }

  // Conocimiento e interacción: eventos persistidos de esta sesión.
  try {
    const rows = await listOrchestrationEvents({ sessionId: input.sessionId, limit: 500 });
    for (const row of rows) {
      if (row.type === 'harness.provenance' && row.payload && typeof row.payload === 'object') {
        const unit = row.payload as {
          id?: string;
          kind?: string;
          label?: string;
          temporality?: { validFrom?: string; validTo?: string; recordedAt?: string };
          scope?: { organizationId?: string };
        };
        if (!unit.id || !unit.label) continue;
        if (unit.scope?.organizationId && unit.scope.organizationId !== input.organizationId) continue;
        if (unit.temporality?.validFrom && unit.temporality.validFrom > now) continue;
        if (unit.temporality?.validTo && unit.temporality.validTo <= now) continue;
        candidates.push({
          id: `graph:knowledge:${unit.id}`,
          text: truncate(`Conocimiento (${unit.kind ?? 'unidad'}) · ${unit.label}`),
          kind: 'knowledge',
          timestamp: unit.temporality?.recordedAt,
        });
      } else if (row.type === 'harness.audit' && row.payload && typeof row.payload === 'object') {
        const audit = row.payload as { action?: string; target?: string; turnId?: string };
        if (audit.action?.startsWith('tool.') && audit.target) {
          candidates.push({
            id: `graph:interaction:${audit.turnId ?? ''}:${audit.action}:${audit.target}`,
            text: `Interacción · ${audit.action} ${audit.target}`,
            kind: 'interaction',
          });
        }
      }
    }
  } catch {
    // Sin eventos: se omite.
  }

  return candidates;
}
