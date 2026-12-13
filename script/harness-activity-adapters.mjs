/** Registro único de actividades -> ejecutor real. Originales + adicionales. */
import { compactSearchResults, connectMcp, extractTextItems } from '../src/lib/mcpClient.ts';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { FetchBlockedError, fetchPublicUrl } from '../src/lib/webFetch.ts';
import { AdapterBlockedError } from './harness-adapters.mjs';
import { buildOAuthMcpHeaders, detectGatewayApprovalRequired, getOAuthAccessToken } from '../src/lib/oauth/runtime.ts';
import { sanitizeGoogleWorkspaceResult } from '../src/lib/googleWorkspaceResult.ts';
import { projectExtensionResult } from './extension-result-projections.mjs';
import { buildGatewayHeaders, getGatewayServiceToken } from '../src/lib/gateway/digitalOceanGateway.ts';
import { MonidBlocked, runMonidTool } from '../src/lib/monid.ts';
import { ResearchBlocked, executeActivity } from '../harness/research/index.mjs';
import { runB2B, runMarketing, runProspecting, runSupport } from './harness-adapters.mjs';
import { runDiscoverProspects } from './harness-prospects-adapter.mjs';
import { resolveExtensionCredential, buildCredentialHeaders } from '../convex/lib/extensionCredentials.ts';
import { getStdioServer, isStdioServerAllowed } from '../convex/lib/extensionServers.ts';
import { callStdioMcpTool } from '../src/lib/mcpStdioClient.ts';
import { artifactPreviewForMime, normalizeArtifactEntries } from '../convex/lib/extensionArtifacts.ts';
import {
  runOriginalB2B,
  runOriginalMarketing,
  runOriginalProspecting,
  runOriginalSupport,
} from './harness-original-adapters.mjs';

export const ACTIVITY_ADAPTERS = {
  // Originales (código vendorizado de los estudiantes)
  github_discovery_original: runOriginalProspecting,
  b2b_intake_original: runOriginalB2B,
  support_ticket_triage: runOriginalSupport,
  marketing_campaign: runOriginalMarketing,
  // Adicionales (capacidades que ya funcionaban en el Dashboard)
  github_discovery: runProspecting,
  discover_prospects: runDiscoverProspects,
  account_qualification: runB2B,
  site_audit: runMarketing,
  incident_triage: runSupport,
  // Actividad del sistema: invocación de una capacidad asignada (P3).
  extension_invoke: runExtensionInvocation,
  agent_delegate_turn: runAgentDelegation,
  // Research (Avril-Research-Harness v0.2, cinco fases ordenadas)
  research_plan: (input, ctx) => runResearchPhase(input, ctx, 'research_plan'),
  research_evidence: (input, ctx) => runResearchPhase(input, ctx, 'research_evidence'),
  research_analysis: (input, ctx) => runResearchPhase(input, ctx, 'research_analysis'),
  research_review: (input, ctx) => runResearchPhase(input, ctx, 'research_review'),
  research_recommendation: (input, ctx) => runResearchPhase(input, ctx, 'research_recommendation'),
};

const EXTENSION_MAX_ITEMS = 5;

function parseExtensionJson(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Localiza `artifact`/`artifacts` en el resultado estructurado o en el texto JSON. */
function findArtifactPayload(called) {
  const structured = called?.data?.structured;
  if (structured && typeof structured === 'object' && !Array.isArray(structured)) {
    if (structured.artifacts !== undefined) return { kind: 'structured', value: structured.artifacts };
    if (structured.artifact !== undefined) return { kind: 'structured', value: structured.artifact };
  }
  const parsed = parseExtensionJson(called?.data?.text);
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    if (parsed.artifacts !== undefined) return { kind: 'text', value: parsed.artifacts, parsed };
    if (parsed.artifact !== undefined) return { kind: 'text', value: parsed.artifact, parsed };
  }
  return null;
}

/**
 * V3 — registra un trabajo asíncrono y elimina URLs internas del resultado.
 * El modelo solo ve `jobId` (y el `queue_id` opaco del proveedor).
 */
