import { NextResponse } from 'next/server';
import { readSession } from '@/src/lib/sessionAuth';
import { connectMcp } from '@/src/lib/mcpClient';
import { assertExtensionAdmin, upsertExtension, upsertGatewayTarget } from '@/src/lib/swarmyServer';
import { isGatewayProviderId } from '@/convex/lib/gatewayProviders';
import {
  GatewayConfigError,
  GatewayRuntimeError,
  discoverGatewayTools,
} from '@/src/lib/gateway/digitalOceanGateway';
import { isOAuthProviderId } from '@/convex/lib/oauthProviders';
import { assertOAuthAdmin } from '@/src/lib/oauth/convexStore';
import { OAuthRuntimeError, discoverProviderServers, discoverProviderTools } from '@/src/lib/oauth/runtime';
import { convexErrorResponse, oauthRateLimited, providerFromParams } from '@/src/lib/oauth/http';

type Body = {
  key?: string;
  name?: string;
  endpointUrl?: string;
  authMode?: 'none' | 'api_key' | 'oauth' | 'gateway';
  authProvider?: string;
  authActorId?: string;
  authHeaderName?: string;
};

/**
 * Conecta y descubre un MCP de la organización.
 *
 * - Solo un admin puede registrar (lo revalida Convex).
 * - No asigna tools automáticamente: el admin las revisa y luego usa el toggle
 *   existente para asignarlas a un agente.
 * - Las tools write se registran con aprobación humana.
 * - El endpoint pasa por la protección SSRF al conectar.
 *
 * Con `authMode=oauth` el token de la organización se resuelve server-side y
 * solo se registran tools explícitamente read-only.
 */
