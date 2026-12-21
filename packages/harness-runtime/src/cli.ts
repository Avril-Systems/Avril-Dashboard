/**
 * CLI de Avril Harness — P3.
 *
 *   node packages/harness-runtime/src/cli.ts run --message "hola" [--fake]
 *   node packages/harness-runtime/src/cli.ts doctor
 *
 * `--fake` usa un modelo determinista (sin red ni costo) para pruebas locales.
 */
import { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { JsonStore } from './store/jsonStore.ts';
import { runTurn, type TurnCommand } from './kernel.ts';
import { createBuiltinTools } from './tools/builtin.ts';
import { createOpenAICompatibleModel } from './models/openaiCompatible.ts';
import { createHarnessServer } from './server.ts';
import { FileQueue, Scheduler, runDaemonOnce, writeHeartbeat } from './daemon.ts';
import type { ModelPort } from '../../harness-core/src/ports/index.ts';

import { JsonProvenanceStore } from './provenanceStore.ts';
import { JsonArtifactStore } from './artifacts.ts';
import { ProcessStore } from './process.ts';
import { compareTraces, parseTraceJsonl } from './parity.ts';
import { resolveProfile } from './profiles.ts';
import { MetacognitionStore } from './metacognition.ts';
import { JsonAuditStore } from './auditStore.ts';
import { pricingFromEnv } from './pricing.ts';
import { JsonlTelemetry } from './telemetryStore.ts';
import { createSelectionContextEngine } from './context/engines.ts';
import { createRootRouterSelectionProvider } from './adapters/rootRouter.ts';
import { createActivityReporter } from './activity.ts';
import { runConnectedTurn, ConnectedRequestError } from './connected.ts';

export type CliIo = {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  env: Record<string, string | undefined>;
  /** Entrada para `chat` (en tests); por defecto, stdin. */
  input?: AsyncIterable<string>;
};

function defaultIo(): CliIo {
  return {
    stdout: (text) => process.stdout.write(`${text}\n`),
    stderr: (text) => process.stderr.write(`${text}\n`),
    env: process.env as Record<string, string | undefined>,
  };
}

function flag(argv: string[], name: string): string | null {
  const index = argv.indexOf(name);
  return index >= 0 && index + 1 < argv.length ? argv[index + 1] : null;
}

function hasFlag(argv: string[], name: string): boolean {
  return argv.includes(name);
}

function staticModel(): ModelPort {
  return {
    async call(request) {
      const lastUser = [...request.messages].reverse().find((message) => message.role === 'user');
      return {
        text: `[fake] ${lastUser?.content ?? ''}`.trim(),
        toolCalls: [],
        finishReason: 'stop',
        usage: { promptTokens: 20, completionTokens: 5 },
      };
    },
    capabilities() {
      return {
        nativeTools: false,
        parallelTools: false,
        strictToolSchemas: false,
        jsonSchemaResponse: false,
        toolResultRole: 'none',
        maxContextTokens: 8_000,
        supportsStreaming: false,
        supportsPromptCache: false,
      };
    },
  };
}

export function resolveModel(
  argv: string[],
  env: CliIo['env'],
): { model: ModelPort; label: string; modelId: string; provider: string } | null {
  if (hasFlag(argv, '--fake') || env.AVRIL_FAKE === '1') {
    return { model: staticModel(), label: 'fake', modelId: 'fake', provider: 'fake' };
  }
  const baseUrl = env.AVRIL_MODEL_BASE_URL ?? env.INFERENCE_BASE_URL;
  const apiKey = env.AVRIL_MODEL_API_KEY ?? env.NVIDIA_API_KEY ?? env.INFERENCE_API_KEY;
  const modelName = env.AVRIL_MODEL ?? env.INFERENCE_MODEL;
  if (!baseUrl || !apiKey || !modelName) return null;
  const timeoutValue = Number(flag(argv, '--inference-timeout-ms') ?? env.AVRIL_INFERENCE_TIMEOUT_MS ?? 60_000);
  const timeoutMs = Number.isFinite(timeoutValue) && timeoutValue >= 1_000 ? timeoutValue : 60_000;
  let provider = 'configured';
  try {
    const host = new URL(baseUrl).hostname;
    provider = host.includes('nvidia') ? 'nvidia' : host.includes('venice') ? 'venice' : host;
  } catch {
    provider = 'configured';
  }
  return {
    model: createOpenAICompatibleModel({ baseUrl, apiKey, pricing: pricingFromEnv(env), timeoutMs }),
    label: `${modelName} @ ${baseUrl}`,
    modelId: modelName,
    provider,
  };
}

export function turnTimeoutMs(argv: string[], env: CliIo['env']): number {
  const value = Number(flag(argv, '--timeout-ms') ?? env.AVRIL_TURN_TIMEOUT_MS ?? 120_000);
  return Number.isFinite(value) && value >= 1_000 ? value : 120_000;
}

type ConnectedSettings = {
  apiUrl: string;
  token: string;
  wallet: string;
  organizationId: string;
  sessionId: string;
  agentKey?: string;
};

function connectedBackend(argv: string[], env: CliIo['env']): boolean {
  const backend = (flag(argv, '--backend') ?? env.AVRIL_BACKEND ?? 'local').toLowerCase();
  return backend === 'convex' || backend === 'dashboard' || backend === 'connected';
}

function resolveConnectedSettings(
  argv: string[],
  env: CliIo['env'],
  requireSession = true,
): { ok: true; settings: ConnectedSettings } | { ok: false; error: string } {
  const apiUrl = (flag(argv, '--api-url') ?? env.AVRIL_API_URL ?? env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
  const token = flag(argv, '--token') ?? env.AVRIL_DASHBOARD_TOKEN ?? env.DASHBOARD_APP_TOKEN;
  const wallet = flag(argv, '--wallet') ?? env.AVRIL_WALLET;
  const organizationId = flag(argv, '--org') ?? env.AVRIL_ORG;
  const sessionId = flag(argv, '--session');
  const agentKey = flag(argv, '--agent') ?? undefined;
  if (!token) return { ok: false, error: 'Falta token del Dashboard (--token o DASHBOARD_APP_TOKEN).' };
  if (!wallet) return { ok: false, error: 'Falta wallet autorizada (--wallet o AVRIL_WALLET).' };
  if (!organizationId) return { ok: false, error: 'Falta organización (--org). Usa: avril orgs.' };
  if (requireSession && !sessionId) return { ok: false, error: 'Falta sesión (--session). Usa: avril sessions --org <id>.' };
  return {
    ok: true,
    settings: {
      apiUrl,
      token,
      wallet,
      organizationId,
      sessionId: sessionId ?? '',
      agentKey,
    },
  };
}

function activityFromEvent(
  activity: ReturnType<typeof createActivityReporter>,
  event: unknown,
  fallback: { provider: string; model: string },
): void {
  const value = event as {
    type?: string;
    estimatedPromptTokens?: number;
    messageCount?: number;
    toolCount?: number;
    memoryItems?: number;
    provider?: string;
    model?: string;
    promptTokens?: number;
    completionTokens?: number;
    toolCalls?: number;
    tool?: string;
    ok?: boolean;
  };
  if (value.type === 'context.assembled') {
    activity.context({
      estimatedPromptTokens: value.estimatedPromptTokens ?? 0,
      memoryItems: value.memoryItems,
      messageCount: value.messageCount ?? 0,
      toolCount: value.toolCount ?? 0,
    });
  } else if (value.type === 'model.request') {
    activity.modelStart({
      provider: value.provider ?? fallback.provider,
      model: value.model ?? fallback.model,
    });
  } else if (value.type === 'model.response') {
    activity.modelEnd({
      promptTokens: value.promptTokens ?? 0,
      completionTokens: value.completionTokens ?? 0,
      toolCalls: value.toolCalls ?? 0,
    });
  } else if (value.type === 'tool.completed') {
    activity.tool({ tool: value.tool ?? 'tool', ok: Boolean(value.ok) });
  }
}

async function executeConnectedTurn(args: {
  settings: ConnectedSettings;
  message: string;
  tools?: string[];
  argv: string[];
  out: CliIo;
  activity: ReturnType<typeof createActivityReporter>;
}): Promise<{ code: number; stopReason?: string }> {
  const { settings, message, tools, argv, out, activity } = args;
  const wallMs = turnTimeoutMs(argv, out.env);
  const controller = new AbortController();
  let timedOut = false;
  let interrupted = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, wallMs);
  const onSigint = () => {
    interrupted = true;
    controller.abort();
  };
  process.once('SIGINT', onSigint);
  const startedAt = Date.now();
  try {
    const outcome = await runConnectedTurn(
      { ...settings, message, tools, stream: true },
      {
        signal: controller.signal,
        onEvent: (event) => activityFromEvent(activity, event, { provider: 'dashboard', model: 'dashboard' }),
      },
    );
    if (!outcome.ok) {
      activity.fail({ code: outcome.code, message: outcome.error });
      out.stderr(`turno fallido: ${outcome.code} ${outcome.error}`);
      return { code: outcome.code === 'CANCELLED' ? 130 : 1, stopReason: outcome.code };
    }
    activity.persisted();
    activity.done({
      elapsedMs: Date.now() - startedAt,
      steps: outcome.result.steps,
      inputTokens: outcome.result.inputTokens,
      outputTokens: outcome.result.outputTokens,
      costUsd: outcome.result.costUsd,
    });
    out.stdout(outcome.result.text || `(sin texto · ${outcome.result.stopReason})`);
    out.stdout(
      `turno ${outcome.result.turnId}: ${outcome.result.stopReason} · ${outcome.result.steps} paso(s) · ${outcome.result.inputTokens} tok in / ${outcome.result.outputTokens} tok out · ${((Date.now() - startedAt) / 1000).toFixed(1)}s`,
    );
    if (outcome.result.stopReason === 'timeout') {
      out.stderr(`turno detenido por timeout (${wallMs}ms)`);
      return { code: 130, stopReason: 'timeout' };
    }
    return { code: 0, stopReason: outcome.result.stopReason };
  } catch (error) {
    if (timedOut || interrupted || (error as { name?: string })?.name === 'AbortError') {
      const code = timedOut ? 'TIMEOUT' : 'CANCELLED';
      activity.fail({ code, message: timedOut ? `límite de ${wallMs}ms` : 'Ctrl+C' });
      out.stderr(
        timedOut
          ? `solicitud cancelada por timeout (${wallMs}ms)`
          : 'solicitud cancelada localmente; el turno remoto puede continuar',
      );
      return { code: 130 };
    }
    if (error instanceof ConnectedRequestError) {
      activity.fail({ code: error.code, message: error.message });
      out.stderr(`turno fallido: ${error.code} ${error.message}`);
      return { code: 1 };
    }
    activity.fail({
      code: 'CLI_ERROR',
      message: error instanceof Error ? error.message : String(error),
    });
    out.stderr(error instanceof Error ? error.message : String(error));
    return { code: 1 };
  } finally {
    clearTimeout(timer);
    process.removeListener('SIGINT', onSigint);
    activity.stop();
  }
}

async function runConnectedRun(argv: string[], out: CliIo): Promise<number> {
  const message = flag(argv, '--message') ?? flag(argv, '-m');
  if (!message) {
    out.stderr('Falta --message');
    return 1;
  }
  const resolved = resolveConnectedSettings(argv, out.env);
  if (!resolved.ok) {
    out.stderr(resolved.error);
    return 1;
  }
  const tools = (flag(argv, '--tools') ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
  const activity = createActivityReporter({ write: out.stderr, tty: Boolean(process.stderr.isTTY) });
  const result = await executeConnectedTurn({
    settings: resolved.settings,
    message,
    tools: tools.length ? tools : undefined,
    argv,
    out,
    activity,
  });
  return result.code;
}

async function runConnectedChat(argv: string[], out: CliIo): Promise<number> {
  const resolved = resolveConnectedSettings(argv, out.env);
  if (!resolved.ok) {
    out.stderr(resolved.error);
    return 1;
  }
  const tools = (flag(argv, '--tools') ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
  const activity = createActivityReporter({
    write: out.stderr,
    tty: Boolean(process.stderr.isTTY) && !out.input,
  });
  const lines =
    out.input ??
    readline.createInterface({ input: process.stdin, output: process.stdout, terminal: false });
  out.stdout(
    `avril chat (Dashboard) · org ${resolved.settings.organizationId} · sesión ${resolved.settings.sessionId}${resolved.settings.agentKey ? ` · agente ${resolved.settings.agentKey}` : ''} · escribe "salir"`,
  );
  for await (const raw of lines) {
    const text = String(raw ?? '').trim();
    if (!text) continue;
    if (text === 'salir' || text === 'exit') break;
    const result = await executeConnectedTurn({
      settings: resolved.settings,
      message: text,
      tools: tools.length ? tools : undefined,
      argv,
      out,
      activity,
    });
    if (result.code === 1) return 1;
  }
  return 0;
}

export async function runCli(argv: string[], io: Partial<CliIo> = {}): Promise<number> {
  const out = { ...defaultIo(), ...io };
  const command = argv[0] ?? 'help';
  const profile = resolveProfile(out.env);

  if (command === 'help' || command === '--help' || command === '-h') {
    out.stdout(
      [
        'avril — Avril Harness CLI',
        '  run --message "..." [--fake] [--org id] [--session id] [--agent key] [--tools echo,now] [--timeout-ms 120000] [--inference-timeout-ms 60000]',
        '      [--backend local|convex] [--api-url URL] [--wallet 0x...] [--token TOKEN]',
        '  serve [--port 8787] [--fake]   (API /v1)',
        '  chat [--fake] [--session id] [--timeout-ms 120000] [--backend local|convex]   (REPL)',
        '  orgs [--wallet 0x...]',
        '  sessions --org id [--wallet 0x...] [--limit 20] | --new --name "..." [--purpose "..."]',
        '  agents --org id --session id [--wallet 0x...]',
        '  replay --trace <archivo.jsonl>',
        '  process create <objetivo> | fact <id> | asof <id> | tick <id> | get <id>',
        '  parity --a <viejo.jsonl> --b <nuevo.jsonl>',
        '  daemon [--interval 1000] [--fake]   (cola local)',
        '  doctor',
        '  help',
        '',
        'Variables: AVRIL_HOME (estado local), AVRIL_MODEL_BASE_URL|INFERENCE_BASE_URL, AVRIL_MODEL_API_KEY|INFERENCE_API_KEY, AVRIL_MODEL|INFERENCE_MODEL',
      ].join('\n'),
    );
    return 0;
  }

  const home = out.env.AVRIL_HOME ?? path.join(homedir(), '.avril');
  const storePath = path.join(home, 'state.json');

  if (command === 'doctor') {
    const resolved = resolveModel(argv, out.env);
    out.stdout(
      [
        'avril doctor',
        `  perfil: ${profile.name} (storage: ${profile.storage}, rootrouter: ${profile.rootrouter ? 'on' : 'off'})`,
        `  node: ${process.version}`,
        `  home: ${home}`,
        `  store: ${storePath}`,
        `  model: ${resolved ? resolved.label : 'no configurado (usa --fake o variables)'}`,
        `  tools: ${createBuiltinTools().names.join(', ')}`,
        `  store: ${existsSync(storePath) ? 'ok' : 'sin estado (se creará)'}`,
        `  queue: ${existsSync(path.join(home, 'queue.json')) ? 'ok' : 'sin cola'}`,
        `  provenance: ${existsSync(path.join(home, 'provenance.json')) ? 'ok' : 'sin provenance'}`,
        `  artifacts: ${existsSync(path.join(home, 'artifacts.json')) ? 'ok' : 'sin artefactos'}`,
        `  heartbeat: ${existsSync(path.join(home, 'daemon-heartbeat.json')) ? 'ok' : 'sin daemon'}`,
        `  rootrouter: ${rootRouterAvailable() ? 'sdk instalado' : 'no instalado (degradado)'}`,
      ].join('\n'),
    );
    return 0;
  }

  if (command === 'parity') {
    const fileA = flag(argv, '--a');
    const fileB = flag(argv, '--b');
    if (!fileA || !fileB) {
      out.stderr('Falta --a y --b con dos trazas JSONL');
      return 1;
    }
    const [rawA, rawB] = await Promise.all([
      readFile(fileA, 'utf8').catch(() => null),
      readFile(fileB, 'utf8').catch(() => null),
    ]);
    if (rawA === null || rawB === null) {
      out.stderr('No se pudo leer alguna de las trazas');
      return 1;
    }
    const report = compareTraces(parseTraceJsonl(rawA), parseTraceJsonl(rawB));
    out.stdout(JSON.stringify(report, null, 2));
    return report.ok ? 0 : 1;
  }

  if (command === 'orgs' || command === 'sessions' || command === 'agents') {
    const wallet = flag(argv, '--wallet') ?? out.env.AVRIL_WALLET;
    if (!wallet) {
      out.stderr('Falta wallet (--wallet o AVRIL_WALLET).');
      return 1;
    }
    let organizations: Array<{ organizationId: string; name: string; role: string }> = [];
    try {
      const mod = await import('../../../src/lib/organizationsServer.ts');
      organizations = await mod.listMyOrganizations(wallet);
    } catch (error) {
      out.stderr(`No se pudieron leer las organizaciones: ${error instanceof Error ? error.message : String(error)}`);
      return 1;
    }
    if (command === 'orgs') {
      if (organizations.length === 0) {
        out.stderr('La wallet no pertenece a ninguna organización.');
        return 1;
      }
      out.stdout('organizationId\trole\tname');
      for (const row of organizations) out.stdout(`${row.organizationId}\t${row.role}\t${row.name}`);
      return 0;
    }
    const orgId = flag(argv, '--org') ?? out.env.AVRIL_ORG;
    if (!orgId) {
      out.stderr('Falta --org. Usa: avril orgs.');
      return 1;
    }
    if (!organizations.some((row) => row.organizationId === orgId)) {
      out.stderr('La organización no está autorizada para esta wallet.');
      return 1;
    }
    if (command === 'sessions') {
      if (hasFlag(argv, '--new')) {
        const membership = organizations.find((row) => row.organizationId === orgId);
        if (membership?.role === 'viewer') {
          out.stderr('El rol viewer no permite crear sesiones.');
          return 1;
        }
        const name = (flag(argv, '--name') ?? '').trim();
        if (name.length < 2) {
          out.stderr('Falta --name con al menos 2 caracteres.');
          return 1;
        }
        try {
          const cs = await import('../../../src/lib/convexServer.ts');
          const created = await cs.createSessionFromScratch({
            organizationId: orgId,
            actorAddress: wallet,
            name,
            purpose: flag(argv, '--purpose') ?? undefined,
          });
          out.stdout(
            `sesión creada: ${created.sessionId} · chat: ${created.chatId} · agente: ${(created as { orchestratorAgentKey?: string }).orchestratorAgentKey ?? 'swarm-strategy'}`,
          );
          return 0;
        } catch (error) {
          out.stderr(`No se pudo crear la sesión: ${error instanceof Error ? error.message : String(error)}`);
          return 1;
        }
      }
      try {
        const cs = await import('../../../src/lib/convexServer.ts');
        const sessions = await cs.listOrchestrationSessions({
          organizationId: orgId,
          limit: Number(flag(argv, '--limit') ?? 20),
        });
        out.stdout('sessionId\tstatus\torchestrator\tchatId\tcompany');
        for (const session of sessions) {
          out.stdout(
            `${session._id}\t${session.status}\t${session.orchestratorAgentKey ?? '-'}\t${session.chatId}\t${session.companyName ?? session.chatTitle ?? ''}`,
          );
        }
        return 0;
      } catch (error) {
        out.stderr(`No se pudieron leer las sesiones: ${error instanceof Error ? error.message : String(error)}`);
        return 1;
      }
    }
    const sessionId = flag(argv, '--session');
    if (!sessionId) {
      out.stderr('Falta --session. Usa: avril sessions --org <id>.');
      return 1;
    }
    try {
      const cs = await import('../../../src/lib/convexServer.ts');
      const session = await cs.getOrchestrationSession({ sessionId });
      if (!session || String(session.organizationId) !== orgId) {
        out.stderr('La sesión no pertenece a la organización indicada o no existe.');
        return 1;
      }
      const agents = await cs.listOrchestrationAgents({ sessionId });
      out.stdout('agentKey\trole\tstatus\tname');
      for (const agent of agents) {
        out.stdout(`${agent.agentKey}\t${agent.role ?? '-'}\t${agent.status ?? '-'}\t${agent.name ?? ''}`);
      }
      return 0;
    } catch (error) {
      out.stderr(`No se pudieron leer los agentes: ${error instanceof Error ? error.message : String(error)}`);
      return 1;
    }
  }

  if (command === 'process') {
    const store = await ProcessStore.open(path.join(home, 'processes.json'));
    const sub = argv[1] ?? 'help';
    if (sub === 'create') {
      const objective = argv.slice(2).filter((arg) => !arg.startsWith('--')).join(' ') || flag(argv, '--objective');
      if (!objective) {
        out.stderr('Falta el objetivo del proceso');
        return 1;
      }
      const record = await store.create({
        organizationId: flag(argv, '--org') ?? 'local',
        objective,
        owner: flag(argv, '--owner') ?? `cli:${envUser(out.env)}`,
      });
      out.stdout(JSON.stringify(record));
      return 0;
    }
    const processId = argv[2];
    if (!processId) {
      out.stderr('Falta el id del proceso');
      return 1;
    }
    if (sub === 'get') {
      const record = store.get(processId);
      if (!record) {
        out.stderr('Proceso inexistente');
        return 1;
      }
      out.stdout(JSON.stringify(record));
      return 0;
    }
    if (sub === 'fact') {
      const rawValue = flag(argv, '--value') ?? '';
      let value: unknown = rawValue;
      try {
        value = JSON.parse(rawValue);
      } catch {
        // se conserva como string
      }
      const fact = await store.recordFact(processId, {
        entity: flag(argv, '--entity') ?? 'entity',
        attribute: flag(argv, '--attribute') ?? 'attribute',
        value,
        validFrom: flag(argv, '--valid-from') ?? new Date().toISOString(),
        source: flag(argv, '--source') ?? 'cli',
        authority: (flag(argv, '--authority') as any) ?? 'user',
        confidence: (flag(argv, '--confidence') as any) ?? 'confirmed',
      });
      out.stdout(JSON.stringify(fact));
      return 0;
    }
    if (sub === 'asof') {
      const at = flag(argv, '--at') ?? new Date().toISOString();
      const tx = flag(argv, '--tx') ?? undefined;
      out.stdout(JSON.stringify({ facts: store.factsAsOf(processId, at, tx) }));
      return 0;
    }
    if (sub === 'tick') {
      out.stdout(JSON.stringify(store.tick(processId, Date.now())));
      return 0;
    }
    out.stderr(`Subcomando de proceso desconocido: ${sub}`);
    return 1;
  }

  if (command === 'chat') {
    if (connectedBackend(argv, out.env)) return runConnectedChat(argv, out);
    const resolved = resolveModel(argv, out.env);
    if (!resolved) {
      out.stderr('Modelo no configurado. Usa --fake o define AVRIL_MODEL_* / INFERENCE_*.');
      return 1;
    }
    const store = await JsonStore.open(storePath);
    const artifacts = await JsonArtifactStore.open(path.join(home, 'artifacts.json'));
    const tools = createBuiltinTools(artifacts);
    const provenance = await JsonProvenanceStore.open(path.join(home, 'provenance.json'));
    const metacognition = await MetacognitionStore.open(path.join(home, 'metacognition.json'));
    const audit = await JsonAuditStore.open(path.join(home, 'audit.json'));
    const telemetry = await JsonlTelemetry.open(path.join(home, 'telemetry.jsonl'));
    const contextEngine = createSelectionContextEngine();
    const contextSelection = createRootRouterSelectionProvider();
    const session = flag(argv, '--session') ?? 'chat';
    const agent = flag(argv, '--agent') ?? 'assistant';
    const org = flag(argv, '--org') ?? 'local';
    const activity = createActivityReporter({
      write: out.stderr,
      tty: Boolean(process.stderr.isTTY) && !out.input,
    });
    const lines =
      out.input ??
      readline.createInterface({ input: process.stdin, output: process.stdout, terminal: false });
    out.stdout('avril chat · escribe "salir" para terminar');
    let index = 0;
    for await (const raw of lines) {
      const text = String(raw ?? '').trim();
      if (!text) continue;
      if (text === 'salir' || text === 'exit') break;
      index += 1;
      const turnId = `chat_${Date.now().toString(36)}_${index}`;
      const wallMs = turnTimeoutMs(argv, out.env);
      const controller = new AbortController();
      let timedOut = false;
      let interrupted = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, wallMs);
      const onSigint = () => {
        interrupted = true;
        controller.abort();
      };
      process.once('SIGINT', onSigint);
      const startedAt = Date.now();
      try {
        for await (const event of runTurn(
          {
            turnId,
            scope: { organizationId: org, sessionId: session, agentKey: agent },
            actor: { id: `cli:${envUser(out.env)}`, kind: 'human' },
            agentKey: agent,
            input: { kind: 'message', text },
            budget: { turnInputBudgetTokens: 48_000 },
            idempotencyKey: turnId,
            mode: 'operation',
            model: { provider: resolved.provider, model: resolved.modelId },
            tools: ['echo', 'now', 'read_artifact'],
            maxWallMs: wallMs,
            signal: controller.signal,
          },
          { store, model: resolved.model, tools, provenance, artifacts, metacognition, telemetry, audit, contextEngine, contextSelection },
        )) {
          if (event.type === 'context.assembled') {
            activity.context(event);
          } else if (event.type === 'model.request') {
            activity.modelStart({ provider: resolved.provider, model: resolved.modelId });
          } else if (event.type === 'model.response') {
            activity.modelEnd(event);
          } else if (event.type === 'tool.completed') {
            activity.tool(event);
          } else if (event.type === 'turn.completed') {
            activity.persisted();
            activity.done({
              elapsedMs: Date.now() - startedAt,
              steps: event.result.steps,
              inputTokens: event.result.inputTokens,
              outputTokens: event.result.outputTokens,
              costUsd: event.result.costUsd,
            });
            out.stdout(event.result.text || `(sin texto · ${event.result.stopReason})`);
            if (event.result.stopReason === 'timeout') {
              timedOut = true;
              out.stderr(`turno detenido por timeout (${wallMs}ms); escribe otra instrucción`);
            }
          } else if (event.type === 'turn.failed') {
            if (event.code === 'CANCELLED') {
              activity.fail({
                code: timedOut ? 'TIMEOUT' : 'CANCELLED',
                message: timedOut ? `límite de ${wallMs}ms` : 'Ctrl+C',
              });
              out.stderr(
                timedOut
                  ? `turno cancelado por timeout (${wallMs}ms); escribe otra instrucción`
                  : 'turno cancelado por el usuario; escribe otra instrucción',
              );
            } else {
              activity.fail({ code: event.code, message: event.message });
              out.stderr(`turno fallido: ${event.code} ${event.message}`);
              return 1;
            }
          }
        }
      } finally {
        clearTimeout(timer);
        process.removeListener('SIGINT', onSigint);
        activity.stop();
      }
      if (interrupted) out.stderr('(cancelado con Ctrl+C; el proceso sigue activo)');
    }
    return 0;
  }

  if (command === 'replay') {
    const tracePath = flag(argv, '--trace');
    if (!tracePath) {
      out.stderr('Falta --trace <archivo.jsonl>');
      return 1;
    }
    let raw: string;
    try {
      raw = await readFile(tracePath, 'utf8');
    } catch (error) {
      out.stderr(`No se pudo leer el trace: ${error instanceof Error ? error.message : String(error)}`);
      return 1;
    }
    const events = raw
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        try {
          return JSON.parse(line) as { type?: string; payload?: any };
        } catch {
          return { type: 'invalid' };
        }
      });
    const counts = new Map<string, number>();
    for (const event of events) {
      const type = String(event.type ?? 'unknown');
      counts.set(type, (counts.get(type) ?? 0) + 1);
    }
    const toolCalls = events.filter((event) => event.type === 'tool.completed').length;
    const promptTokens = events.reduce((total, event) => total + Number(event.payload?.usage?.promptTokens ?? 0), 0);
    out.stdout(`replay ${tracePath}: ${events.length} evento(s), ${toolCalls} tool(s), ${promptTokens} tok de prompt`);
    for (const [type, count] of [...counts.entries()].sort()) out.stdout(`  ${type}: ${count}`);
    return 0;
  }

  if (command === 'daemon') {
    const resolved = resolveModel(argv, out.env);
    if (!resolved) {
      out.stderr('Modelo no configurado. Usa --fake o define AVRIL_MODEL_* / INFERENCE_*.');
      return 1;
    }
    const store = await JsonStore.open(storePath);
    const provenance = await JsonProvenanceStore.open(path.join(home, 'provenance.json'));
    const artifacts = await JsonArtifactStore.open(path.join(home, 'artifacts.json'));
    const metacognition = await MetacognitionStore.open(path.join(home, 'metacognition.json'));
    const audit = await JsonAuditStore.open(path.join(home, 'audit.json'));
    const telemetry = await JsonlTelemetry.open(path.join(home, 'telemetry.jsonl'));
    const contextEngine = createSelectionContextEngine();
    const contextSelection = createRootRouterSelectionProvider();
    const queue = await FileQueue.open(path.join(home, 'queue.json'));
    const scheduler = await Scheduler.open(path.join(home, 'schedule.json'));
    const tools = createBuiltinTools(artifacts);
    const interval = Math.max(200, Number(flag(argv, '--interval') ?? profile.daemon.intervalMs));
    const workerId = `daemon_${process.pid}`;
    out.stdout(`avril daemon · cola ${path.join(home, 'queue.json')} · interval ${interval}ms`);
    let running = true;
    process.once('SIGINT', () => {
      running = false;
    });
    process.once('SIGTERM', () => {
      running = false;
    });
    while (running) {
      await scheduler.tick(Date.now(), queue);
      const items = await queue.list();
      await writeHeartbeat(path.join(home, 'daemon-heartbeat.json'), {
        workerId,
        at: new Date().toISOString(),
        queue: {
          queued: items.filter((item) => item.status === 'queued').length,
          running: items.filter((item) => item.status === 'running').length,
          failed: items.filter((item) => item.status === 'failed').length,
          completed: items.filter((item) => item.status === 'completed').length,
        },
        updatedAt: Date.now(),
      });
      await runDaemonOnce({
        queue,
        workerId,
        leaseMs: profile.daemon.leaseMs,
        handler: async (item) => {
          const payload = item.payload;
          for await (const event of runTurn(
            {
              turnId: payload.turnId,
              scope: {
                organizationId: payload.organizationId,
                sessionId: payload.sessionId,
                agentKey: payload.agentKey,
              },
              actor: { id: payload.actorId ?? 'daemon:local', kind: 'service', role: payload.actorRole },
              agentKey: payload.agentKey,
              input: { kind: 'message', text: payload.message },
              budget: { turnInputBudgetTokens: 48_000 },
              idempotencyKey: payload.turnId,
              mode: 'operation',
              model: { provider: 'configured', model: resolved.modelId },
              tools: payload.tools ?? [],
              maxSteps: payload.maxSteps,
            },
            {
              store,
              model: resolved.model,
              tools,
              telemetry,
              provenance,
              artifacts,
              metacognition,
              audit,
              contextEngine,
              contextSelection,
            },
          )) {
            if (event.type === 'turn.failed') throw new Error(`${event.code}: ${event.message}`);
          }
        },
      });
      await new Promise((resolve) => setTimeout(resolve, interval));
    }
    return 0;
  }

  if (command === 'serve') {
    const resolved = resolveModel(argv, out.env);
    if (!resolved) {
      out.stderr('Modelo no configurado. Usa --fake o define AVRIL_MODEL_* / INFERENCE_*.');
      return 1;
    }
    const port = Number(flag(argv, '--port') ?? profile.api.port);
    const store = await JsonStore.open(storePath);
    const artifacts = await JsonArtifactStore.open(path.join(home, 'artifacts.json'));
    const server = createHarnessServer({
      store,
      model: resolved.model,
      tools: createBuiltinTools(artifacts),
      provenance: await JsonProvenanceStore.open(path.join(home, 'provenance.json')),
      audit: await JsonAuditStore.open(path.join(home, 'audit.json')),
      telemetry: await JsonlTelemetry.open(path.join(home, 'telemetry.jsonl')),
      contextEngine: createSelectionContextEngine(),
      contextSelection: createRootRouterSelectionProvider(),
      token: out.env[profile.api.tokenEnv] ?? null,
    });
    await new Promise<void>((resolve) => server.listen(port, profile.api.host, () => resolve()));
    out.stdout(`avril harness API en http://${profile.api.host}:${port} (perfil: ${profile.name}, modelo: ${resolved.label})`);
    return new Promise<number>((resolve) => {
      const stop = () => server.close(() => resolve(0));
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
    });
  }

  if (command !== 'run') {
    out.stderr(`Comando desconocido: ${command}`);
    return 1;
  }
  if (connectedBackend(argv, out.env)) return runConnectedRun(argv, out);

  const message = flag(argv, '--message') ?? flag(argv, '-m');
  if (!message) {
    out.stderr('Falta --message');
    return 1;
  }
  const resolved = resolveModel(argv, out.env);
  if (!resolved) {
    out.stderr('Modelo no configurado. Usa --fake o define AVRIL_MODEL_* / INFERENCE_*.');
    return 1;
  }

  const org = flag(argv, '--org') ?? 'local';
  const session = flag(argv, '--session') ?? 'default';
  const agent = flag(argv, '--agent') ?? 'assistant';
  const tools = (flag(argv, '--tools') ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);

  const store = await JsonStore.open(storePath);
  const artifacts = await JsonArtifactStore.open(path.join(home, 'artifacts.json'));
  const metacognition = await MetacognitionStore.open(path.join(home, 'metacognition.json'));
  const audit = await JsonAuditStore.open(path.join(home, 'audit.json'));
  const telemetry = await JsonlTelemetry.open(path.join(home, 'telemetry.jsonl'));
  const contextEngine = createSelectionContextEngine();
  const contextSelection = createRootRouterSelectionProvider();
  const toolPort = createBuiltinTools(artifacts);
  const scope = { organizationId: org, sessionId: session, agentKey: agent };
  const turnId = `cli_${Date.now().toString(36)}`;
  const wallMs = turnTimeoutMs(argv, out.env);
  const controller = new AbortController();
  let timedOut = false;
  let interrupted = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, wallMs);
  const onSigint = () => {
    interrupted = true;
    controller.abort();
  };
  process.once('SIGINT', onSigint);
  const startedAt = Date.now();
  const activity = createActivityReporter({ write: out.stderr, tty: Boolean(process.stderr.isTTY) });
  const turn: TurnCommand = {
    turnId,
    scope,
    actor: { id: `cli:${envUser(out.env)}`, kind: 'human' },
    agentKey: agent,
    input: { kind: 'message', text: message },
    budget: { turnInputBudgetTokens: 48_000 },
    idempotencyKey: `${session}:${turnId}`,
    mode: 'operation',
    model: { provider: resolved.provider, model: resolved.modelId },
    tools,
    maxWallMs: wallMs,
    signal: controller.signal,
  };

  try {
    for await (const event of runTurn(turn, {
      store,
      model: resolved.model,
      tools: toolPort,
      telemetry,
      provenance: await JsonProvenanceStore.open(path.join(home, 'provenance.json')),
      artifacts,
      metacognition,
      audit,
      contextEngine,
      contextSelection,
    })) {
      if (event.type === 'context.assembled') {
        activity.context(event);
      } else if (event.type === 'model.request') {
        activity.modelStart({ provider: resolved.provider, model: resolved.modelId });
      } else if (event.type === 'model.response') {
        activity.modelEnd(event);
      } else if (event.type === 'tool.completed') {
        activity.tool(event);
      } else if (event.type === 'turn.completed') {
        activity.persisted();
        activity.done({
          elapsedMs: Date.now() - startedAt,
          steps: event.result.steps,
          inputTokens: event.result.inputTokens,
          outputTokens: event.result.outputTokens,
          costUsd: event.result.costUsd,
        });
        out.stdout(event.result.text || `(sin texto · ${event.result.stopReason})`);
        out.stdout(
          `turno ${event.result.turnId}: ${event.result.stopReason} · ${event.result.steps} paso(s) · ${event.result.inputTokens} tok in / ${event.result.outputTokens} tok out · ${((Date.now() - startedAt) / 1000).toFixed(1)}s`,
        );
        if (event.result.stopReason === 'timeout') {
          timedOut = true;
          out.stderr(`turno detenido por timeout (${wallMs}ms)`);
        }
      } else if (event.type === 'turn.failed') {
        if (event.code === 'CANCELLED') {
          activity.fail({
            code: timedOut ? 'TIMEOUT' : 'CANCELLED',
            message: timedOut ? `límite de ${wallMs}ms` : 'Ctrl+C',
          });
          out.stderr(
            timedOut
              ? `turno cancelado por timeout (${wallMs}ms)`
              : 'turno cancelado por el usuario',
          );
          return 130;
        }
        activity.fail({ code: event.code, message: event.message });
        out.stderr(`turno fallido: ${event.code} ${event.message}`);
        return 1;
      }
    }
  } catch (error) {
    activity.fail({
      code: 'CLI_ERROR',
      message: error instanceof Error ? error.message : String(error),
    });
    out.stderr(error instanceof Error ? error.message : String(error));
    return 1;
  } finally {
    clearTimeout(timer);
    process.removeListener('SIGINT', onSigint);
    activity.stop();
  }
  if (interrupted) out.stderr('(cancelado con Ctrl+C)');
  if (timedOut) return 130;
  return 0;
}

function rootRouterAvailable(): boolean {
  try {
    createRequire(import.meta.url).resolve('rootrouter');
    return true;
  } catch {
    return false;
  }
}

function envUser(env: CliIo['env']): string {
  return env.USER ?? env.LOGNAME ?? 'local';
}


/**
 * Entrypoint: solo se ejecuta si este archivo es el módulo principal.
 * Importar `runCli` desde tests no dispara la CLI.
 */
function isEntryPoint(): boolean {
  const argv1 = process.argv[1];
  if (!argv1) return false;
  try {
    return realpathSync(argv1) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  // Cargar configuración local (no versionada) para que el CLI use el proveedor
  // configurado sin exportar variables en cada terminal.
  try {
    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
    process.loadEnvFile(path.join(repoRoot, '.env.local'));
  } catch {
    // Sin .env.local: se usan las variables del entorno.
  }
  runCli(process.argv.slice(2))
    .then((code) => {
      if (code !== 0) process.exitCode = code;
    })
    .catch((error) => {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    });
}