async function processAsyncJobResult({ called, plan, toolId, input, ctx, jobContext }) {
  const structured = called?.data?.structured;
  const parsed = parseExtensionJson(called?.data?.text);
  const payload =
    structured && typeof structured === 'object' && !Array.isArray(structured)
      ? structured
      : parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? parsed
        : null;
  if (!payload) return null;

  // URL temporal del proveedor: nunca sale hacia el modelo ni la actividad.
  const providerDownloadUrl =
    typeof payload.download_url === 'string'
      ? payload.download_url
      : typeof payload.downloadUrl === 'string'
        ? payload.downloadUrl
        : undefined;
  const providerJobId =
    typeof payload.queue_id === 'string'
      ? payload.queue_id
      : typeof payload.job_id === 'string'
        ? payload.job_id
        : undefined;
  const model =
    typeof payload.model === 'string'
      ? payload.model
      : typeof payload.request_echo?.model === 'string'
        ? payload.request_echo.model
        : typeof input?.args?.model === 'string'
          ? input.args.model
          : undefined;

  let jobId = jobContext?.jobId ?? null;
  if (!jobContext && providerJobId && model && ctx?.convex && ctx?.anyApi) {
    if (ctx.organizationId && ctx.sessionId && ctx.agentKey) {
      const created = await ctx.convex.mutation(
        ctx.anyApi.extensionJobs.registerExtensionJobServer,
        {
          serverSecret: ctx.serverSecret,
          organizationId: ctx.organizationId,
          sessionId: ctx.sessionId,
          agentKey: ctx.agentKey,
          extensionKey: String(plan.extensionKey ?? ''),
          toolId,
          providerJobId,
          model,
          ...(providerDownloadUrl ? { downloadUrl: providerDownloadUrl } : {}),
          ...(ctx.activityId ? { activityId: ctx.activityId } : {}),
        },
      );
      jobId = created.jobId;
    }
  }

  if (jobContext) {
    const status = String(payload.status ?? '').toUpperCase();
    const nextStatus =
      status === 'COMPLETED' || payload.download_url ? 'completed' : status === 'FAILED' ? 'failed' : 'processing';
    try {
      await ctx.convex.mutation(ctx.anyApi.extensionJobs.updateExtensionJobStatusServer, {
        serverSecret: ctx.serverSecret,
        jobId: jobContext.jobId,
        status: nextStatus,
        ...(nextStatus === 'failed' && typeof payload.error === 'string'
          ? { error: payload.error }
          : {}),
      });
    } catch {
      // El estado del job no debe romper la recuperación.
    }
  }

  const clean = { ...payload };
  delete clean.download_url;
  delete clean.downloadUrl;
  if (jobId) {
    clean.jobId = jobId;
    clean.jobStatus = clean.status ?? 'queued';
  }

  let nextStructured = called?.data?.structured ?? null;
  let nextText = called?.data?.text;
  if (nextStructured && typeof nextStructured === 'object' && !Array.isArray(nextStructured)) {
    nextStructured = clean;
  }
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    nextText = JSON.stringify(clean);
  }
  return { structured: nextStructured, text: nextText };
}

/**
 * Sube los binarios a Convex Storage y devuelve el resultado sin base64.
 * Un fallo de almacenamiento se reporta (`artifactErrors`) sin perder el
 * resultado de la tool; el binario nunca se persiste en la actividad.
 */
