/**
 * ToolPort — ejecución de capacidades.
 *
 * El kernel valida y autoriza antes de llamar; el adaptador solo ejecuta.
 * `read` puede ir en paralelo; `write` nunca.
 */
import type { Actor, Scope } from '../../../harness-contracts/src/index.ts';
import type { AgentToolDef } from '../../../harness-contracts/src/tool.ts';

export type ToolDescriptor = {
  def: AgentToolDef;
  /** Si la tool tiene costo externo, el adaptador lo declara. */
  metered: boolean;
  requiresApproval: boolean;
};

export type ValidatedToolCall = {
  callId: string;
  tool: string;
  args: Record<string, unknown>;
  argsHash: string;
  /** Propuesta confirmada que autoriza una escritura. */
  proposalId?: string | null;
};

export type ExecContext = {
  scope: Scope;
  actor: Actor;
  turnId: string;
  signal: AbortSignal;
  /** Arnés real del agente (para tools que dependen de su identidad). */
  harnessType?: string | null;
  /** Chat de la conversación (artefactos y tools ligadas al chat). */
  chatId?: string | null;
};

export type ToolOutcome =
  | { ok: true; result: unknown; resultHash: string; resultTokens: number; artifactRef?: string | null }
  | { ok: false; errorCode: string; message: string; retryable: boolean };

export interface ToolPort {
  describe(tool: string, scope: Scope): Promise<ToolDescriptor | null>;
  execute(call: ValidatedToolCall, context: ExecContext): Promise<ToolOutcome>;
}
