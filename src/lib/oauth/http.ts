/**
 * Utilidades HTTP compartidas por las rutas OAuth.
 *
 * Las respuestas sensibles nunca se cachean ni filtran el referer. Los errores
 * solo exponen códigos estables: ni cuerpos del proveedor ni nombres de
 * variables con valor.
 */

import { NextResponse } from 'next/server';
import { readSession } from '../sessionAuth.ts';
import { getClientIp, hitRateLimit } from '../apiSecurity.ts';

export type OAuthHttpContext = { address: string; organizationId: string };

export function sensitive<T extends Response>(response: T): T {
  response.headers.set('Cache-Control', 'no-store');
  response.headers.set('Referrer-Policy', 'no-referrer');
  return response;
}

export function oauthError(
  status: number,
  code: string,
  message: string,
  extra: Record<string, unknown> = {},
): NextResponse {
  return sensitive(
    NextResponse.json(
      { ok: false, error: { code, message, ...extra } },
      { status },
    ),
  ) as NextResponse;
}

/** Sesión con organización activa; `null` si falta cualquiera de las dos. */
export function oauthSession(req: Request): OAuthHttpContext | null {
  const session = readSession(req);
  if (!session?.address || !session.organizationId) return null;
  return { address: session.address.toLowerCase(), organizationId: session.organizationId };
}

/**
 * Solo se acepta iniciar el flujo desde el mismo origen: evita que un tercero
 * fuerce una conexión OAuth en nombre del usuario (login CSRF).
 */
export function isSameOriginRequest(req: Request): boolean {
  const fetchSite = req.headers.get('sec-fetch-site');
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') return false;
  const origin = req.headers.get('origin');
  if (!origin) return fetchSite === 'same-origin' || fetchSite === 'none';
  try {
    return new URL(origin).origin === new URL(req.url).origin;
  } catch {
    return false;
  }
}

/** Rate limit por IP compartido con el resto del Dashboard. */
export function oauthRateLimited(req: Request, bucket: string, limit: number): boolean {
  return hitRateLimit(`oauth:${bucket}:${getClientIp(req)}`, limit);
}

export function providerFromParams(params: { provider?: string } | undefined): string | null {
  const value = params?.provider;
  return typeof value === 'string' && /^[a-z][a-z0-9-]{1,32}$/.test(value) ? value : null;
}

/** Traduce errores de Convex/servidor a respuestas estables sin filtrar detalles. */
export function convexErrorResponse(error: unknown, fallbackCode = 'OAUTH_FAILED'): NextResponse {
  const message = error instanceof Error ? error.message : String(error);
  if (/forbidden|Rol insuficiente|no pertenece/i.test(message)) {
    return oauthError(403, 'FORBIDDEN', 'Tu rol no permite esta operación sobre la conexión OAuth.');
  }
  if (/unauthorized|server secret/i.test(message)) {
    return oauthError(500, 'SERVER_CONFIG', 'El servidor no está configurado para OAuth.');
  }
  return oauthError(400, fallbackCode, 'No se pudo completar la operación OAuth.');
}
