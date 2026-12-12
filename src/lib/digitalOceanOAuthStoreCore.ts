import crypto from 'node:crypto';
import { ConvexHttpClient } from 'convex/browser';
import { anyApi } from 'convex/server';
import {
  DIGITALOCEAN_ACTOR_ID,
  DIGITALOCEAN_MCP_ENDPOINT,
  decryptDigitalOceanTokenSet,
  encryptDigitalOceanTokenSet,
  getDigitalOceanEncryptionKey,
  getDigitalOceanOAuthConfig,
  refreshDigitalOceanTokenSet,
} from './digitalOceanOAuth.ts';
import type { DigitalOceanTokenSet, PkceTransaction } from './digitalOceanOAuth.ts';

type StoredTokenCiphertext = {
  owner: string;
  endpoint: typeof DIGITALOCEAN_MCP_ENDPOINT;
  scope: 'read';
  expiresAt: number;
  encryptedVersion: 1;
  iv: string;
  tag: string;
  ciphertext: string;
  refreshLockId?: string;
  refreshLockExpiresAt?: number;
};

function makeConvexClient() {
  const url = process.env.SWARMY_CONVEX_URL ?? process.env.CONVEX_URL ?? process.env.NEXT_PUBLIC_CONVEX_URL ?? '';
  const serverSecret = process.env.SWARMY_CONVEX_SERVER_SECRET ?? process.env.CONVEX_SERVER_SECRET ?? '';
  if (!url || !serverSecret) throw new Error('DigitalOcean OAuth storage is not configured.');
  return { client: new ConvexHttpClient(url), serverSecret };
}

export async function storeDigitalOceanTokenSet(tokens: DigitalOceanTokenSet): Promise<void> {
  const { client, serverSecret } = makeConvexClient();
  const normalizedTokens = { ...tokens, owner: tokens.owner.toLowerCase() };
  const encrypted = encryptDigitalOceanTokenSet(normalizedTokens, getDigitalOceanEncryptionKey());
  try {
    await client.action(anyApi.digitalOceanOAuth.storeCiphertext, {
      serverSecret,
      owner: tokens.owner.toLowerCase(),
      endpoint: DIGITALOCEAN_MCP_ENDPOINT,
      scope: 'read',
      expiresAt: tokens.expiresAt,
      encrypted: {
        encryptedVersion: encrypted.version,
        iv: encrypted.iv,
        tag: encrypted.tag,
        ciphertext: encrypted.ciphertext,
      },
    });
  } catch {
    throw new Error('DigitalOcean OAuth credentials could not be stored.');
  }
}

function encryptedRecord(tokens: DigitalOceanTokenSet) {
  const normalizedTokens = { ...tokens, owner: tokens.owner.toLowerCase() };
  const encrypted = encryptDigitalOceanTokenSet(normalizedTokens, getDigitalOceanEncryptionKey());
  return {
    owner: tokens.owner.toLowerCase(),
    endpoint: DIGITALOCEAN_MCP_ENDPOINT,
    scope: 'read' as const,
    expiresAt: tokens.expiresAt,
    encrypted: {
      encryptedVersion: encrypted.version,
      iv: encrypted.iv,
      tag: encrypted.tag,
      ciphertext: encrypted.ciphertext,
    },
  };
}

function decryptRecord(record: StoredTokenCiphertext, owner: string): DigitalOceanTokenSet {
  const decrypted = decryptDigitalOceanTokenSet(
    { version: record.encryptedVersion, iv: record.iv, tag: record.tag, ciphertext: record.ciphertext },
    getDigitalOceanEncryptionKey(),
    owner.toLowerCase(),
    DIGITALOCEAN_MCP_ENDPOINT,
  );
  if (decrypted.expiresAt !== record.expiresAt || decrypted.scope !== record.scope) {
    throw new Error('DigitalOcean OAuth credential metadata is invalid.');
  }
  return decrypted;
}

async function getStoredRecord(owner: string): Promise<StoredTokenCiphertext | null> {
  const normalizedOwner = owner.toLowerCase();
  const { client, serverSecret } = makeConvexClient();
  try {
    return await client.action(anyApi.digitalOceanOAuth.readCiphertext, {
      serverSecret,
      owner: normalizedOwner,
      endpoint: DIGITALOCEAN_MCP_ENDPOINT,
    }) as StoredTokenCiphertext | null;
  } catch {
    throw new Error('DigitalOcean OAuth credentials could not be loaded.');
  }
}

async function commitRefreshedTokenSet(tokens: DigitalOceanTokenSet, lockId: string, lockExpiresAt: number): Promise<boolean> {
  const { client, serverSecret } = makeConvexClient();
  const record = encryptedRecord(tokens);
  const args = {
      serverSecret,
      ...record,
      lockId,
      lockExpiresAt,
    };
  try {
    return await client.action(anyApi.digitalOceanOAuth.commitRefresh, args) as boolean;
  } catch {
    // Retrying this compare-and-swap is safe if the first response was lost:
    // it either commits under the same lease or reports that the lease is gone.
    try {
      return await client.action(anyApi.digitalOceanOAuth.commitRefresh, args) as boolean;
    } catch {
      throw new Error('DigitalOcean OAuth credentials could not be refreshed.');
    }
  }
}

