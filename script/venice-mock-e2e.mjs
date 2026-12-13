/**
 * V2/V3 — recorrido de Venice con el servidor real en modo mock explícito.
 *
 * No hay pago ni red: `venice-mcp-mock` ejecuta `mcp/venice/server.mjs` con
 * `VENICE_MCP_MODE=mock`. Valida cotización → aprobación → reserva →
 * generación → artefacto → liquidación, y queue → job → retrieve.
 *
 * Requiere EXTENSION_ENABLE_TEST_SERVERS=1 en dev y en el worker.
 * Uso: node script/venice-mock-e2e.mjs
 */
import './ts-resolver.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { ConvexHttpClient } from 'convex/browser';
import { anyApi } from 'convex/server';
const { canonicalJson } = await import('../convex/lib/extensionApproval.ts');
const { buildQuoteToolArgs } = await import('../convex/lib/extensionCosts.ts');

process.loadEnvFile('.env.local');

const URL_ = process.env.CONVEX_URL || process.env.NEXT_PUBLIC_CONVEX_URL || '';
const SECRET = process.env.CONVEX_SERVER_SECRET || '';
const TENANT = process.env.SWARMY_TENANT_ID || '';
const WORKSPACE = process.env.SWARMY_WORKSPACE_ID || '';
const SESSION = process.argv[2] || 'm97277rgqhezjj37a16w7rr6gd8k1m0c';
const ADMIN = '0xeeae6ccf3da51ff3531414fd1960a843ad3c5296';
const AGENT = 'swarm-strategy';
const HARNESS = 'support';

if (!URL_ || !SECRET || !TENANT || !WORKSPACE) {
  console.error('Falta configuración Convex.');
  process.exit(2);
}

