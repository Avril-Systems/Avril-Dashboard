/**
 * Adaptador ToolPort sobre las tools reales del Dashboard.
 *
 * Reutiliza `executeAgentTool` (lecturas) y el catálogo (`getAgentTool`) en vez
 * de reimplementar tools. Las escrituras se rechazan aquí: su flujo real es
 * propuesta + aprobación + `executeConfirmedAgentTool`, que se integrará con el
 * kernel cuando la paridad de aprobaciones esté aprobada en entorno aislado.
 */
import type { AgentToolDef } from '../../../harness-contracts/src/tool.ts';
import type {
  ExecContext,
  ToolDescriptor,
  ToolOutcome,
  ToolPort,
  ValidatedToolCall,
} from '../../../harness-core/src/ports/index.ts';
import { sha256 } from '../hash.ts';

export type AgentToolOutcome =
  | { tool: string; ok: true; data: unknown }
  | { tool: string; ok: false; error: string };

export type AgentToolCall = { tool: string; args: Record<string, unknown> };

export type AgentToolExecContext = {
  sessionId: string;
  agentKey?: string;
  organizationId?: string | null;
  actorRole?: string;
  actorAddress?: string;
  chatId?: string;
  harnessType?: string | null;
  proposalId?: string;
};

export type AgentToolDeps = {
  getTool(tool: string): AgentToolDef | null | undefined;
  executeRead(call: AgentToolCall, context: AgentToolExecContext): Promise<AgentToolOutcome>;
  executeWrite?(call: AgentToolCall, context: AgentToolExecContext): Promise<AgentToolOutcome>;
};

function toContext(context: ExecContext): AgentToolExecContext {
  return {
    sessionId: context.scope.sessionId ?? '',
    agentKey: context.scope.agentKey ?? undefined,
    organizationId: context.scope.organizationId,
    actorRole: context.actor.role ?? undefined,
    actorAddress: context.actor.id,
    ...(context.harnessType ? { harnessType: context.harnessType } : {}),
    ...(context.chatId ? { chatId: context.chatId } : {}),
  };
}

function mapOutcome(tool: string, outcome: AgentToolOutcome): ToolOutcome {
  if (outcome.ok) {
    const serialized = JSON.stringify(outcome.data ?? null);
    return {
      ok: true,
      result: outcome.data ?? null,
      resultHash: sha256(serialized),
      resultTokens: Math.ceil(serialized.length / 4),
      artifactRef: null,
    };
  }
  return { ok: false, errorCode: 'AGENT_TOOL_FAILED', message: outcome.error, retryable: false };
}

export function createAgentToolPort(deps: AgentToolDeps): ToolPort {
  return {
    async describe(tool: string): Promise<ToolDescriptor | null> {
      const def = deps.getTool(tool);
      if (!def) return null;
      return { def, metered: false, requiresApproval: def.kind === 'write' };
    },

    async execute(call: ValidatedToolCall, context: ExecContext): Promise<ToolOutcome> {
      const def = deps.getTool(call.tool);
      if (!def) {
        return { ok: false, errorCode: 'UNKNOWN_TOOL', message: `Herramienta desconocida: ${call.tool}`, retryable: false };
      }
      if (!context.scope.sessionId) {
        return { ok: false, errorCode: 'SCOPE_REQUIRED', message: 'Falta sessionId en el scope', retryable: false };
      }
      if (def.kind === 'write') {
        if ((!call.proposalId && !def.direct) || !deps.executeWrite) {
          return {
            ok: false,
            errorCode: 'APPROVAL_REQUIRED',
            message: 'Escritura sujeta a propuesta y aprobación del operador.',
            retryable: false,
          };
        }
        try {
          const outcome = await deps.executeWrite(
            { tool: call.tool, args: call.args },
            { ...toContext(context), proposalId: call.proposalId ?? undefined },
          );
          return mapOutcome(call.tool, outcome);
        } catch (error) {
          return {
            ok: false,
            errorCode: 'AGENT_TOOL_THREW',
            message: error instanceof Error ? error.message : String(error),
            retryable: true,
          };
        }
      }
      try {
        const outcome = await deps.executeRead(
          { tool: call.tool, args: call.args },
          toContext(context),
        );
        return mapOutcome(call.tool, outcome);
      } catch (error) {
        return {
          ok: false,
          errorCode: 'AGENT_TOOL_THREW',
          message: error instanceof Error ? error.message : String(error),
          retryable: true,
        };
      }
    },
  };
}
