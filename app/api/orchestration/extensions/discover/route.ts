import { NextResponse } from 'next/server';
import { readSession } from '@/src/lib/sessionAuth';
import { connectMcp } from '@/src/lib/mcpClient';
import { assertExtensionAdmin, upsertExtension } from '@/src/lib/swarmyServer';
import { isGatewayProviderId } from '@/convex/lib/gatewayProviders';
import {
  GatewayConfigError,
  GatewayRuntimeError,
  discoverGatewayTools,
} from '@/src/lib/gateway/digitalOceanGateway';

type Body = {
  key?: string;
  name?: string;
  endpointUrl?: string;
  authMode?: 'none' | 'api_key' | 'gateway';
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
  const endpointUrl = body.endpointUrl?.trim();
  if (!key || !name || !endpointUrl) {
    return NextResponse.json(
      { ok: false, error: { code: 'BAD_REQUEST', message: 'key, name y endpointUrl son obligatorios.' } },
      { status: 400 },
    );
  }
  const authMode = body.authMode ?? 'none';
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
 * Descubrimiento con gateway gestionado por Avril.
 *
 * No acepta credenciales del cliente: usa el token de servicio del servidor y
 * el actor del endpoint. Solo registra tools read-only (los meta-tools de
 * invocación/ejecución quedan fuera).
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
      tools: discovered.tools,
      discovered: discovered.total,
      note: 'Solo se registraron tools read-only del gateway. Asígnalas a un agente con el toggle existente.',
    });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: { code: 'MCP_REGISTER_FAILED', message: 'No se pudo registrar la capacidad.' } },
      { status: 400 },
    );
  }
}