const client = new ConvexHttpClient(URL_);
const results = [];
const ok = (name, detail = '') => {
  results.push({ name, ok: true });
  console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`);
};
const fail = (name, error) => {
  results.push({ name, ok: false });
  console.log(`FAIL  ${name} — ${String(error?.message ?? error)}`);
};
async function expectRejected(name, promise, pattern) {
  try {
    await promise;
    fail(name, new Error('se esperaba rechazo y la operación pasó'));
  } catch (error) {
    const text = String(error?.message ?? error);
    if (pattern && !text.includes(pattern)) fail(name, new Error(`rechazo inesperado: ${text.slice(0, 200)}`));
    else ok(name, text.replace(/\s+/g, ' ').slice(0, 120));
  }
}
function runWorkerOnce() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['script/harness-worker.mjs', '--once', `--harness=${HARNESS}`], {
      cwd: process.cwd(),
      env: { ...process.env, EXTENSION_ENABLE_TEST_SERVERS: '1', EXTENSION_ALLOW_MOCK: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk.toString()));
    child.stderr.on('data', (chunk) => (output += chunk.toString()));
    child.on('error', reject);
    child.on('exit', (code) => (code === 0 ? resolve(output) : reject(new Error(output.slice(-800)))));
  });
}
const activity = (activityId) =>
  client.query(anyApi.serverOrchestration.getHarnessActivity, {
    serverSecret: SECRET,
    tenantId: TENANT,
    activityId,
  });
async function waitActivity(activityId, statuses) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const row = await activity(activityId);
    if (row && statuses.includes(row.status)) return row;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`La actividad ${activityId} no llegó a ${statuses.join('/')}`);
}
function payloadOf(row) {
  const text = row.result?.text;
  if (typeof text === 'string') {
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }
  return row.result?.structured ?? null;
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
const extensionKey = `venice-mock-${suffix}`;

let extensionId;
try {
  const extension = await client.mutation(anyApi.extensions.upsertExtensionServer, {
    serverSecret: SECRET,
    actorAddress: ADMIN,
    organizationId,
    key: extensionKey,
    name: `Venice mock ${suffix}`,
    type: 'mcp',
    transport: 'stdio',
    stdioServerId: 'venice-mcp-mock',
    authMode: 'none',
    config: { maxDailyUsd: 0.05, artifactRetentionDays: 2 },
    tools: [
      { name: 'venice_estimate_cost', permission: 'read', requiresHumanApproval: false },
      {
        name: 'venice_generate_image',
        permission: 'write',
        requiresHumanApproval: true,
        cost: 'metered',
        quoteToolId: 'venice_estimate_cost',
        quoteArgKeys: ['model', 'width', 'height'],
        quoteArgs: { media_type: 'image' },
      },
      {
        name: 'venice_queue_video',
        permission: 'write',
        requiresHumanApproval: true,
        cost: 'metered',
        quoteToolId: 'venice_estimate_cost',
        quoteArgKeys: ['model', 'duration', 'resolution', 'aspect_ratio'],
        quoteArgs: { media_type: 'video' },
      },
      { name: 'venice_retrieve_video', permission: 'read', requiresHumanApproval: false },
    ],
    enabled: true,
    actor: 'e2e-v2v3',
  });
  extensionId = String(extension.extensionId);
  await client.mutation(anyApi.extensions.assignExtensionToAgentServer, {
    serverSecret: SECRET,
    actorAddress: ADMIN,
    organizationId,
    sessionId: SESSION,
    agentKey: AGENT,
    extensionId,
    enabled: true,
    allowedTools: [
      'venice_estimate_cost',
      'venice_generate_image',
      'venice_queue_video',
      'venice_retrieve_video',
    ],
    actor: 'e2e-v2v3',
  });
  ok('Venice mock registrado y asignado');
} catch (error) {
  console.error(
    '\nActiva el servidor de prueba en dev:\n  npx convex env set EXTENSION_ENABLE_TEST_SERVERS 1\n' +
      `Error: ${String(error?.message ?? error)}`,
  );
  process.exit(2);
}

const QUOTE_META = {
  venice_generate_image: {
    quoteArgKeys: ['model', 'width', 'height', 'resolution', 'aspect_ratio'],
    quoteArgs: { media_type: 'image' },
  },
  venice_queue_video: {
    quoteArgKeys: ['model', 'duration', 'resolution', 'aspect_ratio', 'audio'],
    quoteArgs: { media_type: 'video' },
  },
};

async function quote(targetToolId, targetArgs) {
  const quoteArgs = buildQuoteToolArgs(QUOTE_META[targetToolId], targetArgs);
  const queued = await client.mutation(anyApi.extensions.enqueueExtensionInvocationServer, {
    serverSecret: SECRET,
    actorAddress: ADMIN,
    tenantId: TENANT,
    workspaceId: WORKSPACE,
    organizationId,
    sessionId: SESSION,
    agentKey: AGENT,
    extensionId,
    toolId: 'venice_estimate_cost',
    args: quoteArgs,
    quoteForToolId: targetToolId,
    quoteForArgsCanonical: canonicalJson(targetArgs),
    harnessType: HARNESS,
  });
  await runWorkerOnce();
  const row = await waitActivity(queued.activityId, ['completed']);
  const payload = payloadOf(row);
  assert.ok(payload?.cost_quote?.amountUsd > 0, 'la cotización debe incluir cost_quote');
  return { quoteActivityId: row.activityId, amount: payload.cost_quote.amountUsd, payload };
}

async function proposeFromQuote(quoteActivityId) {
  const created = await client.mutation(
    anyApi.serverAgentChats.createExtensionProposalFromQuoteServer,
    { serverSecret: SECRET, chatId, agentKey: AGENT, quoteActivityId },
  );
  const claim = await client.mutation(anyApi.serverAgentChats.claimAgentToolProposalServer, {
    serverSecret: SECRET,
    proposalId: created.proposalId,
    sessionId: SESSION,
    agentKey: AGENT,
  });
  assert.equal(claim.ok, true);
  return created.proposalId;
}

async function proposeAndClaim(toolId, args, quoteActivityId) {
  const created = await client.mutation(anyApi.serverAgentChats.createAgentToolProposalServer, {
    serverSecret: SECRET,
    chatId,
    agentKey: AGENT,
    tool: 'propose_extension_action',
    args: { extensionKey, toolId, args, quoteActivityId },
    summary: `V2/V3 ${toolId}`,
  });
  const claim = await client.mutation(anyApi.serverAgentChats.claimAgentToolProposalServer, {
    serverSecret: SECRET,
    proposalId: created.proposalId,
    sessionId: SESSION,
    agentKey: AGENT,
  });
  assert.equal(claim.ok, true);
  return created.proposalId;
}

async function enqueueWrite(toolId, args, quoteActivityId, proposalId) {
  return client.mutation(anyApi.extensions.enqueueExtensionInvocationServer, {
    serverSecret: SECRET,
    actorAddress: ADMIN,
    tenantId: TENANT,
    workspaceId: WORKSPACE,
    organizationId,
    sessionId: SESSION,
    agentKey: AGENT,
    extensionId,
    toolId,
    args,
    approvalProposalId: proposalId,
    quoteActivityId,
    harnessType: HARNESS,
  });
}

// 1. Imagen: cotización → aprobación → reserva → generación mock → artefacto.
const imageArgs = {
  prompt: 'Minimalist render of an agent node',
  model: 'venice-sd35',
  width: 1024,
  height: 1024,
  format: 'png',
};
const imageQuote = await quote('venice_generate_image', imageArgs);
ok('cotización de imagen', `$${imageQuote.amount}`);
const imageProposal = await proposeFromQuote(imageQuote.quoteActivityId);
const imageQueued = await enqueueWrite(
  'venice_generate_image',
  imageArgs,
  imageQuote.quoteActivityId,
  imageProposal,
);
await runWorkerOnce();
const imageRow = await waitActivity(imageQueued.activityId, ['completed']);
const imageJson = JSON.stringify(imageRow.result ?? {});
assert.equal(/base64|iVBOR/i.test(imageJson), false, 'sin base64 en el resultado');
const imageArtifact = imageRow.result?.artifacts?.[0];
assert.ok(imageArtifact?.artifactId);
assert.equal(imageArtifact.mimeType, 'image/png');
const imageArtifactRow = await client.query(anyApi.extensionArtifacts.getExtensionArtifactServer, {
  serverSecret: SECRET,
  actorAddress: ADMIN,
  artifactId: imageArtifact.artifactId,
});
const imageBytes = Buffer.from(await (await fetch(imageArtifactRow.url)).arrayBuffer());
assert.equal(imageBytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
assert.equal(Number(imageRow.budgetEstimatedUsd), imageQuote.amount);
assert.equal(imageRow.budgetSettlementState, 'settled');
ok('generación de imagen con artefacto y liquidación', `${imageBytes.length} bytes`);

const runs = await client.query(anyApi.extensions.listExtensionRunsServer, {
  serverSecret: SECRET,
  actorAddress: ADMIN,
  tenantId: TENANT,
  sessionId: SESSION,
  agentKey: AGENT,
  limit: 20,
});
const imageRun = runs.find((run) => run.activityId === imageQueued.activityId);
assert.ok(imageRun, 'la ejecución debe aparecer en Runs');
assert.ok(Array.isArray(imageRun.artifacts) && imageRun.artifacts[0]?.artifactId === imageArtifact.artifactId);
assert.equal(Number(imageRun.estimatedUsd), imageQuote.amount);
assert.equal(Number(imageRun.settledUsd), imageQuote.amount);
assert.equal(imageRun.settlementState, 'settled');
ok('Runs expone costo y artefacto de la generación');

// Una cotización de imagen no autoriza un video.
const crossArgs = {
  prompt: 'Camera pan over a modern hardware lab',
  model: 'mock-video',
  duration: '5s',
  resolution: '720p',
  aspect_ratio: '16:9',
};
const crossProposal = await proposeAndClaim(
  'venice_queue_video',
  crossArgs,
  imageQuote.quoteActivityId,
);
await expectRejected(
  'cotización de imagen no autoriza video',
  enqueueWrite('venice_queue_video', crossArgs, imageQuote.quoteActivityId, crossProposal),
  'quote_operation_mismatch',
);
try {
  await client.mutation(anyApi.serverAgentChats.finishAgentToolProposalServer, {
    serverSecret: SECRET,
    proposalId: crossProposal,
    status: 'failed',
  });
} catch {}

// 2. Video: cotización → aprobación → queue → jobId → retrieve → artefacto.
const videoArgs = {
  prompt: 'Camera pan over a modern hardware lab',
  model: 'mock-video',
  duration: '5s',
  resolution: '720p',
  aspect_ratio: '16:9',
};
const videoQuote = await quote('venice_queue_video', videoArgs);
ok('cotización de video', `$${videoQuote.amount}`);
const videoProposal = await proposeFromQuote(videoQuote.quoteActivityId);
const videoQueued = await enqueueWrite(
  'venice_queue_video',
  videoArgs,
  videoQuote.quoteActivityId,
  videoProposal,
);
await runWorkerOnce();
const queueRow = await waitActivity(videoQueued.activityId, ['completed']);
const queueJson = JSON.stringify(queueRow.result ?? {});
assert.equal(/download_url|https:\/\//i.test(queueJson), false, 'sin URL del proveedor');
const queuePayload = payloadOf(queueRow);
const jobId = queueRow.result?.structured?.jobId ?? queuePayload?.jobId;
assert.ok(jobId, 'el queue debe devolver jobId');
ok('video encolado con jobId interno', String(jobId));

const retrieve = await client.mutation(anyApi.extensions.enqueueExtensionInvocationServer, {
  serverSecret: SECRET,
  actorAddress: ADMIN,
  tenantId: TENANT,
  workspaceId: WORKSPACE,
  organizationId,
  sessionId: SESSION,
  agentKey: AGENT,
  extensionId,
  toolId: 'venice_retrieve_video',
  args: { jobId },
  harnessType: HARNESS,
});
await runWorkerOnce();
const retrieveRow = await waitActivity(retrieve.activityId, ['completed']);
const videoArtifact = retrieveRow.result?.artifacts?.[0];
assert.ok(videoArtifact?.artifactId);
assert.equal(videoArtifact.mimeType, 'video/mp4');
const videoArtifactRow = await client.query(anyApi.extensionArtifacts.getExtensionArtifactServer, {
  serverSecret: SECRET,
  actorAddress: ADMIN,
  artifactId: videoArtifact.artifactId,
});
const videoBytes = Buffer.from(await (await fetch(videoArtifactRow.url)).arrayBuffer());
assert.equal(videoBytes.toString('utf8'), 'venice-mock-mp4-bytes');
ok('recuperación de video con artefacto', `${videoBytes.length} bytes`);

// 3. El retrieve no crea un nuevo queue.
const before = await client.query(anyApi.serverOrchestration.listHarnessActivities, {
  serverSecret: SECRET,
  tenantId: TENANT,
  harnessType: HARNESS,
  limit: 50,
});
const queueCount = (before ?? []).filter(
  (row) => row.activity === 'extension_invoke' && row.input?.toolId === 'venice_queue_video',
).length;
const retrieve2 = await client.mutation(anyApi.extensions.enqueueExtensionInvocationServer, {
  serverSecret: SECRET,
  actorAddress: ADMIN,
  tenantId: TENANT,
  workspaceId: WORKSPACE,
  organizationId,
  sessionId: SESSION,
  agentKey: AGENT,
  extensionId,
  toolId: 'venice_retrieve_video',
  args: { jobId },
  harnessType: HARNESS,
});
await runWorkerOnce();
await waitActivity(retrieve2.activityId, ['completed']);
const after = await client.query(anyApi.serverOrchestration.listHarnessActivities, {
  serverSecret: SECRET,
  tenantId: TENANT,
  harnessType: HARNESS,
  limit: 50,
});
const queueCountAfter = (after ?? []).filter(
  (row) => row.activity === 'extension_invoke' && row.input?.toolId === 'venice_queue_video',
).length;
assert.equal(queueCountAfter, queueCount, 'el retrieve no reencola');
ok('segundo retrieve sin duplicar el pago');

const failed = results.filter((row) => !row.ok);
console.log(`\n${results.length - failed.length}/${results.length} comprobaciones en verde`);
if (failed.length) process.exit(1);