export async function POST(req: Request) {
  const session = readSession(req);
  if (!session?.organizationId) {
    return NextResponse.json(
      { ok: false, error: { code: 'UNAUTHORIZED', message: 'Requiere sesión con organización activa.' } },
      { status: 401 },
    );
  }

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ ok: false, error: { code: 'BAD_REQUEST', message: 'JSON inválido.' } }, { status: 400 });
  }

  const key = body.key?.trim();
  const name = body.name?.trim();
  const authMode = body.authMode ?? 'none';

  if (authMode === 'oauth') {
    const provider = providerFromParams({ provider: body.authProvider });
    if (!provider || !isOAuthProviderId(provider)) {
      return NextResponse.json(
        { ok: false, error: { code: 'UNSUPPORTED_PROVIDER', message: 'authProvider no soportado.' } },
        { status: 400 },
      );
    }
    // Google descubre seis packs con sus propios keys; no requiere key/name.
    if (provider === 'google') {
      return discoverGoogleWorkspace(req, {
        organizationId: session.organizationId,
        actorAddress: session.address,
      });
    }
    if (!key || !name) {
      return NextResponse.json(
        { ok: false, error: { code: 'BAD_REQUEST', message: 'key y name son obligatorios para este proveedor.' } },
        { status: 400 },
      );
    }
    return discoverOAuthExtension(req, body, { key, name, organizationId: session.organizationId, actorAddress: session.address });
  }

  if (!key || !name) {
    return NextResponse.json(
      { ok: false, error: { code: 'BAD_REQUEST', message: 'key y name son obligatorios.' } },
      { status: 400 },
    );
  }

  const endpointUrl = body.endpointUrl?.trim();
  if (!endpointUrl) {
    return NextResponse.json(
      { ok: false, error: { code: 'BAD_REQUEST', message: 'endpointUrl es obligatorio salvo en authMode=oauth.' } },
      { status: 400 },
    );
  }
  if (authMode === 'gateway') {
    return discoverGatewayExtension(body, {
      key,
      name,
      endpointUrl,
      organizationId: session.organizationId,
      actorAddress: session.address,
    });
  }
  if (authMode === 'api_key') {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'MCP_AUTH_NOT_IMPLEMENTED',
          message: 'api_key requiere el gestor de secretos por organización, todavía no implementado. Usa authMode=none (Exa keyless).',
        },
      },
      { status: 501 },
    );
  }

  const connection = await connectMcp(endpointUrl, 12_000);
  if (!connection.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'MCP_DISCOVERY_FAILED',
          message: connection.message,
          kind: connection.kind,
        },
      },
      { status: 502 },
    );
  }

  const listed = await connection.data.listTools();
  if (!listed.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: { code: 'MCP_DISCOVERY_FAILED', message: listed.message, kind: listed.kind },
      },
      { status: 502 },
    );
  }

  const discovered = listed.data
    .filter((tool) => tool.name.trim())
    .map((tool) => {
      const readOnly = tool.annotations?.readOnlyHint === true && tool.annotations?.destructiveHint !== true;
      return {
        name: tool.name,
        permission: readOnly ? ('read' as const) : ('write' as const),
        requiresHumanApproval: !readOnly,
      };
    });

  if (!discovered.length) {
    return NextResponse.json(
      { ok: false, error: { code: 'MCP_NO_TOOLS', message: 'El servidor MCP no expuso tools.' } },
      { status: 422 },
    );
  }

  try {
    const saved = await upsertExtension({
      organizationId: session.organizationId,
      key,
      name,
      type: 'mcp',
      endpointUrl,
      authMode,
      ...(body.authHeaderName ? { authHeaderName: body.authHeaderName } : {}),
      tools: discovered,
      enabled: true,
      actorAddress: session.address,
    });
    return NextResponse.json({
      ok: true,
      extensionId: saved.extensionId,
      created: saved.created,
      tools: discovered,
      note: 'Tools descubiertas y registradas. Revisa permisos y asígnalas a un agente con el toggle existente.',
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo registrar la extensión.';
    const forbidden = /forbidden|Rol insuficiente|no pertenece/i.test(message);
    return NextResponse.json(
      { ok: false, error: { code: forbidden ? 'FORBIDDEN' : 'MCP_REGISTER_FAILED', message: message.slice(0, 300) } },
      { status: forbidden ? 403 : 400 },
    );
  }
}

/**
 * Descubrimiento con OAuth por organización.
 *
 * No acepta endpoint arbitrario desde el navegador: usa el de la conexión o el
 * del registro del proveedor. El token nunca sale del servidor y solo se
 * registran tools read-only (los meta-tools de invocación quedan fuera).
 */
async function discoverOAuthExtension(
  req: Request,
  body: Body,
  context: { key: string; name: string; organizationId: string; actorAddress: string },
) {
  const provider = providerFromParams({ provider: body.authProvider });
  if (!provider || !isOAuthProviderId(provider)) {
    return NextResponse.json(
      { ok: false, error: { code: 'UNSUPPORTED_PROVIDER', message: 'authProvider no soportado.' } },
      { status: 400 },
    );
  }
  if (oauthRateLimited(req, `discover:${provider}`, 20)) {
    return NextResponse.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Rate limit exceeded' } }, { status: 429 });
  }

  try {
    await assertOAuthAdmin(context.organizationId, context.actorAddress);
  } catch (error) {
    return convexErrorResponse(error, 'FORBIDDEN');
  }

  let discovered;
  try {
    discovered = await discoverProviderTools({
      organizationId: context.organizationId,
      provider,
      timeoutMs: 15_000,
    });
  } catch (error) {
    if (error instanceof OAuthRuntimeError) {
      const notConnected = error.code === 'not_connected' || error.code === 'connection_revoked';
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: notConnected ? 'OAUTH_NOT_CONNECTED' : 'MCP_DISCOVERY_FAILED',
            message: notConnected
              ? 'Conecta primero la cuenta del proveedor para esta organización.'
              : 'No se pudo descubrir el catálogo del proveedor OAuth.',
            reason: error.code,
          },
        },
        { status: notConnected ? 409 : 502 },
      );
    }
    return NextResponse.json(
      { ok: false, error: { code: 'MCP_DISCOVERY_FAILED', message: 'No se pudo descubrir el catálogo.' } },
      { status: 502 },
    );
  }

  if (!discovered.tools.length) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'MCP_NO_READ_ONLY_TOOLS',
          message: `El proveedor expuso ${discovered.total} tools y ninguna es read-only.`,
        },
      },
      { status: 422 },
    );
  }

  try {
    const saved = await upsertExtension({
      organizationId: context.organizationId,
      key: context.key,
      name: context.name,
      type: 'mcp',
      endpointUrl: discovered.endpointUrl,
      authMode: 'oauth',
      authProvider: provider,
      tools: discovered.tools,
      enabled: true,
      actorAddress: context.actorAddress,
    });
    return NextResponse.json({
      ok: true,
      extensionId: saved.extensionId,
      created: saved.created,
      endpointUrl: discovered.endpointUrl,
      tools: discovered.tools,
      discovered: discovered.total,
      note: 'Solo se registraron tools read-only. Asigna las necesarias a cada agente con el toggle existente.',
    });
  } catch (error) {
    return convexErrorResponse(error, 'MCP_REGISTER_FAILED');
  }
}

/**
 * Descubrimiento Google Workspace: seis packs read-only.
 *
 * Google permite `tools/list` sin auth por diseño, pero aquí se exige una
 * conexión OAuth activa y rol admin antes de registrar nada. El token solo se
 * usa server-side para listar; no se persiste ni se devuelve.
 */
