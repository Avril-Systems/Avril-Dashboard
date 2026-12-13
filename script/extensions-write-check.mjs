/**
 * G3 — escritura genérica de Extensions con aprobación humana.
 *
 * Usa el deployment dev configurado en `.env.local` (no simula Convex):
 * - una escritura sin aprobación sigue rechazada;
 * - una propuesta confirmada habilita UNA ejecución;
 * - la misma propuesta no se puede reutilizar;
 * - argumentos distintos a los aprobados se rechazan;
 * - una tool con costo (`cost: metered`) queda bloqueada hasta G4.
 *
 * No ejecuta el worker: solo valida el contrato de encolado. Las actividades
 * quedan `queued` en dev y no producen efectos externos por sí solas.
 *
 * Uso: node script/extensions-write-check.mjs
 */
import './ts-resolver.mjs';
import assert from 'node:assert/strict';
import { ConvexHttpClient } from 'convex/browser';
import { anyApi } from 'convex/server';

process.loadEnvFile('.env.local');

const URL_ = process.env.CONVEX_URL || process.env.NEXT_PUBLIC_CONVEX_URL || '';
const SECRET = process.env.CONVEX_SERVER_SECRET || '';
const TENANT = process.env.SWARMY_TENANT_ID || '';
const WORKSPACE = process.env.SWARMY_WORKSPACE_ID || '';
const SESSION = process.argv[2] || 'm97277rgqhezjj37a16w7rr6gd8k1m0c';
const ADMIN = '0xeeae6ccf3da51ff3531414fd1960a843ad3c5296';
const AGENT = 'swarm-strategy';
const OTHER_AGENT = 'marketing';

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
    if (pattern && !text.includes(pattern)) {
      fail(name, new Error(`rechazo inesperado: ${text.slice(0, 200)}`));
      return;
    }
    ok(name, text.replace(/\s+/g, ' ').slice(0, 120));
  }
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

const suffix = Date.now().toString(36);
const extensionKey = `e2e-write-${suffix}`;
const writeArgs = { query: 'MCP extension writes' };

console.log(`\nSesión ${SESSION} · organización ${organizationId} · agente ${AGENT} · chat ${chatId}\n`);

// 1. Registro de una capacidad con una tool write y otra write con costo.
const extension = await client.mutation(anyApi.extensions.upsertExtensionServer, {
  serverSecret: SECRET,
  actorAddress: ADMIN,
  organizationId,
  key: extensionKey,
  name: `E2E write ${suffix}`,
  type: 'mcp',
  endpointUrl: 'https://api.you.com/mcp/free',
  tools: [
    { name: 'you-search', permission: 'write', requiresHumanApproval: true },
    { name: 'you-extract', permission: 'read', requiresHumanApproval: false },
    {
      name: 'you-expand',
      permission: 'write',
      requiresHumanApproval: true,
      cost: 'metered',
      quoteToolId: 'you-extract',
      quoteArgKeys: ['url'],
    },
  ],
  enabled: true,
  actor: 'e2e-g3',
});
ok('registro de capacidad con tools write', `extensionId=${extension.extensionId}`);

await client.mutation(anyApi.extensions.assignExtensionToAgentServer, {
  serverSecret: SECRET,
  actorAddress: ADMIN,
  organizationId,
  sessionId: SESSION,
  agentKey: AGENT,
  extensionId: extension.extensionId,
  enabled: true,
  allowedTools: ['you-search', 'you-extract', 'you-expand'],
  actor: 'e2e-g3',
});
ok('asignación al agente');

// 2. Escritura sin aprobación: rechazada por el servidor.
await expectRejected(
  'escritura sin aprobación rechazada',
  client.mutation(anyApi.extensions.enqueueExtensionInvocationServer, {
    serverSecret: SECRET,
    actorAddress: ADMIN,
    tenantId: TENANT,
    workspaceId: WORKSPACE,
    organizationId,
    sessionId: SESSION,
    agentKey: AGENT,
    extensionId: extension.extensionId,
    toolId: 'you-search',
    args: writeArgs,
  }),
  'write_requires_proposal',
);

async function proposeAndClaim(toolId, args) {
  const created = await client.mutation(anyApi.serverAgentChats.createAgentToolProposalServer, {
    serverSecret: SECRET,
    chatId,
    agentKey: AGENT,
    tool: 'propose_extension_action',
    args: { extensionKey, toolId, args },
    summary: `E2E ${extensionKey}/${toolId}`,
  });
  const claim = await client.mutation(anyApi.serverAgentChats.claimAgentToolProposalServer, {
    serverSecret: SECRET,
    proposalId: created.proposalId,
    sessionId: SESSION,
    agentKey: AGENT,
  });
  assert.equal(claim.ok, true, 'la propuesta debe reclamarse una vez');
  return created.proposalId;
}