async function storeExtensionArtifacts({ called, plan, toolId, input, ctx }) {
  const payload = findArtifactPayload(called);
  if (!payload) return null;
  const normalized = normalizeArtifactEntries(payload.value);
  const errors = [...normalized.errors];
  const uploaded = [];
  const defaultRetention = Number.isFinite(plan.artifactRetentionDays)
    ? Number(plan.artifactRetentionDays)
    : 30;

  for (const artifact of normalized.artifacts) {
    try {
      if (
        !ctx?.convex ||
        !ctx?.anyApi ||
        !ctx?.activityId ||
        !ctx?.organizationId ||
        !ctx?.sessionId ||
        !ctx?.agentKey
      ) {
        throw new Error('contexto de actividad incompleto');
      }
      const bytes = Buffer.from(artifact.base64, 'base64');
      if (!bytes.length) throw new Error('binario vacío');
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      const preview =
        artifact.preview ??
        (artifact.mimeType.startsWith('text/') || artifact.mimeType === 'application/json'
          ? artifactPreviewForMime(bytes.toString('utf8'), artifact.mimeType)
          : undefined);
      const created = await ctx.convex.mutation(
        ctx.anyApi.extensionArtifacts.createExtensionArtifactUploadServer,
        {
          serverSecret: ctx.serverSecret,
          organizationId: ctx.organizationId,
          activityId: ctx.activityId,
          sessionId: ctx.sessionId,
          agentKey: ctx.agentKey,
          extensionKey: String(plan.extensionKey ?? ''),
          toolId,
          name: artifact.name,
          mimeType: artifact.mimeType,
          bytes: bytes.length,
          sha256,
          retentionDays: artifact.retentionDays ?? defaultRetention,
          ...(preview ? { preview } : {}),
        },
      );
      const response = await fetch(created.uploadUrl, {
        method: 'POST',
        headers: { 'Content-Type': artifact.mimeType },
        body: bytes,
      });
      if (!response.ok) throw new Error(`upload_failed:${response.status}`);
      const body = await response.json().catch(() => null);
      const storageId = body?.storageId;
      if (!storageId) throw new Error('upload_without_storage_id');
      await ctx.convex.mutation(ctx.anyApi.extensionArtifacts.finalizeExtensionArtifactServer, {
        serverSecret: ctx.serverSecret,
        artifactId: created.artifactId,
        storageId,
        bytes: bytes.length,
        sha256,
      });
      uploaded.push({
        artifactId: created.artifactId,
        name: artifact.name,
        mimeType: artifact.mimeType,
        bytes: bytes.length,
        sha256,
      });
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }

  // Limpia SIEMPRE ambas representaciones: el mismo payload puede viajar en
  // `structured` y en `text`; el binario no debe sobrevivir en ninguna.
  let structured = called?.data?.structured ?? null;
  let text = called?.data?.text;
  if (structured && typeof structured === 'object' && !Array.isArray(structured)) {
    const clone = { ...structured };
    delete clone.artifact;
    delete clone.artifacts;
    structured = clone;
  }
  const parsedText = parseExtensionJson(text);
  if (parsedText && typeof parsedText === 'object' && !Array.isArray(parsedText)) {
    const clone = { ...parsedText };
    delete clone.artifact;
    delete clone.artifacts;
    text = JSON.stringify(clone);
  }

  return { uploaded, errors, structured, text };
}

/**
 * Metadatos observables de una ejecución de capacidad. Se guardan en
 * `result.summary` (campo libre del contrato existente) y la UI los muestra
 * sin inventar: HTTP, latencia, proveedor y clasificación del error.
 */
function extensionProviderOf(plan) {
  const key = String(plan?.extensionKey ?? '');
  if (key === 'monid') return 'monid';
  const authProvider = String(plan?.authProvider ?? '').trim();
  if (authProvider) return authProvider;
  try {
    const host = new URL(String(plan?.endpointUrl ?? '')).hostname.toLowerCase();
    if (!host) return null;
    if (host === 'api.you.com' || host.endsWith('.you.com')) return 'you.com';
    if (host.endsWith('exa.ai')) return 'exa';
    if (host === 'actions.do-ai.run') return 'digitalocean';
    return host;
  } catch {
    return null;
  }
}

/** Error con metadatos que el worker persiste como summary de la actividad. */
function extensionFailure(message, meta = {}) {
  const error = new Error(message);
  const clean = Object.fromEntries(
    Object.entries(meta).filter(([, value]) => value !== undefined && value !== null),
  );
  if (Object.keys(clean).length) error.meta = clean;
  return error;
}

/**
 * Ejecuta una tool de una capacidad asignada usando el cliente MCP como único
 * transporte. Revalida la autorización en ejecución: si la asignación fue
 * revocada o la extensión deshabilitada, no se llama al servidor externo.
 */
/**
 * Lanza un turno de agente independiente en un proceso aparte.
 *
 * El worker queda libre para atender las actividades MCP/actividades que el
 * hijo encola durante su turno. El proceso hijo usa el endpoint de chat
 * existente (Agent Harness completo) y actualiza `agentDelegations`.
 */
async function runAgentDelegation(input, ctx) {
  const delegationId = String(input?.delegationId ?? '');
  if (!delegationId) throw new Error('agent_delegate_turn: falta delegationId.');
  const delegation = await ctx.convex.query(ctx.anyApi.agentDelegations.getAgentDelegationServer, {
    serverSecret: ctx.serverSecret,
    delegationId,
  });
  if (!delegation) throw new Error('agent_delegate_turn: delegación inexistente.');
  if (delegation.status === 'cancelled') {
    return { summary: { delegationId, status: 'cancelled' }, items: [], text: null };
  }

  ctx.log(`delegación ${delegationId} → ${delegation.childAgentKey} (proceso aislado)`);
  let child;
  try {
    child = spawn(
      process.execPath,
      ['script/delegation-runner.mjs', `--delegation-id=${delegationId}`],
      {
        cwd: process.cwd(),
        env: { ...process.env },
        detached: true,
        stdio: 'ignore',
      },
    );
    // Espera corta: confirma que el proceso existe antes de diferir la actividad.
    await new Promise((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
  } catch (error) {
    const message = `delegation_spawn_failed:${error instanceof Error ? error.message : String(error)}`;
    // Sin proceso no habrá runner que cierre: se falla la delegación y se libera
    // la reserva; el worker cierra la actividad como fallida.
    await ctx.convex
      .mutation(ctx.anyApi.agentDelegations.completeAgentDelegationServer, {
        serverSecret: ctx.serverSecret,
        delegationId,
        status: 'failed',
        error: message.slice(0, 2_000),
      })
      .catch(() => {});
    if (delegation.missionId) {
      await ctx.convex
        .mutation(ctx.anyApi.agentMissions.settleAgentMissionDelegationServer, {
          serverSecret: ctx.serverSecret,
          delegationId,
        })
        .catch(() => {});
    }
    throw new Error(message);
  }
  child.unref();
  return {
    summary: { delegationId, status: 'running', childAgentKey: delegation.childAgentKey },
    items: [],
    text: null,
    /** P3.2 — el runner cierra la actividad cuando termina el run. */
    deferredActivity: true,
  };
}

async function runExtensionInvocation(input, ctx) {
  const extensionId = String(input?.extensionId ?? '');
  const toolId = String(input?.toolId ?? '');
  const sessionId = String(input?.sessionId ?? '');
  const agentKey = String(input?.agentKey ?? '');
  if (!extensionId || !toolId || !sessionId || !agentKey) {
    throw new Error('extension_invoke: input incompleto.');
  }

  const plan = await ctx.convex.query(ctx.anyApi.extensions.resolveExtensionInvocationServer, {
    serverSecret: ctx.serverSecret,
    organizationId: input.organizationId,
    sessionId,
    agentKey,
    extensionId,
    toolId,
  });
  if (!plan?.allowed) {
    throw extensionFailure(`extension_denied:${plan?.code ?? 'unknown'}`, {
      code: plan?.code ?? 'unknown',
      errorSource: 'policy',
    });
  }

  // Monid: transporte HTTP fijo con clave de servidor y guardas de precio/input.
  if (plan.kind === 'api') {
    if (plan.extensionKey !== 'monid') {
      throw extensionFailure(`api_transport_not_supported:${plan.extensionKey}`, {
        code: 'api_transport_not_supported',
        errorSource: 'api',
      });
    }
    try {
      const result = await runMonidTool({
        plan,
        toolId,
        args: input.args && typeof input.args === 'object' && !Array.isArray(input.args) ? input.args : {},
      });
      ctx.log(`monid ${toolId} · ${result?.summary?.runId ?? result?.summary?.count ?? 'ok'}`);
      return result;
    } catch (error) {
      if (error instanceof MonidBlocked) throw new AdapterBlockedError(error.message);
      throw error;
    }
  }

  // Capacidad nativa: se ejecuta con código nuestro, sin servidor MCP externo.
  if (plan.kind === 'native') {
    if (toolId !== 'fetch_url') {
      throw extensionFailure(`native_tool_not_supported:${toolId}`, {
        code: 'native_tool_not_supported',
        errorSource: 'native',
        provider: 'native',
      });
    }
    const requestedUrl = String(input.args?.url ?? '').trim();
    try {
      const fetched = await fetchPublicUrl({
        url: requestedUrl,
        maxChars: typeof input.args?.max_length === 'number' ? input.args.max_length : undefined,
      });
      const internalLinks = fetched.links.filter((link) => link.internal).length;
      const externalLinks = fetched.links.length - internalLinks;
      return {
        requestedUrl: fetched.requestedUrl,
        finalUrl: fetched.finalUrl,
        status: fetched.status,
        summary: {
          extensionKey: plan.extensionKey ?? null,
          toolId,
          provider: 'native',
          requestedUrl: fetched.requestedUrl,
          finalUrl: fetched.finalUrl,
          status: fetched.status,
          bytes: fetched.bytes,
          redirects: fetched.redirects,
          truncated: fetched.truncated,
          linkCount: fetched.links.length,
          internalLinks,
          externalLinks,
          linkDiscovery: fetched.links.length
            ? 'Enlaces reales disponibles en `links`.'
            : 'No se descubrieron enlaces <a>; no inventes rutas.',
        },
        // Compatibilidad: el item self se conserva. Los enlaces reales van en `links`.
        items: [{ title: fetched.title, url: fetched.finalUrl, description: null }],
        links: fetched.links,
        ...(fetched.links.length
          ? { note: 'Enlaces reales del HTML en `links`; no inventes rutas fuera de ellos.' }
          : {
              note: 'No se descubrieron enlaces <a> en el HTML. No inventes rutas; si hace falta, pide otra fuente o un sitemap.',
            }),
        text: fetched.text,
      };
    } catch (error) {
      if (error instanceof FetchBlockedError) {
        throw extensionFailure(
          `fetch_blocked:${error.code}:${error.message} [requestedUrl=${error.requestedUrl ?? requestedUrl} finalUrl=${error.finalUrl ?? requestedUrl} status=${error.status ?? 'n/a'}]`,
          { code: error.code, errorSource: 'native', provider: 'native', httpStatus: error.status },
        );
      }
      throw extensionFailure(
        `fetch_failed:${error instanceof Error ? error.message : String(error)} [requestedUrl=${requestedUrl}]`,
        { code: 'fetch_failed', errorSource: 'native', provider: 'native' },
      );
    }
  }

  const transport = plan.transport === 'stdio' ? 'stdio' : 'http';
  const provider = extensionProviderOf(plan);

  // V3 — continuación de un job asíncrono: el modelo pasa `jobId`; el
  // adaptador resuelve queue_id/model/download_url en servidor.
  let toolArgs =
    input.args && typeof input.args === 'object' && !Array.isArray(input.args)
      ? { ...input.args }
      : {};
  let jobContext = null;
  if (typeof toolArgs.jobId === 'string' && toolArgs.jobId) {
    if (!ctx.convex || !ctx.anyApi) {
      throw extensionFailure('job_resolver_unavailable', { code: 'job_resolver_unavailable', provider });
    }
    const job = await ctx.convex.query(ctx.anyApi.extensionJobs.getExtensionJobServer, {
      serverSecret: ctx.serverSecret,
      jobId: toolArgs.jobId,
    });
    if (!job) throw extensionFailure('job_not_found', { code: 'job_not_found', provider });
    if (
      String(job.organizationId) !== String(input.organizationId ?? '') ||
      String(job.sessionId) !== String(input.sessionId ?? '') ||
      String(job.agentKey) !== String(input.agentKey ?? '')
    ) {
      throw extensionFailure('job_scope_mismatch', { code: 'job_scope_mismatch', provider });
    }
    jobContext = job;
    toolArgs = {
      ...toolArgs,
      queue_id: job.providerJobId,
      model: job.model,
      ...(job.downloadUrl ? { download_url: job.downloadUrl } : {}),
    };
    delete toolArgs.jobId;
  }

  if (transport === 'http' && !plan.endpointUrl) {
    throw extensionFailure('extension_missing_endpoint', {
      code: 'extension_missing_endpoint',
      errorSource: 'policy',
      provider,
    });
  }
  if (transport === 'stdio' && (plan.authMode === 'oauth' || plan.authMode === 'gateway')) {
    throw extensionFailure('stdio_auth_mode_not_supported', {
      code: 'stdio_auth_mode_not_supported',
      errorSource: 'policy',
      provider,
    });
  }

  // `api_key`: credencial resuelta por proveedor y organización en este proceso.
  // Nunca se persiste, se devuelve al cliente ni se escribe en logs.
  let apiKeyCredential = null;
  let apiKeyHeaders;
  if (plan.authMode === 'api_key') {
    const credentialOptional = plan.requiresCredential === false;
    try {
      apiKeyCredential = resolveExtensionCredential({
        organizationId: input.organizationId,
        provider: plan.authProvider,
        credentialRef: plan.credentialRef,
      });
      if (transport === 'http') {
        apiKeyHeaders = buildCredentialHeaders({
          provider: apiKeyCredential.provider,
          value: apiKeyCredential.value,
          headerName: plan.authHeaderName,
        });
      }
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'credential_error';
      // Tools públicas (catálogo/cotización de imagen) pueden invocarse sin
      // credencial; el resto queda bloqueado: nunca mock ni llamada sin auth.
      const missing = code === 'credential_unavailable' || code === 'credential_ref_missing';
      if (credentialOptional && missing) {
        apiKeyCredential = null;
      } else if (missing) {
        throw new AdapterBlockedError(`auth_required:${code}`);
      } else {
        throw extensionFailure(`auth_invalid:${code}`, { code, errorSource: 'policy', provider });
      }
    }
  }

  // OAuth por organización: el token se descifra/renueva en este proceso y solo
  // viaja en la cabecera Authorization hacia el endpoint del proveedor.
  let oauthHeaders;
  if (plan.authMode === 'oauth') {
    const oauthProvider = String(plan.authProvider ?? '');
    if (!oauthProvider) {
      throw extensionFailure('oauth_provider_missing', {
        code: 'oauth_provider_missing',
        errorSource: 'oauth',
        provider: extensionProviderOf(plan),
      });
    }
    const organizationId = String(input.organizationId ?? '');
    if (!organizationId) {
      throw extensionFailure('oauth_organization_missing', {
        code: 'oauth_organization_missing',
        errorSource: 'oauth',
        provider: oauthProvider,
      });
    }
    try {
      const token = await getOAuthAccessToken({ organizationId, provider: oauthProvider });
      oauthHeaders = buildOAuthMcpHeaders(token.accessToken);
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'oauth_unavailable';
      const blocked =
        code === 'not_connected' ||
        code === 'connection_revoked' ||
        code === 'refresh_missing' ||
        code === 'reauth_required';
      const message = `oauth_unavailable:${code}`;
      if (blocked) throw new AdapterBlockedError(message);
      throw extensionFailure(message, {
        code,
        errorSource: 'oauth',
        provider: extensionProviderOf(plan) ?? oauthProvider,
      });
    }
  }

  // Gateway gestionado por Avril: token de servicio + actor del endpoint.
  let gatewayHeaders;
  if (plan.authMode === 'gateway') {
    try {
      const token = getGatewayServiceToken();
      gatewayHeaders = buildGatewayHeaders({ token, actorId: String(plan.authActorId ?? '') });
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'gateway_unavailable';
      throw extensionFailure(`gateway_unavailable:${code}`, {
        code,
        errorSource: 'gateway',
        provider: String(plan.authProvider ?? 'gateway'),
      });
    }
  }
  const authHeaders = apiKeyHeaders ?? oauthHeaders ?? gatewayHeaders;

  const authSuffix =
    plan.authMode === 'api_key'
      ? ` (api_key:${apiKeyCredential?.source ?? 'unknown'})`
      : plan.authMode === 'oauth'
        ? ' (oauth)'
        : plan.authMode === 'gateway'
          ? ' (gateway)'
          : '';
  ctx.log(
    `MCP ${plan.extensionKey ?? extensionId} · ${toolId}${transport === 'stdio' ? ' (stdio)' : ''}${authSuffix}`,
  );

  let called;
  if (transport === 'stdio') {
    const server = getStdioServer(plan.stdioServerId);
    if (!server || !isStdioServerAllowed(plan.stdioServerId)) {
      throw extensionFailure('stdio_server_not_allowed', {
        code: 'stdio_server_not_allowed',
        errorSource: 'policy',
        provider,
      });
    }
    if (plan.authMode === 'api_key') {
      if (!server.credentialEnv) {
        throw extensionFailure('stdio_credential_env_missing', {
          code: 'stdio_credential_env_missing',
          errorSource: 'policy',
          provider,
        });
      }
      if (plan.authProvider !== server.provider) {
        throw extensionFailure('stdio_provider_mismatch', {
          code: 'stdio_provider_mismatch',
          errorSource: 'policy',
          provider,
        });
      }
      if (!apiKeyCredential && plan.requiresCredential !== false) {
        throw new AdapterBlockedError('auth_required:credential_unavailable');
      }
    }

    const env = { ...(server.fixedEnv ?? {}) };
    if (apiKeyCredential && server.credentialEnv) env[server.credentialEnv] = apiKeyCredential.value;

    try {
      const result = await callStdioMcpTool({ server, env, toolId, args: toolArgs });
      const parsed = parseExtensionJson(result.text);
      called = {
        ok: true,
        latencyMs: result.latencyMs,
        httpStatus: null,
        data: {
          text: result.text,
          structured: result.structured ?? parsed ?? null,
          bytes: Buffer.byteLength(result.text ?? ''),
          citations: [],
        },
      };
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'stdio_error';
      const errorKind = code === 'timeout' ? 'timeout' : code === 'tool_error' ? 'tool_error' : 'network';
      // Escritura con resultado incierto: no se reintenta ni se declara fallida.
      // Queda bloqueada para revisión humana (puede haber efecto externo).
      if (plan.permission === 'write' && (errorKind === 'timeout' || code === 'server_exit')) {
        throw new AdapterBlockedError(`provider_outcome_unknown:${code}`);
      }
      throw extensionFailure(
        `mcp_stdio_failed:${code}:${error instanceof Error ? error.message : String(error)}`,
        { errorKind, errorSource: 'mcp', provider },
      );
    }
  } else {
    const connection = await connectMcp(
      plan.endpointUrl,
      undefined,
      authHeaders ? { headers: authHeaders } : {},
    );
    if (!connection.ok) {
      throw extensionFailure(`mcp_initialize_failed:${connection.kind ?? 'error'}`, {
        errorKind: connection.kind,
        errorSource: 'mcp',
        httpStatus: connection.httpStatus,
        rpcCode: connection.rpcCode,
        provider,
      });
    }

    const listed = await connection.data.listTools();
    if (!listed.ok) {
      throw extensionFailure(`mcp_tools_failed:${listed.kind ?? 'error'}`, {
        errorKind: listed.kind,
        errorSource: 'mcp',
        httpStatus: listed.httpStatus,
        rpcCode: listed.rpcCode,
        provider,
      });
    }
    const tool = listed.data.find((candidate) => candidate.name === toolId);
    if (!tool) throw extensionFailure(`mcp_tool_missing:${toolId}`, { code: 'tool_missing', provider });

    called = await connection.data.callTool(toolId, toolArgs, listed.data);
  }
  if (!called.ok) {
    if (plan.permission === 'write' && (called.kind === 'timeout' || called.kind === 'network')) {
      throw new AdapterBlockedError(`provider_outcome_unknown:${called.kind}`);
    }
    throw extensionFailure(`mcp_call_failed:${called.kind ?? 'error'}:${String(called.message ?? '')}`, {
      errorKind: called.kind,
      errorSource: called.errorSource ?? 'mcp',
      httpStatus: called.httpStatus,
      rpcCode: called.rpcCode,
      provider,
    });
  }

  // V3 — job asíncrono + limpieza de URLs del proveedor.
  const asyncJob = await processAsyncJobResult({
    called,
    plan,
    toolId,
    input,
    ctx,
    jobContext,
  });
  if (asyncJob) {
    called.data = {
      ...(called.data ?? {}),
      structured: asyncJob.structured,
      text: asyncJob.text,
    };
  }

  // Runtime real: un resultado `[MOCK]` nunca se presenta como éxito. El mock
  // solo se admite en pruebas con `EXTENSION_ALLOW_MOCK=1`.
  const mockPayload = parseExtensionJson(called.data?.text);
  if (
    mockPayload &&
    typeof mockPayload === 'object' &&
    mockPayload.source === '[MOCK]' &&
    process.env.EXTENSION_ALLOW_MOCK !== '1'
  ) {
    throw extensionFailure('mock_result_rejected', {
      code: 'mock_result_rejected',
      errorSource: 'mcp',
      provider,
    });
  }

  // El Action Gateway puede exigir aprobación en su propia política. Eso no es
  // un éxito: la actividad queda bloqueada para revisión humana.
  if (detectGatewayApprovalRequired(called.data?.structured ?? null, called.data?.text ?? null)) {
    throw new AdapterBlockedError(
      `approval_required:${toolId}: el proveedor exige aprobación humana en su política.`,
    );
  }

  const artifactResult = await storeExtensionArtifacts({ called, plan, toolId, input, ctx });
  const structured = artifactResult?.structured ?? called.data?.structured ?? null;
  const rawText =
    artifactResult?.text ?? (typeof called.data?.text === 'string' ? called.data.text : null);
  const isGoogleWorkspace = plan.authProvider === 'google';
  // Google devuelve cuerpos de correos/docs. Se persiste solo una vista previa;
  // el original se consulta en Google (viewUrl) y no queda en la actividad.
  const safe = isGoogleWorkspace
    ? sanitizeGoogleWorkspaceResult({ structured, text: rawText })
    : null;
  const safeStructured = safe?.structured ?? structured;
  const text = safe?.text ?? rawText;
  // You.com sigue usando su forma `results.web`; Exa y otros devuelven texto.
  const projection = projectExtensionResult({
    toolId,
    text,
    structured: safeStructured,
    args: input.args && typeof input.args === 'object' && !Array.isArray(input.args) ? input.args : {},
  });
  const legacyItems = compactSearchResults(safeStructured, EXTENSION_MAX_ITEMS);
  const items = projection?.items ?? (legacyItems.length ? legacyItems : extractTextItems(text ?? '', EXTENSION_MAX_ITEMS));
  const visibleText = projection?.text ?? text;
  const citations = Array.isArray(called.data?.citations) ? called.data.citations : [];
  return {
    summary: {
      extensionKey: plan.extensionKey ?? null,
      toolId,
      latencyMs: called.latencyMs ?? null,
      httpStatus: called.httpStatus ?? null,
      resultCount: projection?.counts.delivered ?? items.length,
      citationCount: citations.length,
      bytes: typeof called.data?.bytes === 'number' ? called.data.bytes : rawText?.length ?? 0,
      deliveredBytes: visibleText?.length ?? 0,
      artifactCount: artifactResult?.uploaded.length ?? 0,
      ...(artifactResult?.errors.length ? { artifactErrors: artifactResult.errors.slice(0, 5) } : {}),
      truncated: projection ? !projection.complete : called.data?.truncated === true,
      sourceTruncated: called.data?.truncated === true,
      ...(projection
        ? {
            projection: projection.kind,
            retrievedCount: projection.counts.retrieved,
            deliveredCount: projection.counts.delivered,
            pendingCount: projection.counts.pending,
            complete: projection.complete,
            pagination: projection.pagination,
          }
        : {}),
      ...(provider ? { provider } : {}),
      ...(called.data?.requestId ? { requestId: String(called.data.requestId) } : {}),
      ...(safe
        ? {
            contentPolicy: 'preview_only',
            contentTruncated: safe.truncated,
            contentPersistedBytes: safe.persistedBytes,
            contentOriginalBytes: safe.originalBytes,
          }
        : {}),
    },
    items,
    ...(artifactResult?.uploaded.length ? { artifacts: artifactResult.uploaded } : {}),
    ...(artifactResult?.errors.length ? { artifactErrors: artifactResult.errors.slice(0, 5) } : {}),
    ...(projection
      ? {
          structured: {
            projection: projection.kind,
            counts: projection.counts,
            pagination: projection.pagination,
            complete: projection.complete,
            items: projection.items,
          },
        }
      : {}),
    ...(visibleText ? { text: visibleText } : {}),
    ...(citations.length ? { citations } : {}),
  };
}

// ---------------------------------------------------------------------------
// Research — adapta el harness vendorizado al worker existente.
// ---------------------------------------------------------------------------

/**
 * Carga el artefacto de una fase anterior SOLO si pertenece a la misma
 * organización, sesión y misión, está completada y aporta un artefacto.
 * No hace red y no confía en nada que venga del input del modelo.
 */
async function loadResearchArtifact(ctx, artifactActivityId, expected) {
  const row = await ctx.convex
    .query(ctx.anyApi.serverOrchestration.getHarnessActivity, {
      serverSecret: ctx.serverSecret,
      tenantId: ctx.tenantId,
      activityId: artifactActivityId,
    })
    .catch(() => null);
  if (!row) return undefined;
  if (row.organizationId !== expected.organizationId) return undefined;
  if (row.sessionId !== expected.sessionId) return undefined;
  if (row.missionId !== expected.missionId) return undefined;
  if (row.status !== 'completed') return undefined;
  const artifact = row?.result?.artifact;
  return artifact && typeof artifact === 'object' && !Array.isArray(artifact) ? artifact : undefined;
}


/**
 * Resuelve una fuente autorizada a partir de una actividad de lectura ya
 * completada. Solo acepta `extension_invoke` con una descarga real de
 * documento (`finalUrl`/`requestedUrl` + texto), de la misma organización,
 * sesión y misión. Un snippet de búsqueda no es evidencia primaria.
 */
async function loadResearchSource(ctx, sourceRef, expected) {
  try {
    const row = await ctx.convex.query(ctx.anyApi.serverOrchestration.getHarnessActivity, {
      serverSecret: ctx.serverSecret,
      tenantId: ctx.tenantId,
      activityId: sourceRef,
    });
    if (!row) return undefined;
    if (row.organizationId !== expected.organizationId) return undefined;
    if (row.sessionId !== expected.sessionId) return undefined;
    // Las lecturas del agente no siempre llevan misión: una lectura sin misión
    // pertenece a la sesión; una lectura de OTRA misión se rechaza.
    if (row.missionId !== undefined && row.missionId !== expected.missionId) return undefined;
    if (row.status !== 'completed') return undefined;
    if (row.activity !== 'extension_invoke') return undefined;
    const result = row.result && typeof row.result === 'object' ? row.result : {};
    const summary = result.summary && typeof result.summary === 'object' ? result.summary : {};
    const text = typeof result.text === 'string' ? result.text : '';
    const url =
      typeof summary.finalUrl === 'string'
        ? summary.finalUrl
        : typeof summary.requestedUrl === 'string'
          ? summary.requestedUrl
          : '';
    if (!text.trim() || !url) return undefined;
    let organization = '';
    try {
      organization = new URL(url).hostname;
    } catch {
      return undefined;
    }
    const item = Array.isArray(result.items) ? result.items[0] : null;
    return {
      scope: {
        organizationId: expected.organizationId,
        sessionId: expected.sessionId,
        missionId: expected.missionId,
      },
      sourceRef,
      status: 'completed',
      origin: 'retrieved',
      url,
      title:
        typeof item?.title === 'string' && item.title.trim()
          ? item.title.trim().slice(0, 400)
          : organization,
      organization: organization.slice(0, 400),
      accessedAt: row.finishedAt ?? row.updatedAt ?? row.createdAt,
      text: text.slice(0, 200_000),
    };
  } catch {
    return undefined;
  }
}


/**
 * Resuelve el perfil Custom autorizado de la organización. La configuración
 * nunca viaja en el input del modelo: solo el `profileId`, y el servidor lee la
 * última versión de la organización autenticada.
 */
async function loadResearchProfile(ctx, profileId) {
  try {
    const row = await ctx.convex.query(ctx.anyApi.researchProfiles.getResearchProfileServer, {
      serverSecret: ctx.serverSecret,
      organizationId: ctx.organizationId,
      profileId,
    });
    if (!row) return undefined;
    if (row.organizationId !== ctx.organizationId) return undefined;
    return {
      organizationId: ctx.organizationId,
      profileId: row.profileId,
      version: row.version,
      label: row.label,
      checks: row.checks,
      questions: row.questions,
      preferredSources: row.preferredSources,
      criteria: row.criteria,
      restrictions: row.restrictions,
      deliverables: row.deliverables,
    };
  } catch {
    return undefined;
  }
}

/**
 * Ejecuta una fase de Research con el contexto de confianza del worker.
 * `ResearchBlocked` se mapea a `AdapterBlockedError` para que el worker cierre
 * la actividad como `blocked`, nunca como completada.
 */
async function runResearchPhase(input, ctx, activity) {
  const phaseInput =
    input && typeof input === 'object' && !Array.isArray(input) ? { ...input } : {};
  const requestedProfile = typeof phaseInput.profile === 'string' ? phaseInput.profile.trim() : '';
  const requestedProfileId =
    typeof phaseInput.profileId === 'string' ? phaseInput.profileId.trim() : '';
  // El id del perfil es una referencia de servidor, no parte del input del harness.
  delete phaseInput.profileId;

  let customProfile;
  if (activity === 'research_plan' && requestedProfile === 'custom') {
    if (!requestedProfileId) {
      throw new AdapterBlockedError('research plan: el perfil custom requiere profileId.');
    }
    customProfile = await loadResearchProfile(ctx, requestedProfileId);
    if (!customProfile) {
      throw new AdapterBlockedError('research plan: perfil custom no autorizado o inexistente.');
    }
  }

  const trusted = {
    organizationId: ctx.organizationId,
    sessionId: ctx.sessionId,
    missionId: ctx.missionId,
    activityId: ctx.activityId,
    signal: ctx.signal,
    allowSynthetic: false,
    loadArtifact: (activityId, expected) => loadResearchArtifact(ctx, activityId, expected),
    loadSource: (sourceRef, expected) => loadResearchSource(ctx, sourceRef, expected),
    ...(customProfile ? { customProfile } : {}),
  };
  try {
    const result = await executeActivity(activity, phaseInput, trusted);
    ctx.log(`research ${activity} · ${result?.summary?.stage ?? 'sin etapa'} · ${result?.summary?.profile ?? 'sin perfil'}`);
    return result;
  } catch (error) {
    if (error instanceof ResearchBlocked) {
      throw new AdapterBlockedError(`research ${activity}: ${error.message}`);
    }
    throw error;
  }
}
