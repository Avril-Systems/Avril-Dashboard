/**
 * Implementaciones falsas de los puertos — solo para pruebas de contrato.
 *
 * No son adaptadores de producción. `fakeHash` NO es criptográfico: sirve para
 * que las pruebas sean deterministas sin arrastrar `node:crypto` al kernel.
 * El hash real (SHA-256) vive en el adaptador de telemetría/auditoría.
 */
import type {
  Actor,
  AuditChain,
  AnchorProvider,
  AnchorReceipt,
  AuditRecord,
  KnowledgeUnit,
  Scope,
  TraceEvent,
  UsageRow,
} from '../../../harness-contracts/src/index.ts';
import type { StorePort } from './store.ts';
import type { ModelPort, ModelRequest, ModelResponse, ProviderCapabilities } from './model.ts';
import type { ExecContext, ToolDescriptor, ToolOutcome, ToolPort, ValidatedToolCall } from './tool.ts';
import type { Span, TelemetryPort } from './telemetry.ts';
import type { ProvenancePort } from './provenance.ts';
import type { AuditPort } from './audit.ts';
import type {
  ContextSelectionProviderV1,
  ContextSelectionRequestV1,
  ContextSelectionResponseV1,
} from '../../../harness-contracts/src/contextSelection.ts';
import { CONTEXT_SELECTION_PROVIDER_VERSION } from '../../../harness-contracts/src/contextSelection.ts';
import type {
  BudgetReservation,
  BudgetSettlement,
  CheckpointWrite,
  DomainEvent,
  MessageRow,
  MessageWindow,
  ProposalClaim,
  ProposalInput,
  ReservationResult,
  SessionState,
  ToolCallRecord,
} from './types.ts';

/** Hash determinista de 64 hex, NO criptográfico. Solo pruebas. */
export function fakeHash(value: unknown): string {
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? null);
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
    h2 = Math.imul(h2 + code, 0x85ebca6b) >>> 0;
  }
  const block = (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
  return block.repeat(4).slice(0, 64);
}

export class InMemoryStore implements StorePort {
  private readonly scope: Scope;

  constructor(scope: Scope) {
    this.scope = scope;
  }

  async getSession(scope: Scope): Promise<SessionState | null> {
    if (scope.organizationId !== this.scope.organizationId) return null;
    return {
      sessionId: scope.sessionId ?? 'fake-session',
      organizationId: scope.organizationId,
      agentKey: scope.agentKey ?? 'fake-agent',
      status: 'active',
      summary: null,
      summaryTokens: 0,
      cursor: null,
    };
  }

  async listMessages(_scope: Scope, _window: MessageWindow): Promise<MessageRow[]> {
    return [];
  }

  async appendMessage(input: {
    scope: Scope;
    role: MessageRow['role'];
    content: string;
    createdAt: string;
    toolCallId?: string | null;
  }): Promise<{ id: string }> {
    return { id: `msg_${fakeHash(input).slice(0, 12)}` };
  }

  async getSummary(): Promise<{ text: string; tokens: number; cursor: string | null } | null> {
    return null;
  }

  async writeCheckpoint(input: { scope: Scope; checkpoint: CheckpointWrite }): Promise<{ checkpointId: string }> {
    return { checkpointId: `ckpt_${fakeHash(input.checkpoint).slice(0, 12)}` };
  }

  async recordToolCall(_input: { scope: Scope; record: ToolCallRecord }): Promise<void> {}

  async recordUsage(_input: { scope: Scope; usage: UsageRow }): Promise<void> {}

  async reserveBudget(input: BudgetReservation): Promise<ReservationResult> {
    return { ok: true, reservationId: `res_${fakeHash(input).slice(0, 12)}`, available: 48_000 };
  }

  async settleBudget(_input: { scope: Scope; settlement: BudgetSettlement }): Promise<void> {}

  async createProposal(input: ProposalInput): Promise<{ proposalId: string }> {
    return { proposalId: `prop_${fakeHash(input).slice(0, 12)}` };
  }

  async claimProposal(input: { scope: Scope; proposalId: string; actor: Actor }): Promise<ProposalClaim> {
    return {
      ok: true,
      proposalId: input.proposalId,
      token: `tok_${fakeHash(input).slice(0, 12)}`,
      proposal: {
        scope: input.scope,
        actor: input.actor,
        tool: 'fake_tool',
        args: {},
        argsHash: fakeHash({}),
        summary: 'fake',
      },
    };
  }

  async appendEvent(_input: DomainEvent): Promise<void> {}
}

export class FakeModel implements ModelPort {
  private readonly queue: ModelResponse[];

  constructor(responses: ModelResponse[] = []) {
    this.queue = [...responses];
  }

  async call(_request: ModelRequest, _signal: AbortSignal): Promise<ModelResponse> {
    const next = this.queue.shift();
    if (!next) throw new Error('FakeModel sin respuestas en cola');
    return next;
  }

  capabilities(): ProviderCapabilities {
    return {
      nativeTools: true,
      parallelTools: true,
      strictToolSchemas: false,
      jsonSchemaResponse: false,
      toolResultRole: 'tool',
      maxContextTokens: 128_000,
      supportsStreaming: false,
      supportsPromptCache: true,
    };
  }
}

export class FakeToolExecutor implements ToolPort {
  readonly executed: ValidatedToolCall[] = [];

