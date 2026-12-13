/**
 * V1 — registra Venice como capacidad stdio y la asigna al agente de Marketing.
 *
 * Usa el manifiesto versionado (sin credenciales) y las mutaciones existentes
 * de Extensions. No despliega ni crea servicios.
 *
 * Uso:
 *   node script/register-venice-extension.mjs \
 *     --session=<sessionId> --actor=0x... [--agent=marketing] [--max-daily-usd=5]
 */
import './ts-resolver.mjs';
import { ConvexHttpClient } from 'convex/browser';
import { anyApi } from 'convex/server';
import { VENICE_EXTENSION } from '../mcp/venice/manifest.mjs';

process.loadEnvFile('.env.local');

const url = process.env.CONVEX_URL || process.env.NEXT_PUBLIC_CONVEX_URL || '';
const secret = process.env.CONVEX_SERVER_SECRET || '';
const args = Object.fromEntries(
  process.argv.slice(2).filter((arg) => arg.startsWith('--')).map((arg) => {
    const [key, ...rest] = arg.replace(/^--/, '').split('=');
    return [key, rest.join('=')];
  }),
);
const sessionId = String(args.session ?? '').trim();
const actor = String(args.actor ?? '').trim();
const agentKey = String(args.agent ?? 'marketing').trim();
const maxDailyUsd = Number(args['max-daily-usd'] ?? VENICE_EXTENSION.config.maxDailyUsd);

if (!url || !secret || !sessionId || !actor) {
  console.error('Faltan CONVEX_URL / CONVEX_SERVER_SECRET / --session / --actor');
  process.exit(2);
}
if (!Number.isFinite(maxDailyUsd) || maxDailyUsd <= 0 || maxDailyUsd > 100) {
  console.error('--max-daily-usd debe ser un número entre 0 y 100.');
  process.exit(2);
}

const client = new ConvexHttpClient(url);
const session = await client.query(anyApi.serverOrchestration.getSessionServer, {
  sessionId,
  serverSecret: secret,
});
if (!session) {
  console.error('Sesión no encontrada.');
  process.exit(2);
}
const organizationId = String(session.organizationId);

const extension = await client.mutation(anyApi.extensions.upsertExtensionServer, {
  serverSecret: secret,
  actorAddress: actor,
  organizationId,
  key: VENICE_EXTENSION.key,
  name: VENICE_EXTENSION.name,
  type: VENICE_EXTENSION.type,
  transport: VENICE_EXTENSION.transport,
  stdioServerId: VENICE_EXTENSION.stdioServerId,
  authMode: VENICE_EXTENSION.authMode,
  authProvider: VENICE_EXTENSION.authProvider,
  config: { ...VENICE_EXTENSION.config, maxDailyUsd },
  tools: VENICE_EXTENSION.tools,
  enabled: true,
  actor: actor.toLowerCase(),
});
console.log(`Venice registrada: extensionId=${extension.extensionId} created=${extension.created}`);

const assignment = await client.mutation(anyApi.extensions.assignExtensionToAgentServer, {
  serverSecret: secret,
  actorAddress: actor,
  organizationId,
  sessionId,
  agentKey,
  extensionId: extension.extensionId,
  enabled: true,
  allowedTools: VENICE_EXTENSION.tools.map((tool) => tool.name),
  actor: actor.toLowerCase(),
});
console.log(`Asignada a ${agentKey}: assignmentId=${assignment.assignmentId ?? 'n/a'}`);
console.log(`Tope diario: ${maxDailyUsd} USD · retención: ${VENICE_EXTENSION.config.artifactRetentionDays} días`);
