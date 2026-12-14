/**
 * Composición del ToolPort con las tools reales del Agent Harness actual.
 *
 * Lecturas: `executeAgentTool` (valida permisos/scope reales).
 * Escrituras: el adaptador las rechaza; su flujo real (propuesta + aprobación +
 * executeConfirmedAgentTool) se integrará en el slice de paridad.
 */
import { createAgentToolPort } from '../../../packages/harness-runtime/src/adapters/agentTools.ts';
import { executeAgentTool, executeConfirmedAgentTool } from '../../modules/agents/executeAgentTool.ts';
import { getAgentTool } from '../../modules/agents/toolCatalog.ts';

export function getAgentToolPort() {
  return createAgentToolPort({
    getTool: (tool) => getAgentTool(tool),
    executeRead: (call, context) =>
      executeAgentTool(call as never, {
        sessionId: context.sessionId,
        agentKey: context.agentKey,
        organizationId: context.organizationId,
        actorRole: context.actorRole,
        actorAddress: context.actorAddress,
      }),
    executeWrite: (call, context) =>
      executeConfirmedAgentTool(call as never, {
        sessionId: context.sessionId,
        agentKey: context.agentKey,
        organizationId: context.organizationId,
        actorRole: context.actorRole,
        actorAddress: context.actorAddress,
        proposalId: context.proposalId,
      }),
  });
}
