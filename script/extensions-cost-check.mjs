/**
 * G4 — costo, cotización, reserva y liquidación en Extensions.
 *
 * Usa el deployment dev de `.env.local` y el servidor stdio de prueba
 * (`fixture-echo`) para validar sin red ni efectos externos:
 *   1. la cotización queda vinculada a la operación;
 *   2. el encolado reserva el monto cotizado en el ledger diario;
 *   3. la liquidación registra el costo real y libera el excedente;
 *   4. un fallo definitivo libera la reserva;
 *   5. el tope diario rechaza antes de encolar.
 *
 * Requiere `EXTENSION_ENABLE_TEST_SERVERS=1` en el deployment dev y en el
 * proceso del worker. El script no lo activa por sí mismo.
 *
 * Uso: node script/extensions-cost-check.mjs
 */
import './ts-resolver.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { ConvexHttpClient } from 'convex/browser';
import { anyApi } from 'convex/server';

process.loadEnvFile('.env.local');

const { canonicalJson } = await import('../convex/lib/extensionApproval.ts');
const { utcDay } = await import('../convex/lib/extensionCosts.ts');

const URL_ = process.env.CONVEX_URL || process.env.NEXT_PUBLIC_CONVEX_URL || '';
const SECRET = process.env.CONVEX_SERVER_SECRET || '';
const TENANT = process.env.SWARMY_TENANT_ID || '';
const WORKSPACE = process.env.SWARMY_WORKSPACE_ID || '';
const SESSION = process.argv[2] || 'm97277rgqhezjj37a16w7rr6gd8k1m0c';
const ADMIN = '0xeeae6ccf3da51ff3531414fd1960a843ad3c5296';
const AGENT = 'swarm-strategy';
const HARNESS = 'support';

if (!URL_ || !SECRET || !TENANT || !WORKSPACE) {
  console.error('Falta configuración: CONVEX_URL / CONVEX_SERVER_SECRET / SWARMY_TENANT_ID / SWARMY_WORKSPACE_ID');
  process.exit(2);
}

