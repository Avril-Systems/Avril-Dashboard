import { NextResponse } from 'next/server';
import { buildAuthorizationUrl } from '@/src/lib/oauth/client';
import { getOAuthClientConfig, resolveRedirectUri, OAuthConfigError } from '@/src/lib/oauth/config';
import { registerState } from '@/src/lib/oauth/convexStore';
import { isOAuthProviderId } from '@/convex/lib/oauthProviders';
import { createAuthorizationTransaction } from '@/src/lib/oauth/runtime';
import { sha256Hex } from '@/src/lib/oauth/tokenCipher';
import {
  OAUTH_STATE_TTL_SECONDS,
  buildOAuthStateCookie,
  oauthStateCookieName,
  sealStatePayload,
} from '@/src/lib/oauth/stateCookie';
import {
  convexErrorResponse,
  isSameOriginRequest,
  oauthError,
  oauthRateLimited,
  oauthSession,
  providerFromParams,
  sensitive,
} from '@/src/lib/oauth/http';

export const dynamic = 'force-dynamic';

/**
 * Inicia el consentimiento OAuth de la organización.
 *
 * - Exige sesión con organización activa y mismo origen.
 * - El rol admin lo revalida Convex al registrar el state.
 * - Guarda solo el hash del state; state y code_verifier van cifrados en cookie.
 */
export async function GET(req: Request, { params }: { params: { provider: string } }) {
  const provider = providerFromParams(params);
  if (!provider || !isOAuthProviderId(provider)) {
    return oauthError(404, 'UNSUPPORTED_PROVIDER', 'Proveedor OAuth no soportado.');
  }
  if (!isSameOriginRequest(req)) {
    return oauthError(403, 'CROSS_SITE_REQUEST', 'Inicia la conexión desde el Dashboard.');
  }
  const session = oauthSession(req);
  if (!session) {
    return oauthError(401, 'SESSION_REQUIRED', 'Requiere una sesión con organización activa.');
  }
  if (oauthRateLimited(req, `start:${provider}`, 10)) {
    return oauthError(429, 'RATE_LIMITED', 'Demasiados intentos de conexión.');
  }

  let config;
  try {
    config = getOAuthClientConfig(provider);
  } catch (error) {
    if (error instanceof OAuthConfigError) {
      return oauthError(503, 'OAUTH_NOT_CONFIGURED', 'La conexión OAuth no está configurada en el servidor.', {
        missing: error.missing,
      });
    }
    throw error;
  }

  const origin = new URL(req.url).origin;
  const redirectUri = resolveRedirectUri(provider, origin, config.redirectUri);
  const transaction = createAuthorizationTransaction();
  const expiresAt = Date.now() + OAUTH_STATE_TTL_SECONDS * 1000;

  try {
    await registerState({
      stateHash: sha256Hex(transaction.state),
      organizationId: session.organizationId,
      provider,
      actorAddress: session.address,
      redirectUri,
      expiresAt,
    });
  } catch (error) {
    return convexErrorResponse(error, 'OAUTH_STATE_FAILED');
  }

  const cookieName = oauthStateCookieName(provider);
  const cookieValue = sealStatePayload({
    state: transaction.state,
    verifier: transaction.verifier,
    provider,
    organizationId: session.organizationId,
    actorAddress: session.address,
    redirectUri,
    issuedAt: Date.now(),
  });

  const authorizationUrl = buildAuthorizationUrl(config, {
    redirectUri,
    state: transaction.state,
    codeChallenge: transaction.challenge,
  });

  const response = NextResponse.redirect(authorizationUrl, 302);
  const secure = new URL(req.url).protocol === 'https:';
  response.headers.append('Set-Cookie', buildOAuthStateCookie(cookieName, cookieValue, provider, secure));
  return sensitive(response);
}
