import { NextResponse } from 'next/server';
import { consumeState } from '@/src/lib/oauth/convexStore';
import { isOAuthProviderId } from '@/convex/lib/oauthProviders';
import { completeOAuthConnection } from '@/src/lib/oauth/runtime';
import { sha256Hex, timingSafeEqualString } from '@/src/lib/oauth/tokenCipher';
import {
  clearOAuthStateCookie,
  oauthStateCookieName,
  openStatePayload,
  readCookie,
} from '@/src/lib/oauth/stateCookie';
import { providerFromParams, sensitive } from '@/src/lib/oauth/http';

export const dynamic = 'force-dynamic';

/**
 * Callback del proveedor.
 *
 * Verifica cookie cifrada, state, proveedor, organización, actor y redirect_uri
 * antes de consumir el state (un solo uso) y canjear el código. Cualquier fallo
 * vuelve al Dashboard con un código estable, sin detalles del proveedor.
 */
export async function GET(req: Request, { params }: { params: { provider: string } }) {
  const provider = providerFromParams(params);
  const requestUrl = new URL(req.url);
  const origin = requestUrl.origin;

  const redirectWith = (status: 'connected' | 'error', reason?: string) => {
    const target = new URL('/agents/swarmy', origin);
    target.searchParams.set('oauth', status);
    target.searchParams.set('provider', provider ?? 'unknown');
    if (reason) target.searchParams.set('reason', reason);
    const response = NextResponse.redirect(target, 302);
    if (provider) {
      response.headers.append(
        'Set-Cookie',
        clearOAuthStateCookie(oauthStateCookieName(provider), provider, requestUrl.protocol === 'https:'),
      );
    }
    return sensitive(response);
  };

  if (!provider || !isOAuthProviderId(provider)) return redirectWith('error', 'unsupported_provider');

  const cookieName = oauthStateCookieName(provider);
  const payload = openStatePayload(readCookie(req, cookieName));
  if (!payload || payload.provider !== provider) return redirectWith('error', 'state_invalid');

  if (requestUrl.searchParams.get('error')) return redirectWith('error', 'provider_denied');

  const state = requestUrl.searchParams.get('state') ?? '';
  const code = requestUrl.searchParams.get('code') ?? '';
  if (!state || !code) return redirectWith('error', 'missing_code');
  if (!timingSafeEqualString(state, payload.state)) return redirectWith('error', 'state_mismatch');

  let consumed: Awaited<ReturnType<typeof consumeState>>;
  try {
    consumed = await consumeState(sha256Hex(state));
  } catch {
    return redirectWith('error', 'state_unavailable');
  }
  if (!consumed.ok) return redirectWith('error', consumed.code);
  if (
    consumed.provider !== provider ||
    consumed.organizationId !== payload.organizationId ||
    consumed.redirectUri !== payload.redirectUri ||
    consumed.actorAddress.toLowerCase() !== payload.actorAddress.toLowerCase()
  ) {
    return redirectWith('error', 'state_scope_mismatch');
  }

  try {
    await completeOAuthConnection({
      provider,
      code,
      codeVerifier: payload.verifier,
      redirectUri: consumed.redirectUri,
      organizationId: consumed.organizationId,
      actorAddress: consumed.actorAddress,
    });
  } catch {
    return redirectWith('error', 'exchange_failed');
  }

  return redirectWith('connected');
}
