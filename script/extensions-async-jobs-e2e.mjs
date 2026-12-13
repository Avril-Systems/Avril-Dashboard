/**
 * V3 — trabajos asíncronos: queue → job interno → retrieve sin reencolar.
 *
 * Requiere EXTENSION_ENABLE_TEST_SERVERS=1 en dev y en el worker. Usa el
 * fixture stdio (sin red ni pagos) para validar que la URL del proveedor no
 * sale al modelo y que la recuperación produce un artefacto en Storage.
 *
 * Uso: node script/extensions-async-jobs-e2e.mjs
 */
import './ts-resolver.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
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
const suffix = Date.now().toString(36);
const extensionKey = `fixture-jobs-${suffix}`;

try {
  const extension = await client.mutation(anyApi.extensions.upsertExtensionServer, {
    serverSecret: SECRET,
    actorAddress: ADMIN,
    organizationId,
    key: extensionKey,
    name: `Fixture jobs ${suffix}`,
    type: 'mcp',
    transport: 'stdio',
    stdioServerId: 'fixture-echo',
    authMode: 'none',
    tools: [
      { name: 'queue_job', permission: 'read', requiresHumanApproval: false },
      { name: 'retrieve_job', permission: 'read', requiresHumanApproval: false },
    ],
    enabled: true,
    actor: 'e2e-v3',
  });
  await client.mutation(anyApi.extensions.assignExtensionToAgentServer, {
    serverSecret: SECRET,
    actorAddress: ADMIN,
    organizationId,
    sessionId: SESSION,
    agentKey: AGENT,
    extensionId: extension.extensionId,
    enabled: true,
    allowedTools: ['queue_job', 'retrieve_job'],
    actor: 'e2e-v3',
  });
  ok('capacidad asíncrona registrada y asignada');
} catch (error) {
  console.error(
    '\nActiva el servidor de prueba en dev:\n  npx convex env set EXTENSION_ENABLE_TEST_SERVERS 1\n' +
      `Error: ${String(error?.message ?? error)}`,
  );
  process.exit(2);
}

const extensions = await client.query(anyApi.extensions.listExtensionsServer, {
  serverSecret: SECRET,
  actorAddress: ADMIN,
  organizationId,
});
const extensionId = String(extensions.find((row) => row.key === extensionKey)?.extensionId);

async function enqueue(toolId, args) {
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
    harnessType: HARNESS,
  });
}

// 1. Queue: el resultado solo expone jobId; la URL queda en extensionJobs.
const queued = await enqueue('queue_job', {});
await runWorkerOnce();
const queueRow = await waitActivity(queued.activityId, ['completed']);
const queueJson = JSON.stringify(queueRow.result ?? {});
assert.equal(/download_url|https:\/\//i.test(queueJson), false, 'la URL del proveedor no debe salir al resultado');
let jobId = queueRow.result?.structured?.jobId ?? null;
if (!jobId && typeof queueRow.result?.text === 'string') {
  jobId = JSON.parse(queueRow.result.text).jobId ?? null;
}
assert.ok(jobId, 'el resultado debe incluir jobId');
const job = await client.query(anyApi.extensionJobs.getExtensionJobServer, {
  serverSecret: SECRET,
  jobId,
});
assert.ok(job?.downloadUrl, 'la URL se persiste server-side en el job');
assert.equal(job.status, 'queued');
ok('queue registra job interno sin exponer URL', `jobId=${jobId}`);

// 2. Retrieve: usa jobId, no reencola y produce artefacto.
const retrieved = await enqueue('retrieve_job', { jobId });
await runWorkerOnce();
const retrieveRow = await waitActivity(retrieved.activityId, ['completed']);
const artifact = retrieveRow.result?.artifacts?.[0];
assert.ok(artifact?.artifactId, 'la recuperación debe producir un artefacto');
assert.equal(artifact.mimeType, 'video/mp4');
const artifactRow = await client.query(anyApi.extensionArtifacts.getExtensionArtifactServer, {
  serverSecret: SECRET,
  actorAddress: ADMIN,
  artifactId: artifact.artifactId,
});
assert.ok(artifactRow?.url);
const bytes = Buffer.from(await (await fetch(artifactRow.url)).arrayBuffer());
assert.equal(bytes.toString('utf8'), 'fixture-mp4-bytes');
const jobAfter = await client.query(anyApi.extensionJobs.getExtensionJobServer, {
  serverSecret: SECRET,
  jobId,
});
assert.equal(jobAfter.status, 'completed');
ok('retrieve usa jobId y entrega artefacto de video', `${bytes.length} bytes`);

// 3. Un segundo retrieve no crea otro queue (no duplica la operación pagada).
const queueActivities = await client.query(anyApi.serverOrchestration.listHarnessActivities, {
  serverSecret: SECRET,
  tenantId: TENANT,
  harnessType: HARNESS,
  limit: 50,
});
const queueCount = (queueActivities ?? []).filter(
  (row) => row.activity === 'extension_invoke' && row.input?.toolId === 'queue_job',
).length;
const second = await enqueue('retrieve_job', { jobId });
await runWorkerOnce();
await waitActivity(second.activityId, ['completed']);
const queueAfter = (await client.query(anyApi.serverOrchestration.listHarnessActivities, {
  serverSecret: SECRET,
  tenantId: TENANT,
  harnessType: HARNESS,
  limit: 50,
})) ?? [];
const queueCountAfter = queueAfter.filter(
  (row) => row.activity === 'extension_invoke' && row.input?.toolId === 'queue_job',
).length;
assert.equal(queueCountAfter, queueCount, 'el retrieve no debe reencolar el video');
ok('segundo retrieve no duplica la operación de pago');

const failed = results.filter((row) => !row.ok);
console.log(`\n${results.length - failed.length}/${results.length} comprobaciones en verde`);
if (failed.length) process.exit(1);
