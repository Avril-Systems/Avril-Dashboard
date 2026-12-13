/**
 * V2 — recorrido del ejecutor del chat para cotizar (sin generar).
 *
 * Llama al ejecutor real `executeAgentTool('quote_extension_action')`, obtiene
 * `quoteActivityId` y crea/reclama la propuesta que alimenta la tarjeta de
 * aprobación. No ejecuta la escritura ni genera contenido pagado.
 *
 * Uso:
 *   node script/venice-executor-quote-e2e.mjs --session=... --actor=0x... \
 *     [--agent=marketing] [--extension=venice] [--env-file=.env.local] [--no-worker]
 */
import './ts-resolver.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { ConvexHttpClient } from 'convex/browser';
import { anyApi } from 'convex/server';

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .filter((arg) => arg.startsWith('--'))
    .map((arg) => {
      const [key, ...rest] = arg.replace(/^--/, '').split('=');
      return [key, rest.join('=')];
    }),
);
process.loadEnvFile(args['env-file'] || '.env.local');

const URL_ = process.env.CONVEX_URL || process.env.NEXT_PUBLIC_CONVEX_URL || '';
const SECRET = process.env.CONVEX_SERVER_SECRET || '';
const TENANT = process.env.SWARMY_TENANT_ID || '';
const WORKSPACE = process.env.SWARMY_WORKSPACE_ID || '';
const SESSION = String(args.session || '').trim();
const ACTOR = String(args.actor || '').trim();
const AGENT = String(args.agent || 'marketing').trim();
const EXTENSION = String(args.extension || 'venice').trim();
const SPAWN_WORKER = !process.argv.includes('--no-worker');

if (!URL_ || !SECRET || !TENANT || !WORKSPACE || !SESSION || !ACTOR) {
  console.error('Falta CONVEX_URL / CONVEX_SERVER_SECRET / SWARMY_* / --session / --actor');
  process.exit(2);
}

const client = new ConvexHttpClient(URL_);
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

let worker = null;
if (SPAWN_WORKER) {
  worker = spawn(process.execPath, ['script/harness-worker.mjs', '--mode=reactive', `--harness=${AGENT}`], {
    cwd: process.cwd(),
    env: { ...process.env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolve) => setTimeout(resolve, 1_200));
}

const { executeAgentTool } = await import('../src/modules/agents/executeAgentTool.ts');
const { describeToolProposal } = await import('../src/modules/agents/toolProtocol.ts');

const imageArgs = {
  prompt: 'Minimalist futuristic visualization of a network of AI agents',
  model: 'venice-sd35',
  width: 1024,
  height: 1024,
  format: 'webp',
};

try {
  const quoteOutcome = await executeAgentTool(
    {
      tool: 'quote_extension_action',
      args: { extensionKey: EXTENSION, toolId: 'venice_generate_image', args: imageArgs },
    },
    {
      sessionId: SESSION,
      chatId,
      harnessType: AGENT,
      agentKey: AGENT,
      actorAddress: ACTOR,
      organizationId,
      actorRole: 'owner',
    },
  );
  assert.equal(quoteOutcome.ok, true, quoteOutcome.ok ? '' : quoteOutcome.error);
  const quoteData = quoteOutcome.data;
  assert.ok(quoteData?.quoteActivityId, 'debe devolver quoteActivityId');
  assert.ok(Number(quoteData?.quote?.amountUsd) > 0, 'debe devolver un monto USD');
  console.log('PASS  cotización desde el ejecutor', `$${quoteData.quote.amountUsd} · ${quoteData.quoteActivityId}`);

  const created = await client.mutation(anyApi.serverAgentChats.createAgentToolProposalServer, {
    serverSecret: SECRET,
    chatId,
    agentKey: AGENT,
    tool: 'propose_extension_action',
    args: {
      extensionKey: EXTENSION,
      toolId: 'venice_generate_image',
      args: imageArgs,
      quoteActivityId: quoteData.quoteActivityId,
    },
    summary: describeToolProposal({
      tool: 'propose_extension_action',
      args: {
        extensionKey: EXTENSION,
        toolId: 'venice_generate_image',
        args: imageArgs,
        quoteActivityId: quoteData.quoteActivityId,
      },
    }),
  });
  const claim = await client.mutation(anyApi.serverAgentChats.claimAgentToolProposalServer, {
    serverSecret: SECRET,
    proposalId: created.proposalId,
    sessionId: SESSION,
    agentKey: AGENT,
  });
  assert.equal(claim.ok, true);
  assert.equal(claim.proposal.args.quoteActivityId, quoteData.quoteActivityId);
  assert.equal(claim.proposal.tool, 'propose_extension_action');
  console.log('PASS  propuesta lista para la tarjeta de aprobación', created.proposalId);

  // No se confirma: se cierra la propuesta como fallida para no dejar basura.
  await client.mutation(anyApi.serverAgentChats.finishAgentToolProposalServer, {
    serverSecret: SECRET,
    proposalId: created.proposalId,
    status: 'failed',
  });
  console.log('PASS  propuesta cerrada sin ejecutar la escritura');
} finally {
  if (worker) {
    worker.kill('SIGTERM');
    await new Promise((resolve) => worker.on('exit', resolve));
  }
}
