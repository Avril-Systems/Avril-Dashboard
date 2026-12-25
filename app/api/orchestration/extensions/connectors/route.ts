import { NextResponse } from 'next/server';
import { readSession } from '@/src/lib/sessionAuth';
import { listExtensions, upsertExtension } from '@/src/lib/swarmyServer';

export const dynamic = 'force-dynamic';

/**
 * Los scripts E2E de extensions registran fixtures contra el deployment dev y
 * no los limpian. No son conectores reales de la organización: se ocultan del
 * catálogo para no mezclarlos con las integraciones configuradas a mano.
 */
const TEST_CONNECTOR_PREFIXES = ['e2e-', 'fixture-', 'venice-mock-'];
const TEST_CONNECTOR_KEYS = new Set(['you-free', 'you-free-write', 'you-free-viewer', 'evil']);

function isTestConnector(row: { key: string; name: string }): boolean {
  const key = row.key.toLowerCase();
  const name = row.name.toLowerCase();
  return (
    TEST_CONNECTOR_KEYS.has(key) ||
    TEST_CONNECTOR_PREFIXES.some((prefix) => key.startsWith(prefix)) ||
    name.startsWith('e2e ') ||
    name.startsWith('fixture ') ||
    name.startsWith('venice mock ')
  );
}

/**
 * Conectores MCP registrados por la organización (sin secretos).
 *
 * Excluye los packs gestionados por OAuth de Google y el gateway de DigitalOcean:
 * esos se listan aparte en Ajustes → Conectores con su propio flujo.
 */
export async function GET(req: Request) {
  const session = readSession(req);
  if (!session?.organizationId) {
    return NextResponse.json(
      { ok: false, error: { code: 'UNAUTHORIZED', message: 'Requiere sesión con organización activa.' } },
      { status: 401 },
    );
  }

  try {
    const rows = await listExtensions(session.organizationId, session.address);
    const connectors = rows
      .filter((row) => row.type === 'mcp')
      .filter((row) => row.authProvider !== 'google' && row.key !== 'digitalocean-action-gateway')
      .filter((row) => !isTestConnector(row))
      .map((row) => ({
        extensionId: row.extensionId,
        key: row.key,
        name: row.name,
        endpointUrl: row.endpointUrl ?? null,
        transport: row.transport ?? 'http',
        authMode: row.authMode,
        enabled: row.enabled,
        canToggle: (row.transport ?? 'http') === 'http' && row.authMode === 'none',
        toolCount: row.tools.length,
        writeToolCount: row.tools.filter(
          (tool) => tool.permission === 'write' || tool.requiresHumanApproval,
        ).length,
      }));

    return NextResponse.json({ ok: true, connectors });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudieron listar los conectores.';
    const forbidden = /forbidden|Rol insuficiente|no pertenece/i.test(message);
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: forbidden ? 'FORBIDDEN' : 'CONNECTORS_LIST_FAILED',
          message: message.slice(0, 300),
        },
      },
      { status: forbidden ? 403 : 502 },
    );
  }
}

type PatchBody = { extensionId?: string; enabled?: boolean };

/**
 * Conecta o desconecta un conector MCP personalizado (capability `enabled`).
 *
 * Reutiliza `upsertExtensionServer` (ya desplegado) reenviando las tools
 * registradas. Solo se permite en conectores HTTP con `authMode=none`:
 * los packs OAuth, los stdio y los que usan credenciales tienen su propio flujo.
 */
export async function PATCH(req: Request) {
  const session = readSession(req);
  if (!session?.organizationId) {
    return NextResponse.json(
      { ok: false, error: { code: 'UNAUTHORIZED', message: 'Requiere sesión con organización activa.' } },
      { status: 401 },
    );
  }

  let body: PatchBody;
  try {
    body = (await req.json()) as PatchBody;
  } catch {
    return NextResponse.json(
      { ok: false, error: { code: 'BAD_REQUEST', message: 'JSON inválido.' } },
      { status: 400 },
    );
  }

  const extensionId = body.extensionId?.trim();
  const enabled = body.enabled;
  if (!extensionId || typeof enabled !== 'boolean') {
    return NextResponse.json(
      {
        ok: false,
        error: { code: 'BAD_REQUEST', message: 'extensionId y enabled son obligatorios.' },
      },
      { status: 400 },
    );
  }

  try {
    const rows = await listExtensions(session.organizationId, session.address);
    const row = rows.find((item) => item.extensionId === extensionId);
    if (!row) {
      return NextResponse.json(
        { ok: false, error: { code: 'NOT_FOUND', message: 'El conector no existe en esta organización.' } },
        { status: 404 },
      );
    }

    const exposed =
      row.type === 'mcp' && row.authProvider !== 'google' && row.key !== 'digitalocean-action-gateway';
    const toggleable = (row.transport ?? 'http') === 'http' && row.authMode === 'none' && row.endpointUrl;
    if (!exposed || !toggleable) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: 'CONNECTOR_NOT_TOGGLEABLE',
            message: 'Este conector se administra desde su flujo de conexión.',
          },
        },
        { status: 400 },
      );
    }

    await upsertExtension({
      organizationId: session.organizationId,
      key: row.key,
      name: row.name,
      type: 'mcp',
      endpointUrl: row.endpointUrl,
      transport: 'http',
      authMode: 'none',
      tools: row.tools,
      enabled,
      actorAddress: session.address,
    });

    return NextResponse.json({ ok: true, extensionId: row.extensionId, enabled });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo actualizar el conector.';
    const forbidden = /forbidden|Rol insuficiente|no pertenece/i.test(message);
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: forbidden ? 'FORBIDDEN' : 'CONNECTOR_UPDATE_FAILED',
          message: forbidden ? 'Tu rol no permite actualizar conectores.' : message.slice(0, 300),
        },
      },
      { status: forbidden ? 403 : 400 },
    );
  }
}