async function discoverGoogleWorkspace(
  req: Request,
  context: { organizationId: string; actorAddress: string },
) {
  if (oauthRateLimited(req, 'discover:google', 20)) {
    return NextResponse.json(
      { ok: false, error: { code: 'RATE_LIMITED', message: 'Rate limit exceeded' } },
      { status: 429 },
    );
  }

  try {
    await assertOAuthAdmin(context.organizationId, context.actorAddress);
  } catch (error) {
    return convexErrorResponse(error, 'FORBIDDEN');
  }

  let discovery: Awaited<ReturnType<typeof discoverProviderServers>>;
  try {
    discovery = await discoverProviderServers({
      organizationId: context.organizationId,
      provider: 'google',
      timeoutMs: 20_000,
    });
  } catch (error) {
    if (error instanceof OAuthRuntimeError) {
      const needsConnection = error.code === 'not_connected' || error.code === 'connection_revoked';
      const needsReauth = error.code === 'reauth_required';
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: needsConnection
              ? 'OAUTH_NOT_CONNECTED'
              : needsReauth
                ? 'OAUTH_REAUTH_REQUIRED'
                : 'MCP_DISCOVERY_FAILED',
            message: needsConnection
              ? 'Conecta primero la cuenta de Google para esta organización.'
              : needsReauth
                ? 'La conexión de Google necesita reconectarse.'
                : 'No se pudo descubrir el catálogo de Google.',
            reason: error.code,
          },
        },
        { status: needsConnection || needsReauth ? 409 : 502 },
      );
    }
    return NextResponse.json(
      { ok: false, error: { code: 'MCP_DISCOVERY_FAILED', message: 'No se pudo descubrir el catálogo de Google.' } },
      { status: 502 },
    );
  }

  const usable = discovery.servers.filter((server) => server.tools.length > 0);
  const missing = discovery.servers.filter((server) => server.skipped === 'missing_scopes');
  const failed = discovery.servers.filter((server) => server.skipped === 'error');

  if (!usable.length) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: missing.length ? 'GOOGLE_SCOPES_MISSING' : 'MCP_NO_READ_ONLY_TOOLS',
          message: missing.length
            ? 'La conexión no concedió los scopes necesarios para ninguno de los packs de Google.'
            : 'Google no expuso tools read-only para esta conexión.',
          servers: discovery.servers.map(publicServerSummary),
        },
      },
      { status: 422 },
    );
  }

  const extensions: Array<{
    key: string;
    extensionId: string;
    created: boolean;
    label: string;
    endpointUrl: string;
    tools: string[];
  }> = [];
  const warnings: Array<{ serverId: string; code: string }> = [];

  for (const server of usable) {
    const key = `google-${server.serverId}`;
    try {
      const saved = await upsertExtension({
        organizationId: context.organizationId,
        key,
        name: `Google Workspace · ${server.label}`.slice(0, 80),
        type: 'mcp',
        endpointUrl: server.endpointUrl,
        authMode: 'oauth',
        authProvider: 'google',
        config: {
          provider: 'google',
          service: server.serverId,
          catalogVersion: 'google-v1self-2026-12',
          discoveredAt: new Date().toISOString(),
        },
        tools: server.tools,
        enabled: true,
        actorAddress: context.actorAddress,
      });
      extensions.push({
        key,
        extensionId: saved.extensionId,
        created: saved.created,
        label: server.label,
        endpointUrl: server.endpointUrl,
        tools: server.tools.map((tool) => tool.name),
      });
    } catch {
      warnings.push({ serverId: server.serverId, code: 'register_failed' });
    }
  }

  if (!extensions.length) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'MCP_REGISTER_FAILED',
          message: 'Se descubrieron tools pero no se pudo registrar ningún pack.',
          servers: discovery.servers.map(publicServerSummary),
          warnings,
        },
      },
      { status: 502 },
    );
  }

  return NextResponse.json({
    ok: true,
    provider: 'google',
    extensions,
    tools: usable.flatMap((server) => server.tools),
    discovered: discovery.servers.reduce((sum, server) => sum + server.total, 0),
    registeredTools: extensions.reduce((sum, extension) => sum + extension.tools.length, 0),
    servers: discovery.servers.map(publicServerSummary),
    ...(missing.length ? { missingScopes: missing.map((server) => ({ serverId: server.serverId, scopes: server.missingScopes ?? [] })) } : {}),
    ...(failed.length ? { failedServers: failed.map((server) => ({ serverId: server.serverId, error: server.error ?? 'error' })) } : {}),
    ...(warnings.length ? { warnings } : {}),
    note: 'Solo se registraron tools read-only. Asigna cada pack a los agentes que lo necesiten.',
  });
}