function hashOAuthState(state: string): string {
  return crypto.createHash('sha256').update(state, 'utf8').digest('hex');
}

export async function registerDigitalOceanOAuthState(transaction: PkceTransaction): Promise<void> {
  const { client, serverSecret } = makeConvexClient();
  try {
    await client.action(anyApi.digitalOceanOAuth.registerOAuthState, {
      serverSecret,
      owner: transaction.owner.toLowerCase(),
      stateHash: hashOAuthState(transaction.state),
      expiresAt: transaction.expiresAt,
    });
  } catch {
    throw new Error('DigitalOcean OAuth state could not be registered.');
  }
}

export async function consumeDigitalOceanOAuthState(owner: string, state: string): Promise<boolean> {
  const { client, serverSecret } = makeConvexClient();
  try {
    return await client.action(anyApi.digitalOceanOAuth.consumeOAuthState, {
      serverSecret,
      owner: owner.toLowerCase(),
      stateHash: hashOAuthState(state),
    }) as boolean;
  } catch {
    throw new Error('DigitalOcean OAuth state could not be consumed.');
  }
}

async function releaseRefresh(owner: string, lockId: string): Promise<void> {
  const { client, serverSecret } = makeConvexClient();
  await client.action(anyApi.digitalOceanOAuth.releaseRefresh, {
    serverSecret,
    owner: owner.toLowerCase(),
    endpoint: DIGITALOCEAN_MCP_ENDPOINT,
    lockId,
  });
}

async function getDigitalOceanTokenSet(owner: string): Promise<DigitalOceanTokenSet | null> {
  const normalizedOwner = owner.toLowerCase();
  const record = await getStoredRecord(normalizedOwner);
  if (!record) return null;
  return decryptRecord(record, normalizedOwner);
}

/** Reports only whether a valid encrypted connection exists for this operator wallet. */
export async function hasDigitalOceanOAuthConnection(owner: string): Promise<boolean> {
  return (await getDigitalOceanTokenSet(owner)) !== null;
}

export async function getDigitalOceanMcpAuthorization(
  owner: string,
  options: { fetcher?: typeof fetch; now?: number } = {},
) {
  const now = options.now ?? Date.now();
  let tokens = await getDigitalOceanTokenSet(owner);
  if (!tokens) throw new Error('DigitalOcean OAuth connection is required.');

  if (tokens.expiresAt <= now + 60_000) {
    const { clientId } = getDigitalOceanOAuthConfig();
    const lockId = crypto.randomUUID();
    const { client, serverSecret } = makeConvexClient();
    let claimed: StoredTokenCiphertext | null;
    try {
      claimed = await client.action(anyApi.digitalOceanOAuth.claimRefresh, {
        serverSecret,
        owner: owner.toLowerCase(),
        endpoint: DIGITALOCEAN_MCP_ENDPOINT,
        lockId,
        expectedExpiresAt: tokens.expiresAt,
      }) as StoredTokenCiphertext | null;
    } catch {
      throw new Error('DigitalOcean OAuth refresh could not be started.');
    }

    if (!claimed) {
      const latest = await getDigitalOceanTokenSet(owner);
      if (latest && latest.expiresAt > Date.now() + 60_000) tokens = latest;
      else throw new Error('DigitalOcean OAuth refresh is already in progress. Retry shortly.');
    } else {
      let refreshed: DigitalOceanTokenSet;
      try {
        const current = decryptRecord(claimed, owner);
        refreshed = await refreshDigitalOceanTokenSet({
          current,
          clientId,
          ...(options.fetcher ? { fetcher: options.fetcher } : {}),
          now,
        });
      } catch (error) {
        try { await releaseRefresh(owner, lockId); } catch { /* The bounded lease will expire automatically. */ }
        throw error;
      }
      const lockExpiresAt = claimed.refreshLockExpiresAt;
      if (typeof lockExpiresAt !== 'number' || !Number.isSafeInteger(lockExpiresAt)) {
        try { await releaseRefresh(owner, lockId); } catch { /* The bounded lease will expire automatically. */ }
        throw new Error('DigitalOcean OAuth refresh lease is invalid.');
      }
      const committed = await commitRefreshedTokenSet(refreshed, lockId, lockExpiresAt);
      if (!committed) {
        const latest = await getDigitalOceanTokenSet(owner);
        if (!latest || latest.expiresAt <= Date.now() + 60_000) {
          throw new Error('DigitalOcean OAuth refresh lost its lease. Retry the connection.');
        }
        tokens = latest;
      } else {
        tokens = refreshed;
      }
    }
  }

  return { bearerToken: tokens.accessToken, actorId: DIGITALOCEAN_ACTOR_ID, owner: owner.toLowerCase() };
}

/** Deletes this owner's encrypted local token row; this does not revoke the remote OAuth grant. */
export async function disconnectDigitalOceanOAuth(owner: string): Promise<boolean> {
  const normalizedOwner = owner.toLowerCase();
  const { client, serverSecret } = makeConvexClient();
  try {
    return await client.action(anyApi.digitalOceanOAuth.deleteToken, {
      serverSecret, owner: normalizedOwner, endpoint: DIGITALOCEAN_MCP_ENDPOINT,
    }) as boolean;
  } catch {
    throw new Error('DigitalOcean OAuth credentials could not be disconnected.');
  }
}
