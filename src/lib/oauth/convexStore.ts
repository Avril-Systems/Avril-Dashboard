/**
 * Acceso server-side a las funciones Convex de OAuth.
 *
 * No importa nada de Next: lo usan las rutas de `app/api/oauth/*` y el worker
 * (`script/harness-activity-adapters.mjs`). Todo va con el secreto de servidor.
 */

import { ConvexHttpClient } from 'convex/browser';
import { noStoreFetch } from '../noStoreFetch.ts';
import { anyApi } from 'convex/server';
import { OAuthConfigError } from './config.ts';

export type SealedToken = { ciphertext: string; iv: string; tag: string };

export type OAuthConnectionRow = {
  connectionId: string;
  organizationId: string;
  provider: string;
  status: 'active' | 'error' | 'reauth_required' | 'revoked';
  endpointUrl: string;
  scope: string;
  expiresAt: number;
  accessToken: SealedToken;
  refreshToken: SealedToken | null;
  refreshLeaseId: string | null;
  refreshLeaseExpiresAt: number | null;
  lastRefreshedAt: string | null;
  lastError: string | null;
};

type ConvexConfig = { url: string; serverSecret: string };

function getConfig(): ConvexConfig {
  const url = process.env.SWARMY_CONVEX_URL ?? process.env.CONVEX_URL ?? process.env.NEXT_PUBLIC_CONVEX_URL ?? '';
  const serverSecret = process.env.SWARMY_CONVEX_SERVER_SECRET ?? process.env.CONVEX_SERVER_SECRET ?? '';
  const missing: string[] = [];
  if (!url) missing.push('SWARMY_CONVEX_URL');
  if (!serverSecret) missing.push('SWARMY_CONVEX_SERVER_SECRET');
  if (missing.length) throw new OAuthConfigError('Convex no configurado.', missing);
  return { url, serverSecret };
}

function client(): ConvexHttpClient {
  const c = getConfig();
  return new ConvexHttpClient(c.url, { fetch: noStoreFetch });
}

export async function getConnection(organizationId: string, provider: string): Promise<OAuthConnectionRow | null> {
  const c = getConfig();
  return (await client().query(anyApi.oauth.getOAuthConnectionServer, {
    serverSecret: c.serverSecret,
    organizationId,
    provider,
  })) as OAuthConnectionRow | null;
}

export async function getConnectionForAdmin(input: {
  organizationId: string;
  provider: string;
  actorAddress: string;
}): Promise<{
  connectionId: string;
  endpointUrl: string;
  status: string;
  accessToken: SealedToken;
  refreshToken: SealedToken | null;
} | null> {
  const c = getConfig();
  return (await client().query(anyApi.oauth.getOAuthConnectionForAdminServer, {
    serverSecret: c.serverSecret,
    ...input,
  })) as {
    connectionId: string;
    endpointUrl: string;
    status: string;
    accessToken: SealedToken;
    refreshToken: SealedToken | null;
  } | null;
}

export async function registerState(input: {
  stateHash: string;
  organizationId: string;
  provider: string;
  actorAddress: string;
  redirectUri: string;
  expiresAt: number;
}): Promise<void> {
  const c = getConfig();
  await client().mutation(anyApi.oauth.registerOAuthStateServer, {
    serverSecret: c.serverSecret,
    ...input,
  });
}

export async function consumeState(stateHash: string): Promise<
  | { ok: true; organizationId: string; provider: string; actorAddress: string; redirectUri: string }
  | { ok: false; code: string }
> {
  const c = getConfig();
  return (await client().mutation(anyApi.oauth.consumeOAuthStateServer, {
    serverSecret: c.serverSecret,
    stateHash,
  })) as
    | { ok: true; organizationId: string; provider: string; actorAddress: string; redirectUri: string }
    | { ok: false; code: string };
}

/** Falla si el actor no es admin de la organización. */
export async function assertOAuthAdmin(organizationId: string, actorAddress: string): Promise<void> {
  const c = getConfig();
  await client().query(anyApi.oauth.assertOAuthAdminServer, {
    serverSecret: c.serverSecret,
    organizationId,
    actorAddress,
  });
}

export async function upsertConnection(input: {
  organizationId: string;
  provider: string;
  actorAddress: string;
  ownerAddress: string;
  endpointUrl: string;
  scope: string;
  expiresAt: number;
  accessToken: SealedToken;
  refreshToken?: SealedToken;
  externalAccountId?: string;
  externalTeamId?: string;
  accountLabel?: string;
}): Promise<{ connectionId: string; created: boolean }> {
  const c = getConfig();
  return (await client().mutation(anyApi.oauth.upsertOAuthConnectionServer, {
    serverSecret: c.serverSecret,
    ...input,
  })) as { connectionId: string; created: boolean };
}

export async function deleteConnection(input: {
  organizationId: string;
  provider: string;
  actorAddress: string;
}): Promise<boolean> {
  const c = getConfig();
  const result = (await client().mutation(anyApi.oauth.deleteOAuthConnectionServer, {
    serverSecret: c.serverSecret,
    ...input,
  })) as { deleted: boolean };
  return result.deleted;
}

export async function listConnections(organizationId: string, actorAddress: string): Promise<
  Array<{
    provider: string;
    status: string;
    accountLabel: string | null;
    scope: string;
    endpointUrl: string;
    expiresAt: number;
    updatedAt: string;
    lastError: string | null;
  }>
> {
  const c = getConfig();
  return (await client().query(anyApi.oauth.listOAuthConnectionsServer, {
    serverSecret: c.serverSecret,
    organizationId,
    actorAddress,
  })) as Array<{
    provider: string;
    status: string;
    accountLabel: string | null;
    scope: string;
    endpointUrl: string;
    expiresAt: number;
    updatedAt: string;
    lastError: string | null;
  }>;
}

export async function claimRefresh(
  connectionId: string,
  leaseId: string,
): Promise<{ claimed: true } | { claimed: false; code: string; retryAt?: number }> {
  const c = getConfig();
  return (await client().mutation(anyApi.oauth.claimOAuthRefreshServer, {
    serverSecret: c.serverSecret,
    connectionId,
    leaseId,
  })) as { claimed: true } | { claimed: false; code: string; retryAt?: number };
}

export async function commitRefresh(input: {
  connectionId: string;
  leaseId: string;
  accessToken: SealedToken;
  refreshToken?: SealedToken;
  expiresAt: number;
  scope?: string;
}): Promise<void> {
  const c = getConfig();
  await client().mutation(anyApi.oauth.commitOAuthRefreshServer, {
    serverSecret: c.serverSecret,
    ...input,
  });
}

export async function releaseRefresh(connectionId: string, leaseId: string, error?: string): Promise<void> {
  const c = getConfig();
  await client().mutation(anyApi.oauth.releaseOAuthRefreshServer, {
    serverSecret: c.serverSecret,
    connectionId,
    leaseId,
    ...(error ? { error } : {}),
  });
}

export async function markConnectionError(connectionId: string, error: string): Promise<void> {
  const c = getConfig();
  await client().mutation(anyApi.oauth.markOAuthConnectionErrorServer, {
    serverSecret: c.serverSecret,
    connectionId,
    error,
  });
}
