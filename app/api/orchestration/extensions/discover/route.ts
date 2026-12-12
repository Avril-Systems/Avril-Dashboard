import { NextResponse } from 'next/server';
import { readSession } from '@/src/lib/sessionAuth';
import { guardRequest, upsertExtension } from '@/src/lib/swarmyServer';
import { connectMcp } from '@/src/lib/mcpClient';
import {
  DIGITALOCEAN_MCP_ENDPOINT,
} from '@/src/lib/digitalOceanOAuth';
import { getDigitalOceanMcpAuthorization } from '@/src/lib/digitalOceanOAuthStore';
import { discoverDigitalOceanGateway } from '@/src/lib/digitalOceanGatewayRuntime';
import { normalizeEndpoint } from '@/convex/lib/extensionPolicy';

type Body = {
  key?: string;
  name?: string;
  endpointUrl?: string;
  authMode?: 'none' | 'api_key';
  authHeaderName?: string;
};

function gatewayFailure(error: unknown) {
  const classification = error && typeof error === 'object' && 'classification' in error
    ? String((error as { classification?: unknown }).classification ?? 'gateway_unavailable')
    : 'gateway_unavailable';
  const missing = classification === 'oauth_token_missing';
  const refresh = classification === 'oauth_refresh_failed';
  return NextResponse.json(
    {
      ok: false,
      error: {
        code: missing ? 'DIGITALOCEAN_OAUTH_REQUIRED' : refresh ? 'DIGITALOCEAN_OAUTH_REFRESH_FAILED' : 'DIGITALOCEAN_DISCOVERY_FAILED',
        classification,
        httpStatus: error && typeof error === 'object' && 'httpStatus' in error ? (error as { httpStatus?: number }).httpStatus ?? null : null,
      },
    },
    { status: missing ? 409 : refresh ? 503 : 502 },
  );
}

/** Discover MCP tools. DigitalOcean always uses the owner's server-side OAuth token and fixed endpoint. */
export async function POST(req: Request) {
  const denied = guardRequest(req, 'extensions-discover', 20);
  if (denied) return denied;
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
  const requestedEndpoint = body.endpointUrl?.trim();
  if (!key || !name || !requestedEndpoint) {
    return NextResponse.json(
      { ok: false, error: { code: 'BAD_REQUEST', message: 'key, name y endpointUrl son obligatorios.' } },
      { status: 400 },
    );
  }

  const digitalOcean = normalizeEndpoint(requestedEndpoint) === DIGITALOCEAN_MCP_ENDPOINT;
  let endpointUrl = requestedEndpoint;
  let authMode: 'none' | 'api_key' = body.authMode ?? 'none';
  let discovered: Array<{ name: string; permission: 'read' | 'write'; requiresHumanApproval: boolean }>;

  if (digitalOcean) {
    try {
      const result = await discoverDigitalOceanGateway(session.address, {
        getAuthorization: getDigitalOceanMcpAuthorization,
        connectMcp,
      });
      endpointUrl = DIGITALOCEAN_MCP_ENDPOINT;
      authMode = 'none'; // OAuth is bound to the signed-in owner, never a browser-provided credential.
      discovered = result.tools;
      if (!discovered.length) return NextResponse.json({ ok: false, error: { code: 'MCP_NO_ALLOWED_TOOLS' } }, { status: 422 });
    } catch (error) {
      return gatewayFailure(error);
    }
  } else {
    if (authMode === 'api_key') {
      return NextResponse.json(
        { ok: false, error: { code: 'MCP_AUTH_NOT_IMPLEMENTED', message: 'api_key requiere el gestor de secretos por organización.' } },
        { status: 501 },
      );
    }
    const connection = await connectMcp(endpointUrl, 12_000);
    if (!connection.ok) {
      return NextResponse.json(
        { ok: false, error: { code: 'MCP_DISCOVERY_FAILED', kind: connection.kind }, httpStatus: connection.httpStatus ?? null },
        { status: 502 },
      );
    }
    const listed = await connection.data.listTools();
    if (!listed.ok) {
      return NextResponse.json(
        { ok: false, error: { code: 'MCP_DISCOVERY_FAILED', kind: listed.kind }, httpStatus: listed.httpStatus ?? null },
        { status: 502 },
      );
    }
    discovered = listed.data
      .filter((tool) => tool.name.trim())
      .map((tool) => {
        const readOnly = tool.annotations?.readOnlyHint === true && tool.annotations?.destructiveHint !== true;
        return { name: tool.name, permission: readOnly ? 'read' as const : 'write' as const, requiresHumanApproval: !readOnly };
      });
  }

  if (!discovered.length) {
    return NextResponse.json({ ok: false, error: { code: 'MCP_NO_TOOLS', message: 'El servidor MCP no expuso tools permitidas.' } }, { status: 422 });
  }

  try {
    const saved = await upsertExtension({
      organizationId: session.organizationId,
      key,
      name,
      type: 'mcp',
      endpointUrl,
      authMode,
      ...(body.authHeaderName && !digitalOcean ? { authHeaderName: body.authHeaderName } : {}),
      tools: discovered,
      enabled: true,
      actorAddress: session.address,
    });
    return NextResponse.json({
      ok: true,
      extensionId: saved.extensionId,
      created: saved.created,
      tools: discovered,
      note: 'Descubrimiento real registrado. Asigna explícitamente la herramienta permitida a un agente.',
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