// 3. Propuesta confirmada: se encola exactamente una vez.
const proposalId = await proposeAndClaim('you-search', writeArgs);
const queued = await client.mutation(anyApi.extensions.enqueueExtensionInvocationServer, {
  serverSecret: SECRET,
  actorAddress: ADMIN,
  tenantId: TENANT,
  workspaceId: WORKSPACE,
  organizationId,
  sessionId: SESSION,
  agentKey: AGENT,
  extensionId: extension.extensionId,
  toolId: 'you-search',
  args: writeArgs,
  approvalProposalId: proposalId,
});
assert.ok(queued.activityId, 'la escritura aprobada debe devolver activityId');
ok('escritura aprobada encolada', `activityId=${queued.activityId}`);

// 4. La misma aprobación no se reutiliza.
await expectRejected(
  'aprobación de un solo uso',
  client.mutation(anyApi.extensions.enqueueExtensionInvocationServer, {
    serverSecret: SECRET,
    actorAddress: ADMIN,
    tenantId: TENANT,
    workspaceId: WORKSPACE,
    organizationId,
    sessionId: SESSION,
    agentKey: AGENT,
    extensionId: extension.extensionId,
    toolId: 'you-search',
    args: writeArgs,
    approvalProposalId: proposalId,
  }),
  'approval_used',
);

// 5. Argumentos distintos a los aprobados: rechazado.
const mismatchProposal = await proposeAndClaim('you-search', writeArgs);
await expectRejected(
  'argumentos distintos rechazados',
  client.mutation(anyApi.extensions.enqueueExtensionInvocationServer, {
    serverSecret: SECRET,
    actorAddress: ADMIN,
    tenantId: TENANT,
    workspaceId: WORKSPACE,
    organizationId,
    sessionId: SESSION,
    agentKey: AGENT,
    extensionId: extension.extensionId,
    toolId: 'you-search',
    args: { query: 'otra consulta no aprobada' },
    approvalProposalId: mismatchProposal,
  }),
  'approval_args_mismatch',
);

// 6. Tool con costo: bloqueada hasta G4 incluso con aprobación.
const meteredProposal = await proposeAndClaim('you-expand', { url: 'https://example.com' });
await expectRejected(
  'tool con costo exige cotización',
  client.mutation(anyApi.extensions.enqueueExtensionInvocationServer, {
    serverSecret: SECRET,
    actorAddress: ADMIN,
    tenantId: TENANT,
    workspaceId: WORKSPACE,
    organizationId,
    sessionId: SESSION,
    agentKey: AGENT,
    extensionId: extension.extensionId,
    toolId: 'you-expand',
    args: { url: 'https://example.com' },
    approvalProposalId: meteredProposal,
  }),
  'quote_required',
);

// 7. Lectura no consume aprobaciones.
await expectRejected(
  'lectura no consume aprobaciones de escritura',
  client.mutation(anyApi.extensions.upsertExtensionServer, {
    serverSecret: SECRET,
    actorAddress: ADMIN,
    organizationId,
    key: `${extensionKey}-invalid`,
    name: `E2E invalid ${suffix}`,
    type: 'mcp',
    endpointUrl: 'https://api.you.com/mcp/free',
    tools: [{ name: 'you-search', permission: 'read', requiresHumanApproval: false }],
    enabled: true,
    actor: 'e2e-g3',
  }).then(async (created) => {
    await client.mutation(anyApi.extensions.assignExtensionToAgentServer, {
      serverSecret: SECRET,
      actorAddress: ADMIN,
      organizationId,
      sessionId: SESSION,
      agentKey: OTHER_AGENT,
      extensionId: created.extensionId,
      enabled: true,
      allowedTools: ['you-search'],
      actor: 'e2e-g3',
    });
    // Se usa la propuesta de escritura de otro agente para forzar el rechazo de scope.
    return client.mutation(anyApi.extensions.enqueueExtensionInvocationServer, {
      serverSecret: SECRET,
      actorAddress: ADMIN,
      tenantId: TENANT,
      workspaceId: WORKSPACE,
      organizationId,
      sessionId: SESSION,
      agentKey: OTHER_AGENT,
      extensionId: created.extensionId,
      toolId: 'you-search',
      args: writeArgs,
      approvalProposalId: proposalId,
    });
  }),
  'approval_not_applicable',
);

// Cierra las propuestas reclamadas para dejar el estado consistente.
for (const [id, status] of [
  [proposalId, 'executed'],
  [mismatchProposal, 'failed'],
  [meteredProposal, 'failed'],
]) {
  try {
    await client.mutation(anyApi.serverAgentChats.finishAgentToolProposalServer, {
      serverSecret: SECRET,
      proposalId: id,
      status,
    });
  } catch {
    // best effort
  }
}

const failed = results.filter((row) => !row.ok);
console.log(`\n${results.length - failed.length}/${results.length} comprobaciones en verde`);
if (failed.length) process.exit(1);
