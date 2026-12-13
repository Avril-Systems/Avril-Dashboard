import { NextResponse } from 'next/server';
import { readSession } from '@/src/lib/sessionAuth';
import { getExtensionArtifact } from '@/src/lib/swarmyServer';

/**
 * G5 — visualización/descarga de un artefacto.
 *
 * La consulta Convex valida organización, estado y retención. El binario se
 * proxya para forzar `Content-Disposition` y no exponer `storageId`.
 */
export async function GET(req: Request, { params }: { params: { artifactId: string } }) {
  const session = readSession(req);
  if (!session?.organizationId) {
    return NextResponse.json(
      { ok: false, error: { code: 'UNAUTHORIZED', message: 'Requiere sesión con organización activa.' } },
      { status: 401 },
    );
  }
  const artifactId = params.artifactId?.trim();
  if (!artifactId) {
    return NextResponse.json(
      { ok: false, error: { code: 'BAD_REQUEST', message: 'artifactId es obligatorio.' } },
      { status: 400 },
    );
  }
  let artifact;
  try {
    artifact = await getExtensionArtifact({ artifactId, actorAddress: session.address });
  } catch (error) {
    const forbidden = /forbidden|Rol insuficiente|no pertenece/i.test(String(error));
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: forbidden ? 'FORBIDDEN' : 'ARTIFACT_READ_FAILED',
          message: error instanceof Error ? error.message : 'No se pudo leer el artefacto.',
        },
      },
      { status: forbidden ? 403 : 500 },
    );
  }
  if (!artifact || !artifact.url) {
    return NextResponse.json(
      { ok: false, error: { code: 'NOT_FOUND', message: 'Artefacto inexistente o expirado.' } },
      { status: 404 },
    );
  }

  const url = new URL(artifact.url);
  if (url.protocol !== 'https:' || url.username || url.password) {
    return NextResponse.json(
      { ok: false, error: { code: 'INVALID_URL', message: 'URL de almacenamiento inválida.' } },
      { status: 502 },
    );
  }
  const upstream = await fetch(url, { cache: 'no-store' });
  if (!upstream.ok || !upstream.body) {
    return NextResponse.json(
      { ok: false, error: { code: 'STORAGE_READ_FAILED', message: 'No se pudo leer el binario.' } },
      { status: 502 },
    );
  }
  const download = new URL(req.url).searchParams.get('download') === '1';
  const filename = artifact.name.replace(/[^A-Za-z0-9._ -]/g, '_').slice(0, 120) || 'artifact';
  return new Response(upstream.body, {
    status: 200,
    headers: {
      'Content-Type': artifact.mimeType,
      'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${filename}"`,
      ...(upstream.headers.get('content-length')
        ? { 'Content-Length': String(upstream.headers.get('content-length')) }
        : {}),
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
