/**
 * Tools mínimas del CLI (sin efectos externos).
 */
import type { ToolPort, ToolDescriptor, ToolOutcome, ValidatedToolCall } from '../../../harness-core/src/ports/index.ts';
import type { AgentToolDef } from '../../../harness-contracts/src/tool.ts';

const DEFS: Record<string, AgentToolDef> = {
  echo: {
    name: 'echo',
    kind: 'read',
    description: 'Devuelve el texto recibido.',
    args: [{ name: 'text', type: 'string', required: true, description: 'texto a devolver' }],
  },
  now: {
    name: 'now',
    kind: 'read',
    description: 'Devuelve la hora actual ISO.',
    args: [],
  },
  write_note: {
    name: 'write_note',
    kind: 'write',
    description: 'Propone guardar una nota (requiere aprobación).',
    args: [{ name: 'text', type: 'string', required: true, description: 'contenido de la nota' }],
  },
  read_artifact: {
    name: 'read_artifact',
    kind: 'read',
    description: 'Lee un artefacto externalizado por su ref.',
    args: [{ name: 'ref', type: 'string', required: true, description: 'artifactRef' }],
  },
};

export function createBuiltinTools(artifacts?: { get(id: string): Promise<string | null> }): ToolPort & { names: string[] } {
  return {
    names: Object.keys(DEFS),
    async describe(tool: string): Promise<ToolDescriptor | null> {
      const def = DEFS[tool];
      if (!def) return null;
      return { def, metered: false, requiresApproval: def.kind === 'write' };
    },
    async execute(call: ValidatedToolCall): Promise<ToolOutcome> {
      if (call.tool === 'echo') {
        return { ok: true, result: { text: String(call.args.text ?? '') }, resultHash: 'e'.repeat(64), resultTokens: 2 };
      }
      if (call.tool === 'now') {
        return { ok: true, result: { now: new Date().toISOString() }, resultHash: 'n'.repeat(64), resultTokens: 2 };
      }
      if (call.tool === 'read_artifact') {
        const ref = String(call.args.ref ?? '');
        const content = artifacts ? await artifacts.get(ref) : null;
        if (content === null) {
          return { ok: false, errorCode: 'ARTIFACT_NOT_FOUND', message: `Artefacto inexistente: ${ref}`, retryable: false };
        }
        return { ok: true, result: { ref, content }, resultHash: 'a'.repeat(64), resultTokens: Math.ceil(content.length / 4) };
      }
      return { ok: false, errorCode: 'APPROVAL_REQUIRED', message: 'Requiere aprobación', retryable: false };
    },
  };
}