  async describe(tool: string): Promise<ToolDescriptor | null> {
    return {
      def: { name: tool, kind: 'read', description: 'fake', args: [] },
      metered: false,
      requiresApproval: false,
    };
  }

  async execute(call: ValidatedToolCall, _context: ExecContext): Promise<ToolOutcome> {
    this.executed.push(call);
    return { ok: true, result: { ok: true }, resultHash: fakeHash(call), resultTokens: 1 };
  }
}

/**
 * Proveedor léxico de selección, determinista y sin dependencias.
 * Sustituye a RootRouter en pruebas de contrato; NO es el motor de producción.
 */
export class FakeSelectionProvider implements ContextSelectionProviderV1 {
  readonly providerVersion = CONTEXT_SELECTION_PROVIDER_VERSION;

  async select(
    request: ContextSelectionRequestV1,
    _signal?: AbortSignal,
  ): Promise<ContextSelectionResponseV1> {
    const queryTerms = new Set(
      request.query
        .toLowerCase()
        .split(/\W+/)
        .filter((term) => term.length > 2),
    );
    const scored = request.candidates
      .map((candidate) => {
        const text = candidate.text.toLowerCase();
        const overlap = [...queryTerms].filter((term) => text.includes(term)).length;
        return { id: candidate.id, score: Number((overlap / Math.max(1, queryTerms.size)).toFixed(4)) };
      })
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
      .slice(0, request.maxItems);
    return {
      providerVersion: CONTEXT_SELECTION_PROVIDER_VERSION,
      selected: scored,
      provider: { name: 'fake-lexical', version: '1.0.0' },
      degraded: scored.length < Math.min(request.maxItems, request.candidates.length),
    };
  }
}

/** Degradación explícita: sin proveedor, el turno sigue sin recall. */
export class NullSelectionProvider implements ContextSelectionProviderV1 {
  readonly providerVersion = CONTEXT_SELECTION_PROVIDER_VERSION;

  async select(): Promise<ContextSelectionResponseV1> {
    return {
      providerVersion: CONTEXT_SELECTION_PROVIDER_VERSION,
      selected: [],
      provider: { name: 'null', version: '1.0.0' },
      degraded: true,
    };
  }
}

export class InMemoryTelemetry implements TelemetryPort {
  readonly spans: Array<{ name: string; attributes: Record<string, unknown> }> = [];
  readonly metrics: Array<{ name: string; value: number }> = [];
  readonly events: TraceEvent[] = [];

  span(name: string, attributes: Record<string, unknown> = {}): Span {
    const entry = { name, attributes: { ...attributes } };
    this.spans.push(entry);
    return {
      setAttribute: (key, value) => {
        entry.attributes[key] = value;
      },
      end: () => {},
    };
  }

  record(name: string, value: number): void {
    this.metrics.push({ name, value });
  }

  async traceEvent(event: TraceEvent): Promise<void> {
    this.events.push(event);
  }
}

export class InMemoryProvenance implements ProvenancePort {
  readonly units = new Map<string, KnowledgeUnit>();

  async record(unit: KnowledgeUnit): Promise<void> {
    this.units.set(unit.id, unit);
  }

  async link(fromId: string, toId: string, relation: KnowledgeUnit['derivations'][number]['relation']): Promise<void> {
    const target = this.units.get(toId);
    if (!target) throw new Error(`provenance: unidad inexistente ${toId}`);
    this.units.set(toId, {
      ...target,
      derivations: [...target.derivations, { from: fromId, relation }],
    });
  }

  async get(id: string): Promise<KnowledgeUnit | null> {
    return this.units.get(id) ?? null;
  }

  async neighborhood(id: string, depth: number): Promise<KnowledgeUnit[]> {
    const seen = new Set<string>();
    const visit = (currentId: string, remaining: number): void => {
      if (remaining < 0 || seen.has(currentId)) return;
      const unit = this.units.get(currentId);
      if (!unit) return;
      seen.add(currentId);
      for (const derivation of unit.derivations) visit(derivation.from, remaining - 1);
    };
    visit(id, depth);
    return [...seen].map((unitId) => this.units.get(unitId)).filter(Boolean) as KnowledgeUnit[];
  }
}

export class InMemoryAudit implements AuditPort {
  private readonly records: AuditRecord[];

  constructor(records: AuditRecord[] = []) {
    this.records = records;
  }

  async append(record: Omit<AuditRecord, 'hash' | 'prevHash'>): Promise<AuditRecord> {
    const prevHash = this.records.at(-1)?.hash ?? '0'.repeat(64);
    const hash = fakeHash({ ...record, prevHash });
    const complete: AuditRecord = { ...record, prevHash, hash };
    this.records.push(complete);
    return complete;
  }

  async chain(turnId: string): Promise<AuditChain | null> {
    const records = this.records.filter((record) => record.turnId === turnId);
    if (records.length === 0) return null;
    return {
      version: '1.0.0',
      turnId,
      rootHash: records.at(-1)?.hash ?? '0'.repeat(64),
      recordCount: records.length,
      records,
    };
  }

  async anchor(turnId: string, provider: AnchorProvider = 'none'): Promise<AnchorReceipt> {
    const chain = await this.chain(turnId);
    return {
      provider,
      anchored: false,
      rootHash: chain?.rootHash ?? '0'.repeat(64),
      at: null,
      note: 'fake: sin red ni anclaje real',
    };
  }
}
