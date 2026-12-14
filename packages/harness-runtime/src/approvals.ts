/**
 * Confirmación de propuestas — reutiliza el claim atómico del store y ejecuta
 * la tool confirmada con el `proposalId` que exige el flujo real de escritura.
 *
 * No reemplaza al endpoint de confirmación de la app: es la misma operación
 * (claim → ejecutar → resultado) expuesta para las modalidades CLI/API del
 * kernel. La ejecución real viaja por `executeConfirmedAgentTool` en el
 * adaptador de tools.
 */
import type { Actor, Scope } from '../../harness-contracts/src/index.ts';
import type { StorePort, ToolPort } from '../../harness-core/src/ports/index.ts';

export type ConfirmProposalDeps = {
  store: StorePort;
  tools: ToolPort;
};

export type ConfirmProposalResult =
  | { ok: true; proposalId: string; result: unknown }
  | { ok: false; proposalId: string; reason: string; message: string };

export async function confirmProposal(input: {
  proposalId: string;
  scope: Scope;
  actor: Actor;
  deps: ConfirmProposalDeps;
}): Promise<ConfirmProposalResult> {
  const claim = await input.deps.store.claimProposal({
    scope: input.scope,
    proposalId: input.proposalId,
    actor: input.actor,
  });
  if (!claim.ok) {
    return {
      ok: false,
      proposalId: input.proposalId,
      reason: claim.reason,
      message: `La propuesta no se puede confirmar (${claim.reason}). No se ejecutó nada.`,
    };
  }
  const proposal = claim.proposal;
  try {
    const outcome = await input.deps.tools.execute(
      {
        callId: `proposal:${input.proposalId}`,
        tool: proposal.tool,
        args: proposal.args,
        argsHash: proposal.argsHash,
        proposalId: input.proposalId,
      },
      { scope: input.scope, actor: input.actor, turnId: input.proposalId, signal: new AbortController().signal },
    );
    if (!outcome.ok) {
      return { ok: false, proposalId: input.proposalId, reason: outcome.errorCode, message: outcome.message };
    }
    return { ok: true, proposalId: input.proposalId, result: outcome.result };
  } catch (error) {
    return {
      ok: false,
      proposalId: input.proposalId,
      reason: 'EXECUTION_FAILED',
      message: error instanceof Error ? error.message : String(error),
    };
  }
}