const client = new ConvexHttpClient(URL_);
const results = [];
function ok(name, detail = '') {
  results.push({ name, ok: true });
  console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`);
}
function fail(name, error) {
  results.push({ name, ok: false, detail: String(error?.message ?? error) });
  console.log(`FAIL  ${name} — ${String(error?.message ?? error)}`);
}
async function expectRejected(name, promise, pattern) {
  try {
    await promise;
    fail(name, new Error('se esperaba rechazo y la operación pasó'));
  } catch (error) {
    const text = String(error?.message ?? error);
    if (pattern && !text.includes(pattern)) return fail(name, new Error(`rechazo inesperado: ${text.slice(0, 200)}`));
    ok(name, text.replace(/\s+/g, ' ').slice(0, 120));
  }
}
function runWorkerOnce() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['script/harness-worker.mjs', '--once', `--harness=${HARNESS}`], {
      cwd: process.cwd(),
      env: { ...process.env, EXTENSION_ENABLE_TEST_SERVERS: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk.toString()));
    child.stderr.on('data', (chunk) => (output += chunk.toString()));
    child.on('error', reject);
    child.on('exit', (code) => (code === 0 ? resolve(output) : reject(new Error(output.slice(-800)))));
  });
}
async function activity(activityId) {
  return client.query(anyApi.serverOrchestration.getHarnessActivity, {
    serverSecret: SECRET,
    tenantId: TENANT,
    activityId,
  });
}
async function waitActivity(activityId, statuses) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const row = await activity(activityId);
    if (row && statuses.includes(row.status)) return row;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`La actividad ${activityId} no llegó a ${statuses.join('/')}`);
}

const session = await client.query(anyApi.serverOrchestration.getSessionServer, {
  sessionId: SESSION,
  serverSecret: SECRET,
});
const organizationId = String(session.organizationId);
const chat = await client.mutation(anyApi.serverAgentChats.getOrCreateAgentChatServer, {
  serverSecret: SECRET,
  sessionId: SESSION,
  agentKey: AGENT,
});
const chatId = String(chat.chatId);

const mission = await client.mutation(anyApi.agentMissions.createAgentMissionServer, {
  serverSecret: SECRET,
  organizationId,
  sessionId: SESSION,
  parentAgentKey: AGENT,
  title: `E2E G4 cost ${Date.now().toString(36)}`,
  objective: 'Validar costos de Extensions',
  successCriteria: ['reserva y liquidación correctas'],
  authorizations: [],
  restrictions: [],
  authorizedBudgetTokens: 10_000,
  actorAddress: ADMIN,
});
const missionId = String(mission._id);

const suffix = Date.now().toString(36);
const extensionKey = `fixture-cost-${suffix}`;
const day = utcDay(Date.now());
const provider = extensionKey;
const service = extensionKey;

console.log(`\nSesión ${SESSION} · organización ${organizationId} · extensión ${extensionKey}\n`);

// 1. Registro de capacidad stdio con tools costosas y tope diario.
try {
  const extension = await client.mutation(anyApi.extensions.upsertExtensionServer, {
    serverSecret: SECRET,
    actorAddress: ADMIN,
    organizationId,
    key: extensionKey,
    name: `Fixture cost ${suffix}`,
    type: 'mcp',
    transport: 'stdio',
    stdioServerId: 'fixture-echo',
    authMode: 'none',
    config: { maxDailyUsd: 0.05 },
    tools: [
      { name: 'quote_cost', permission: 'read', requiresHumanApproval: false },
      {
        name: 'write_cost',
        permission: 'write',
        requiresHumanApproval: true,
        cost: 'metered',
        quoteToolId: 'quote_cost',
        quoteArgKeys: ['units'],
      },
      {
        name: 'write_fail',
        permission: 'write',
        requiresHumanApproval: true,
        cost: 'metered',
        quoteToolId: 'quote_cost',
        quoteArgKeys: ['units'],
      },
      {
        name: 'write_slow',
        permission: 'write',
        requiresHumanApproval: true,
        cost: 'metered',
        quoteToolId: 'quote_cost',
        quoteArgKeys: ['units'],
      },
    ],
    enabled: true,
    actor: 'e2e-g4',
  });
  ok('registro de capacidad metered', `extensionId=${extension.extensionId}`);
} catch (error) {
  console.error(
    '\nNo se pudo registrar la capacidad stdio. Activa el servidor de prueba en dev:\n' +
      '  npx convex env set EXTENSION_ENABLE_TEST_SERVERS 1\n' +
      `Error: ${String(error?.message ?? error)}`,
  );
  process.exit(2);
}

const extension = await client.query(anyApi.extensions.listExtensionsServer, {
  serverSecret: SECRET,
  actorAddress: ADMIN,
  organizationId,
});
const extensionId = String(extension.find((row) => row.key === extensionKey)?.extensionId);

await client.mutation(anyApi.extensions.assignExtensionToAgentServer, {
  serverSecret: SECRET,
  actorAddress: ADMIN,
  organizationId,
  sessionId: SESSION,
  agentKey: AGENT,
  extensionId,
  enabled: true,
  allowedTools: ['quote_cost', 'write_cost', 'write_fail', 'write_slow'],
  actor: 'e2e-g4',
});
ok('asignación al agente');

async function enqueueQuote(targetToolId, args) {
  const queued = await client.mutation(anyApi.extensions.enqueueExtensionInvocationServer, {
    serverSecret: SECRET,
    actorAddress: ADMIN,
    tenantId: TENANT,
    workspaceId: WORKSPACE,
    organizationId,
    sessionId: SESSION,
    agentKey: AGENT,
    extensionId,
    toolId: 'quote_cost',
    args: { units: args.units },
    quoteForToolId: targetToolId,
    quoteForArgsCanonical: canonicalJson(args),
    harnessType: HARNESS,
  });
  await runWorkerOnce();
  const row = await waitActivity(queued.activityId, ['completed']);
  const quoteActivityId = row.activityId;
  return { quoteActivityId, row };
}

async function proposeAndClaim(toolId, args, quoteActivityId) {
  const created = await client.mutation(anyApi.serverAgentChats.createAgentToolProposalServer, {
    serverSecret: SECRET,
    chatId,
    agentKey: AGENT,
    tool: 'propose_extension_action',
    args: { extensionKey, toolId, args, ...(quoteActivityId ? { quoteActivityId } : {}) },
    summary: `E2E G4 ${toolId}`,
  });
  const claim = await client.mutation(anyApi.serverAgentChats.claimAgentToolProposalServer, {
    serverSecret: SECRET,
    proposalId: created.proposalId,
    sessionId: SESSION,
    agentKey: AGENT,
  });
  assert.equal(claim.ok, true, 'la propuesta debe reclamarse');
  return created.proposalId;
}

// 2. Sin cotización, la tool metered no se encola.
const noQuoteProposal = await proposeAndClaim('write_cost', { units: 2 });
await expectRejected(
  'metered sin cotización rechazada',
  client.mutation(anyApi.extensions.enqueueExtensionInvocationServer, {
    serverSecret: SECRET,
    actorAddress: ADMIN,
    tenantId: TENANT,
    workspaceId: WORKSPACE,
    organizationId,
    sessionId: SESSION,
    agentKey: AGENT,
    extensionId,
    toolId: 'write_cost',
    args: { units: 2 },
    approvalProposalId: noQuoteProposal,
  }),
  'quote_required',
);
try {
  await client.mutation(anyApi.serverAgentChats.finishAgentToolProposalServer, {
    serverSecret: SECRET,
    proposalId: noQuoteProposal,
    status: 'failed',
  });
} catch {}

// 3. Cotización válida + reserva atómica.
const quote = await enqueueQuote('write_cost', { units: 2 });
const quoteText = JSON.stringify(quote.row.result ?? {});
assert.match(quoteText, /cost_quote/);
ok('cotización completada', quote.quoteActivityId);

const writeProposal = await proposeAndClaim('write_cost', { units: 2 }, quote.quoteActivityId);
const writeQueued = await client.mutation(anyApi.extensions.enqueueExtensionInvocationServer, {
  serverSecret: SECRET,
  actorAddress: ADMIN,
  tenantId: TENANT,
  workspaceId: WORKSPACE,
  organizationId,
  sessionId: SESSION,
  agentKey: AGENT,
  extensionId,
  toolId: 'write_cost',
  args: { units: 2 },
  approvalProposalId: writeProposal,
  quoteActivityId: quote.quoteActivityId,
  missionId,
  harnessType: HARNESS,
});
let usage = await client.query(anyApi.extensions.getExtensionUsageServer, {
  serverSecret: SECRET,
  organizationId,
  provider,
  service,
  day,
});
assert.equal(Number(usage?.reservedCostUsd ?? 0), 0.02);
const reservedRow = await activity(writeQueued.activityId);
assert.equal(Number(reservedRow.budgetReservedUsd), 0.02);
assert.equal(reservedRow.budgetSettlementState, 'reserved');
ok('reserva atómica registrada', `reserved=0.02 activity=${writeQueued.activityId}`);

// 4. Liquidación con costo real del proveedor y liberación del excedente.
await runWorkerOnce();
const settledRow = await waitActivity(writeQueued.activityId, ['completed']);
assert.equal(Number(settledRow.budgetSettledUsd), 0.01);
assert.equal(settledRow.budgetCostSource, 'provider');
assert.equal(settledRow.budgetSettlementState, 'settled');
usage = await client.query(anyApi.extensions.getExtensionUsageServer, {
  serverSecret: SECRET,
  organizationId,
  provider,
  service,
  day,
});
assert.equal(Number(usage.reservedCostUsd), 0);
assert.equal(Number(usage.settledCostUsd), 0.01);
ok('liquidación real y excedente liberado', 'settled=0.01');

const missionUsage = await client.query(anyApi.agentMissions.listAgentMissionUsageServer, {
  serverSecret: SECRET,
  missionId,
  limit: 5,
});
const costRow = missionUsage.find((row) => row.kind === 'extension_cost');
assert.ok(costRow, 'debe existir una fila de uso de misión para el costo');
assert.equal(Number(costRow.costUsd), 0.01);
assert.equal(Number(costRow.estimatedCostUsd), 0.02);
assert.equal(Number(costRow.actualCostUsd), 0.01);
assert.equal(costRow.commercialPriceUsd, null);
assert.equal(costRow.costSource, 'provider');
ok('uso imputado al ledger de la misión', 'kind=extension_cost');

// 5. Fallo definitivo: libera la reserva sin liquidar.
const failQuote = await enqueueQuote('write_fail', { units: 1 });
const failProposal = await proposeAndClaim('write_fail', { units: 1 }, failQuote.quoteActivityId);
const failQueued = await client.mutation(anyApi.extensions.enqueueExtensionInvocationServer, {
  serverSecret: SECRET,
  actorAddress: ADMIN,
  tenantId: TENANT,
  workspaceId: WORKSPACE,
  organizationId,
  sessionId: SESSION,
  agentKey: AGENT,
  extensionId,
  toolId: 'write_fail',
  args: { units: 1 },
  approvalProposalId: failProposal,
  quoteActivityId: failQuote.quoteActivityId,
  harnessType: HARNESS,
});
await runWorkerOnce();
const failedRow = await waitActivity(failQueued.activityId, ['failed']);
assert.equal(failedRow.budgetSettlementState, 'released');
usage = await client.query(anyApi.extensions.getExtensionUsageServer, {
  serverSecret: SECRET,
  organizationId,
  provider,
  service,
  day,
});
assert.equal(Number(usage.reservedCostUsd), 0);
assert.equal(Number(usage.settledCostUsd), 0.01);
ok('fallo definitivo libera la reserva', 'settled=0.01 reserved=0');

// 6. Resultado incierto: timeout tras enviar; conserva reserva y no reintenta.
const slowQuote = await enqueueQuote('write_slow', { units: 1 });
const slowProposal = await proposeAndClaim('write_slow', { units: 1 }, slowQuote.quoteActivityId);
const slowQueued = await client.mutation(anyApi.extensions.enqueueExtensionInvocationServer, {
  serverSecret: SECRET,
  actorAddress: ADMIN,
  tenantId: TENANT,
  workspaceId: WORKSPACE,
  organizationId,
  sessionId: SESSION,
  agentKey: AGENT,
  extensionId,
  toolId: 'write_slow',
  args: { units: 1 },
  approvalProposalId: slowProposal,
  quoteActivityId: slowQuote.quoteActivityId,
  harnessType: HARNESS,
});
await runWorkerOnce();
const blockedRow = await waitActivity(slowQueued.activityId, ['blocked']);
assert.equal(blockedRow.budgetSettlementState, 'uncertain');
assert.equal(Number(blockedRow.budgetReservedUsd), 0.02);
usage = await client.query(anyApi.extensions.getExtensionUsageServer, {
  serverSecret: SECRET,
  organizationId,
  provider,
  service,
  day,
});
assert.equal(Number(usage.reservedCostUsd), 0.02);
await runWorkerOnce();
const stillBlocked = await activity(slowQueued.activityId);
assert.equal(stillBlocked.status, 'blocked', 'un resultado incierto no se reintenta');
ok('resultado incierto conserva reserva y no reintenta', 'blocked/uncertain');

// 7. Tope diario: 0.01 liquidado + 0.02 incierto + 0.02 = 0.05 (al límite).
const capQuote = await enqueueQuote('write_cost', { units: 2 });
const capProposal = await proposeAndClaim('write_cost', { units: 2 }, capQuote.quoteActivityId);
const capQueued = await client.mutation(anyApi.extensions.enqueueExtensionInvocationServer, {
  serverSecret: SECRET,
  actorAddress: ADMIN,
  tenantId: TENANT,
  workspaceId: WORKSPACE,
  organizationId,
  sessionId: SESSION,
  agentKey: AGENT,
  extensionId,
  toolId: 'write_cost',
  args: { units: 2 },
  approvalProposalId: capProposal,
  quoteActivityId: capQuote.quoteActivityId,
  harnessType: HARNESS,
});
ok('reserva dentro del tope', `activity=${capQueued.activityId}`);

const overQuote = await enqueueQuote('write_cost', { units: 2 });
const overProposal = await proposeAndClaim('write_cost', { units: 2 }, overQuote.quoteActivityId);
await expectRejected(
  'tope diario rechaza antes de encolar',
  client.mutation(anyApi.extensions.enqueueExtensionInvocationServer, {
    serverSecret: SECRET,
    actorAddress: ADMIN,
    tenantId: TENANT,
    workspaceId: WORKSPACE,
    organizationId,
    sessionId: SESSION,
    agentKey: AGENT,
    extensionId,
    toolId: 'write_cost',
    args: { units: 2 },
    approvalProposalId: overProposal,
    quoteActivityId: overQuote.quoteActivityId,
    harnessType: HARNESS,
  }),
  'budget_exceeded',
);

for (const [proposalId, status] of [
  [writeProposal, 'executed'],
  [failProposal, 'failed'],
  [slowProposal, 'executed'],
  [capProposal, 'executed'],
  [overProposal, 'failed'],
]) {
  try {
    await client.mutation(anyApi.serverAgentChats.finishAgentToolProposalServer, {
      serverSecret: SECRET,
      proposalId,
      status,
    });
  } catch {}
}

const failed = results.filter((row) => !row.ok);
console.log(`\n${results.length - failed.length}/${results.length} comprobaciones en verde`);
if (failed.length) process.exit(1);
