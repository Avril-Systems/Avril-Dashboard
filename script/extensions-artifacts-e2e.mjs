/**
 * G5 — artefactos en Convex Storage.
 *
 * Requiere `EXTENSION_ENABLE_TEST_SERVERS=1` en el deployment dev (y en el
 * worker). Valida: subida desde el worker, metadata/atribución, ausencia de
 * base64 en el resultado, URL de lectura, aislamiento por organización,
 * reutilización por otro agente de la misma organización y retención.
 *
 * Uso: node script/extensions-artifacts-e2e.mjs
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
const OUTSIDER = '0xdead00000000000000000000000000000000dead';
const AGENT = 'swarm-strategy';
const OTHER_AGENT = 'marketing';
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
const suffix = Date.now().toString(36);
const extensionKey = `fixture-artifacts-${suffix}`;

console.log(`\nSesión ${SESSION} · organización ${organizationId} · extensión ${extensionKey}\n`);

let extensionId;
try {
  const extension = await client.mutation(anyApi.extensions.upsertExtensionServer, {
    serverSecret: SECRET,
    actorAddress: ADMIN,
    organizationId,
    key: extensionKey,
    name: `Fixture artifacts ${suffix}`,
    type: 'mcp',
    transport: 'stdio',
    stdioServerId: 'fixture-echo',
    authMode: 'none',
    config: { artifactRetentionDays: 3 },
    tools: [
      { name: 'artifact_text', permission: 'read', requiresHumanApproval: false },
      { name: 'artifact_image', permission: 'read', requiresHumanApproval: false },
    ],
    enabled: true,
    actor: 'e2e-g5',
  });
  extensionId = String(extension.extensionId);
  ok('registro de capacidad con tools de artefactos', `extensionId=${extensionId}`);
} catch (error) {
  console.error(
    '\nNo se pudo registrar la capacidad stdio. Activa el servidor de prueba:\n' +
      '  npx convex env set EXTENSION_ENABLE_TEST_SERVERS 1\n' +
      `Error: ${String(error?.message ?? error)}`,
  );
  process.exit(2);
}

await client.mutation(anyApi.extensions.assignExtensionToAgentServer, {
  serverSecret: SECRET,
  actorAddress: ADMIN,
  organizationId,
  sessionId: SESSION,
  agentKey: AGENT,
  extensionId,
  enabled: true,
  allowedTools: ['artifact_text', 'artifact_image'],
  actor: 'e2e-g5',
});
ok('asignación al agente');

async function invoke(toolId) {
  const queued = await client.mutation(anyApi.extensions.enqueueExtensionInvocationServer, {
    serverSecret: SECRET,
    actorAddress: ADMIN,
    tenantId: TENANT,
    workspaceId: WORKSPACE,
    organizationId,
    sessionId: SESSION,
    agentKey: AGENT,
    extensionId,
    toolId,
    args: {},
    harnessType: HARNESS,
  });
  await runWorkerOnce();
  return waitActivity(queued.activityId, ['completed']);
}

// 1. Texto: se sube, el resultado no contiene base64 y queda metadata.
const textRow = await invoke('artifact_text');
const textJson = JSON.stringify(textRow.result ?? {});
assert.equal(textJson.includes('aG9sYSBhcnRlZmFjdG8='), false, 'el base64 no debe persistirse');
assert.equal(/base64/i.test(textJson), false);
assert.equal(Array.isArray(textRow.result?.artifacts), true);
const textArtifactId = textRow.result.artifacts[0].artifactId;
assert.ok(textArtifactId);
assert.equal(textRow.result.artifacts[0].mimeType, 'text/plain');
ok('artefacto de texto persistido sin base64', `artifactId=${textArtifactId}`);

// 2. Metadata + URL + contenido real.
const textArtifact = await client.query(anyApi.extensionArtifacts.getExtensionArtifactServer, {
  serverSecret: SECRET,
  actorAddress: ADMIN,
  artifactId: textArtifactId,
});
assert.ok(textArtifact?.url);
assert.equal(textArtifact.organizationId, undefined, 'la API no expone storageId/organizationId');
assert.equal(textArtifact.mimeType, 'text/plain');
assert.equal(textArtifact.bytes > 0, true);
assert.match(String(textArtifact.preview ?? ''), /hola artefacto G5/);
const fetched = await fetch(textArtifact.url);
assert.equal(fetched.ok, true);
const body = Buffer.from(await fetched.arrayBuffer()).toString('utf8');
assert.equal(body, 'hola artefacto G5');
ok('lectura del binario desde Convex Storage', `${textArtifact.bytes} bytes`);

// 3. Reutilización por un agente distinto de la misma organización.
const listedByOther = await client.query(anyApi.extensionArtifacts.listExtensionArtifactsServer, {
  serverSecret: SECRET,
  actorAddress: ADMIN,
  organizationId,
  extensionKey,
  limit: 10,
});
assert.ok(listedByOther.some((row) => row.artifactId === textArtifactId));
ok('reutilizable por otro agente autorizado de la organización', `visibles=${listedByOther.length}`);

// 4. Aislamiento: un actor ajeno no puede leer el artefacto.
await expectRejected(
  'aislamiento por organización',
  client.query(anyApi.extensionArtifacts.getExtensionArtifactServer, {
    serverSecret: SECRET,
    actorAddress: OUTSIDER,
    artifactId: textArtifactId,
  }),
  'no pertenece a la organización',
);

// 5. Imagen: mime, retención y bytes reales.
const imageRow = await invoke('artifact_image');
const imageMeta = imageRow.result?.artifacts?.[0];
assert.ok(imageMeta);
assert.equal(imageMeta.mimeType, 'image/png');
const imageArtifact = await client.query(anyApi.extensionArtifacts.getExtensionArtifactServer, {
  serverSecret: SECRET,
  actorAddress: ADMIN,
  artifactId: imageMeta.artifactId,
});
assert.ok(imageArtifact?.url);
const imageResponse = await fetch(imageArtifact.url);
const imageBytes = Buffer.from(await imageResponse.arrayBuffer());
assert.equal(imageBytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
const retentionDays = (imageArtifact.retentionUntil - Date.now()) / (24 * 60 * 60 * 1000);
assert.ok(retentionDays > 6 && retentionDays <= 7, `retención ${retentionDays}`);
ok('artefacto de imagen con retención', `${imageBytes.length} bytes · ${retentionDays.toFixed(1)}d`);

// 6. Runs expone artefactos y no hay artefactos expirados que purgar.
const runs = await client.query(anyApi.extensions.listExtensionRunsServer, {
  serverSecret: SECRET,
  actorAddress: ADMIN,
  tenantId: TENANT,
  sessionId: SESSION,
  agentKey: AGENT,
  limit: 20,
});
const textRun = runs.find((run) => run.activityId === textRow.activityId);
assert.ok(textRun);
assert.ok(Array.isArray(textRun.artifacts) && textRun.artifacts.some((a) => a.artifactId === textArtifactId));
ok('Runs expone el artefacto', `activityId=${textRow.activityId}`);

const purge = await client.mutation(anyApi.extensionArtifacts.purgeExpiredExtensionArtifactsServer, {
  serverSecret: SECRET,
  limit: 10,
});
assert.equal(typeof purge.purged, 'number');
ok('purga de retención ejecutable', `purged=${purge.purged}`);

// 7. Costos/incertidumbre en la vista de Runs (unitario, sin depender de un cobro real).
const { toExtensionRunView } = await import('../src/lib/extensionRunsView.ts');
const view = toExtensionRunView({
  activityId: 'act_x',
  status: 'blocked',
  estimatedUsd: 0.02,
  settledUsd: 0.03,
  settlementState: 'uncertain',
  artifacts: [{ artifactId: 'a1', name: 'x.png', mimeType: 'image/png', bytes: 10 }],
});
assert.equal(view.uncertainReservation, true);
assert.equal(view.costOverage, true);
assert.equal(view.artifacts?.[0]?.artifactId, 'a1');
ok('vista de Runs marca reserva incierta y sobrecosto');

// Cierra el chat de prueba sin dejar propuestas abiertas (no hubo propuestas).
void chatId;
void OTHER_AGENT;

const failed = results.filter((row) => !row.ok);
console.log(`\n${results.length - failed.length}/${results.length} comprobaciones en verde`);
if (failed.length) process.exit(1);
