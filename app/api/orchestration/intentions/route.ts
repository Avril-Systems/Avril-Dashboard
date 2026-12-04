import { forbiddenResponse, orgRequiredResponse, readActiveOrg, sessionBelongsToOrg } from '@/src/lib/orgSession';
import { NextResponse } from 'next/server';
import { getSessionIntentions } from '@/src/lib/convexServer';
import { getClientIp, hitRateLimit } from '@/src/lib/apiSecurity';
import { errorResponse, isSafeId } from '@/src/lib/swarmyServer';

/**
 * GET /api/orchestration/intentions?sessionId=
 *
 * Intención general y particulares persistidas de una sesión. Solo lectura;
 * reutiliza la autenticación del dashboard.
 */
export async function GET(req: Request) {
  try {
    const sessionId = new URL(req.url).searchParams.get('sessionId')?.trim();
    if (!isSafeId(sessionId)) {
      return NextResponse.json(
        { ok: false, error: { code: 'BAD_REQUEST', message: 'sessionId es obligatorio' } },
        { status: 400 }
      );
    }

    const org = readActiveOrg(req);
    if (!org) return orgRequiredResponse();
    if (hitRateLimit(`orbit:intentions:${getClientIp(req)}`, 120)) {
      return NextResponse.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Rate limit' } }, { status: 429 });
    }
    if (!(await sessionBelongsToOrg(sessionId, org.organizationId))) return forbiddenResponse();

    const intentions = await getSessionIntentions({ sessionId });
    return NextResponse.json({ ok: true, sessionId, ...intentions });
  } catch (err) {
    return errorResponse(err, 'INTENTIONS_FETCH_FAILED');
  }
}
