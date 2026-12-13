import { NextResponse } from 'next/server';
import { readActiveOrg, sessionBelongsToOrg, unauthorizedResponse } from '@/src/lib/orgSession';
import { oauthError, oauthRateLimited, sensitive } from '@/src/lib/oauth/http';
import { isSafeId } from '@/src/lib/swarmyServer';
import { resolveActivityTablePage, ACTIVITY_TABLE_MAX_PAGE_SIZE } from '@/src/lib/activityTable';

export const dynamic = 'force-dynamic';

/** Página de un resultado almacenado; solo lee Convex, no llama al proveedor. */
export async function GET(req: Request) {
  const session = readActiveOrg(req);
  if (!session) return unauthorizedResponse();
  if (oauthRateLimited(req, 'activity-table', 120)) {
    return oauthError(429, 'RATE_LIMITED', 'Demasiadas páginas seguidas.');
  }

  const url = new URL(req.url);
  const activityId = url.searchParams.get('activityId')?.trim() ?? '';
  const sessionId = url.searchParams.get('sessionId')?.trim() ?? '';
  const page = Math.max(1, Math.trunc(Number(url.searchParams.get('page') ?? 1)) || 1);
  const pageSize = Math.min(
    ACTIVITY_TABLE_MAX_PAGE_SIZE,
    Math.max(1, Math.trunc(Number(url.searchParams.get('pageSize') ?? 25)) || 25),
  );
  if (!isSafeId(activityId) || !isSafeId(sessionId)) {
    return oauthError(400, 'BAD_REQUEST', 'activityId y sessionId son obligatorios.');
  }
  if (!(await sessionBelongsToOrg(sessionId, session.organizationId))) {
    return oauthError(403, 'FORBIDDEN', 'La sesión no pertenece a tu organización.');
  }

  const result = await resolveActivityTablePage({
    activityId,
    organizationId: session.organizationId,
    sessionId,
    page,
    pageSize,
  }).catch(() => null);
  if (!result) return oauthError(404, 'ACTIVITY_NOT_FOUND', 'La actividad no está disponible.');
  return sensitive(NextResponse.json({ ok: true, ...result }));
}
