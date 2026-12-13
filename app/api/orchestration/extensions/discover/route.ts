import { NextResponse } from 'next/server';
import { readSession } from '@/src/lib/sessionAuth';
import { connectMcp } from '@/src/lib/mcpClient';
import { upsertExtension } from '@/src/lib/swarmyServer';
import { isOAuthProviderId } from '@/convex/lib/oauthProviders';
import { assertOAuthAdmin } from '@/src/lib/oauth/convexStore';
import { OAuthRuntimeError, discoverProviderTools } from '@/src/lib/oauth/runtime';
import { convexErrorResponse, oauthRateLimited, providerFromParams } from '@/src/lib/oauth/http';

type Body = {
  key?: string;
  name?: string;
  endpointUrl?: string;
  authMode?: 'none' | 'api_key' | 'oauth';
  authProvider?: string;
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
  if (!key || !name) {
    return NextResponse.json(
      { ok: false, error: { code: 'BAD_REQUEST', message: 'key y name son obligatorios.' } },
      { status: 400 },
    );
  }
  const authMode = body.authMode ?? 'none';

  if (authMode === 'oauth') {
    return discoverOAuthExtension(req, body, { key, name, organizationId: session.organizationId, actorAddress: session.address });
  }

  const endpointUrl = body.endpointUrl?.trim();
  if (!endpointUrl) {
    return NextResponse.json(
      { ok: false, error: { code: 'BAD_REQUEST', message: 'endpointUrl es obligatorio salvo en authMode=oauth.' } },
      { status: 400 },
    );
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
