import { NextResponse } from 'next/server';
import { readSession } from '@/src/lib/sessionAuth';
import { listExtensionArtifacts } from '@/src/lib/swarmyServer';

/**
 * G5 — artefactos de la organización (metadata + URL autorizada).
 * La sesión de wallet resuelve la organización; nunca se acepta desde query.
 */
export async function GET(req: Request) {
  const session = readSession(req);
  if (!session?.organizationId) {
    return NextResponse.json(
      { ok: false, error: { code: 'UNAUTHORIZED', message: 'Requiere sesión con organización activa.' } },
      { status: 401 },
    );
  }
  const { searchParams } = new URL(req.url);
  const activityId = searchParams.get('activityId')?.trim();
  const extensionKey = searchParams.get('extensionKey')?.trim();
  const rawLimit = Number(searchParams.get('limit') ?? 20);
  try {
    const artifacts = await listExtensionArtifacts({
      organizationId: session.organizationId,
      actorAddress: session.address,
      ...(activityId ? { activityId } : {}),
      ...(extensionKey ? { extensionKey } : {}),
      limit: Number.isFinite(rawLimit) ? Math.max(1, Math.min(Math.trunc(rawLimit), 50)) : 20,
    });
    return NextResponse.json(
      { ok: true, artifacts },
      { headers: { 'Cache-Control': 'private, no-store' } },
    );
  } catch (error) {
    const forbidden = /forbidden|Rol insuficiente|no pertenece/i.test(String(error));
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: forbidden ? 'FORBIDDEN' : 'ARTIFACTS_LIST_FAILED',
          message: error instanceof Error ? error.message : 'No se pudieron listar los artefactos.',
        },
      },
      { status: forbidden ? 403 : 500 },
    );
  }
}