function publicServerSummary(server: {
  serverId: string;
  label: string;
  endpointUrl: string;
  total: number;
  tools: Array<{ name: string }>;
  skipped?: string;
  missingScopes?: string[];
  error?: string;
}) {
  return {
    serverId: server.serverId,
    label: server.label,
    endpointUrl: server.endpointUrl,
    total: server.total,
    registered: server.tools.length,
    status: server.skipped ?? (server.tools.length ? 'ok' : 'empty'),
    ...(server.missingScopes?.length ? { missingScopes: server.missingScopes } : {}),
    ...(server.error ? { error: server.error } : {}),
  };
}

/**
 * Descubrimiento con gateway gestionado por Avril.
 *
 * El admin fija el endpoint y el actor de la organización; se persisten como
 * target autorizado y la extensión solo puede usar exactamente esos valores.
 * No acepta credenciales del cliente: el token de servicio vive en el servidor.
 */
async function discoverGatewayExtension(
  body: Body,
  context: { key: string; name: string; endpointUrl: string; organizationId: string; actorAddress: string },
) {
  const provider = body.authProvider?.trim() ?? '';
  const actorId = body.authActorId?.trim() ?? '';
  if (!isGatewayProviderId(provider)) {
    return NextResponse.json(
      { ok: false, error: { code: 'UNSUPPORTED_PROVIDER', message: 'Proveedor de gateway no soportado.' } },
      { status: 400 },
    );
  }

  try {
    await assertExtensionAdmin(context.organizationId, context.actorAddress);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const forbidden = /forbidden|Rol insuficiente|no pertenece/i.test(message);
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: forbidden ? 'FORBIDDEN' : 'GATEWAY_ADMIN_CHECK_FAILED',
          message: forbidden ? 'Tu rol no permite descubrir capacidades.' : 'No se pudo validar el rol.',
        },
      },
      { status: forbidden ? 403 : 400 },
    );
  }

  try {
    await upsertGatewayTarget({
      organizationId: context.organizationId,
      provider,
      endpointUrl: context.endpointUrl,
      actorId,
      enabled: true,
      actorAddress: context.actorAddress,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const invalid = /not_allowed|invalid_gateway_actor|unsupported_gateway/i.test(message);
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: invalid ? 'GATEWAY_TARGET_INVALID' : 'GATEWAY_TARGET_FAILED',
          message: invalid ? 'Endpoint o actor no válidos para el gateway.' : 'No se pudo fijar el target.',
        },
      },
      { status: 400 },
    );
  }

  let discovered;
  try {
    discovered = await discoverGatewayTools({
      provider,
      endpointUrl: context.endpointUrl,
      actorId,
      timeoutMs: 15_000,
    });
  } catch (error) {
    if (error instanceof GatewayConfigError) {
      const status = error.code === 'missing_service_token' ? 503 : 400;
      return NextResponse.json(
        { ok: false, error: { code: error.code.toUpperCase(), message: 'Configuración del gateway inválida.' } },
        { status },
      );
    }
    if (error instanceof GatewayRuntimeError) {
      return NextResponse.json(
        { ok: false, error: { code: 'GATEWAY_DISCOVERY_FAILED', message: 'No se pudo descubrir el catálogo.' } },
        { status: 502 },
      );
    }
    return NextResponse.json(
      { ok: false, error: { code: 'GATEWAY_DISCOVERY_FAILED', message: 'No se pudo descubrir el catálogo.' } },
      { status: 502 },
    );
  }

  if (!discovered.tools.length) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'MCP_NO_READ_ONLY_TOOLS',
          message: `El gateway expuso ${discovered.total} tools y ninguna es read-only.`,
        },
      },
      { status: 422 },
    );
  }

  try {
    const saved = await upsertExtension({
      organizationId: context.organizationId,
      key: context.key,
      name: context.name,
      type: 'mcp',
      endpointUrl: discovered.endpointUrl,
      authMode: 'gateway',
      authProvider: provider,
      authActorId: actorId,
      tools: discovered.tools,
      enabled: true,
      actorAddress: context.actorAddress,
    });
    return NextResponse.json({
      ok: true,
      extensionId: saved.extensionId,
      created: saved.created,
      endpointUrl: discovered.endpointUrl,
      provider,
      actorId,
      tools: discovered.tools,
      discovered: discovered.total,
      note: 'Solo se registraron tools read-only del gateway. Asígnalas a un agente con el toggle existente.',
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'MCP_REGISTER_FAILED',
          message: /gateway_target_mismatch/i.test(message)
            ? 'El endpoint/actor no coincide con el target autorizado.'
            : 'No se pudo registrar la capacidad.',
        },
      },
      { status: 400 },
    );
  }
}
