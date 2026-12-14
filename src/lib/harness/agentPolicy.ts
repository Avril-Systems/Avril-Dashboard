/**
 * Política de agente/herramientas para un turno real (Dashboard y CLI).
 *
 * Reutiliza la identidad de agente y el catálogo existentes; no añade un
 * sistema de permisos paralelo. El agente debe existir en la sesión y las
 * tools solicitadas deben estar dentro de las permitidas por su rol/arnés.
 */
import { resolveAgentIdentity, type ResolvedAgentIdentity } from '../../modules/agents/agentPersonas.ts';
import { toolsForAgent } from '../../modules/agents/toolCatalog.ts';
import { selectAgentTools } from '../../modules/agents/toolSelection.ts';

export type SessionAgentRow = {
  agentKey: string;
  name?: string | null;
  role?: string | null;
  meta?: unknown;
};

export type TurnAgentPolicy =
  | {
      ok: true;
      agentKey: string;
      identity: ResolvedAgentIdentity;
      selectedTools: string[];
      allowedTools: string[];
    }
  | {
      ok: false;
      code: 'AGENT_REQUIRED' | 'AGENT_NOT_FOUND' | 'AGENT_NOT_AUTHORIZED' | 'TOOL_NOT_ALLOWED';
      message: string;
      missing?: string[];
    };

export function resolveTurnAgentPolicy(input: {
  sessionOrchestratorKey?: string | null;
  agents: SessionAgentRow[];
  requestedAgentKey?: string | null;
  requestedTools?: string[];
}): TurnAgentPolicy {
  const agentKey = (input.requestedAgentKey ?? input.sessionOrchestratorKey ?? '').trim();
  if (!agentKey) {
    return { ok: false, code: 'AGENT_REQUIRED', message: 'La sesión no declara orquestador; indica agentKey.' };
  }
  const row = input.agents.find((agent) => agent.agentKey === agentKey);
  if (!row) {
    return {
      ok: false,
      code: 'AGENT_NOT_FOUND',
      message: `El agente ${agentKey} no pertenece a esta sesión.`,
    };
  }
  const identity = resolveAgentIdentity(
    { agentKey: row.agentKey, name: row.name, role: row.role, meta: row.meta },
    { orchestratorAgentKey: input.sessionOrchestratorKey ?? null },
  );
  if (!identity.persona.authorized) {
    return { ok: false, code: 'AGENT_NOT_AUTHORIZED', message: 'El agente no está autorizado en esta sesión.' };
  }
  const isOrchestrator = identity.persona.kind === 'orchestrator';
  const allowed = toolsForAgent(identity.persona.harnessType, {
    authorized: true,
    orchestrator: isOrchestrator,
  }).map((tool) => tool.name);
  const allowedSet = new Set<string>(allowed);

  const requested = (input.requestedTools ?? []).filter((tool) => typeof tool === 'string' && tool.trim());
  let selected: string[];
  if (requested.length > 0) {
    const denied = requested.filter((tool) => !allowedSet.has(tool));
    if (denied.length > 0) {
      return {
        ok: false,
        code: 'TOOL_NOT_ALLOWED',
        message: `Herramientas no permitidas para ${agentKey}: ${denied.join(', ')}.`,
        missing: denied,
      };
    }
    selected = [...new Set(requested)];
  } else {
    selected = selectAgentTools({
      allTools: toolsForAgent(identity.persona.harnessType, {
        authorized: true,
        orchestrator: isOrchestrator,
      }),
      harnessType: identity.persona.harnessType,
      orchestrator: isOrchestrator,
      maxTools: 20,
      capabilityTools: true,
    }).map((tool) => tool.name);
  }

  return { ok: true, agentKey, identity, selectedTools: selected, allowedTools: allowed };
}
