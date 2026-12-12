import { action, internalMutation, internalQuery } from './_generated/server';
import { makeFunctionReference } from 'convex/server';
import type { FunctionReference } from 'convex/server';
import { v } from 'convex/values';
import { isCurrentDigitalOceanRefreshLease } from './lib/digitalOceanOAuthLease';

const ENDPOINT = 'https://actions.do-ai.run/mcp/endpoint/00a14fb0-0fff-4511-8621-03b29e8f9748' as const;
const SCOPE = 'read' as const;
const storeCiphertextReference = makeFunctionReference<'mutation'>('digitalOceanOAuth:storeCiphertextInternal') as unknown as FunctionReference<'mutation', 'internal'>;
const readCiphertextReference = makeFunctionReference<'query'>('digitalOceanOAuth:readCiphertextInternal') as unknown as FunctionReference<'query', 'internal'>;
const deleteTokenReference = makeFunctionReference<'mutation'>('digitalOceanOAuth:deleteTokenInternal') as unknown as FunctionReference<'mutation', 'internal'>;

const encryptedValueValidator = v.object({
  encryptedVersion: v.literal(1),
  iv: v.string(),
  tag: v.string(),
  ciphertext: v.string(),
});

const tokenRecordValidator = v.object({
  owner: v.string(),
  endpoint: v.literal(ENDPOINT),
  scope: v.literal(SCOPE),
  expiresAt: v.number(),
  encryptedVersion: v.literal(1),
  iv: v.string(),
  tag: v.string(),
  ciphertext: v.string(),
  refreshLockId: v.optional(v.string()),
  refreshLockExpiresAt: v.optional(v.number()),
  createdAt: v.string(),
  updatedAt: v.string(),
});

const storeArgs = {
  owner: v.string(),
  endpoint: v.literal(ENDPOINT),
  scope: v.literal(SCOPE),
  expiresAt: v.number(),
  encrypted: encryptedValueValidator,
};

function tokenRecordValue(row: {
  owner: string;
  endpoint: typeof ENDPOINT;
  scope: typeof SCOPE;
  expiresAt: number;
  encryptedVersion: 1;
  iv: string;
  tag: string;
  ciphertext: string;
  refreshLockId?: string;
  refreshLockExpiresAt?: number;
  createdAt: string;
  updatedAt: string;
}) {
  return {
    owner: row.owner,
    endpoint: row.endpoint,
    scope: row.scope,
    expiresAt: row.expiresAt,
    encryptedVersion: row.encryptedVersion,
    iv: row.iv,
    tag: row.tag,
    ciphertext: row.ciphertext,
    ...(row.refreshLockId !== undefined ? { refreshLockId: row.refreshLockId } : {}),
    ...(row.refreshLockExpiresAt !== undefined ? { refreshLockExpiresAt: row.refreshLockExpiresAt } : {}),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function validateOwner(owner: string) {
  if (!/^0x[a-fA-F0-9]{40}$/.test(owner)) throw new Error('OAuth owner is invalid.');
}

function validateEnvelope(encrypted: { encryptedVersion: 1; iv: string; tag: string; ciphertext: string }) {
  if (
    encrypted.iv.length !== 16 || !/^[A-Za-z0-9_-]{16}$/.test(encrypted.iv) ||
    encrypted.tag.length !== 22 || !/^[A-Za-z0-9_-]{22}$/.test(encrypted.tag) ||
    encrypted.ciphertext.length < 1 || encrypted.ciphertext.length > 100_000 ||
    !/^[A-Za-z0-9_-]+$/.test(encrypted.ciphertext)
  ) throw new Error('OAuth encrypted value is invalid.');
}

function requireServerSecret(serverSecret: string) {
  const expected = process.env.CONVEX_SERVER_SECRET;
  if (!expected || serverSecret !== expected) throw new Error('Unauthorized.');
}

function validateRefreshLockId(lockId: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(lockId)) {
    throw new Error('OAuth refresh lease is invalid.');
  }
}

export const storeCiphertextInternal = internalMutation({
  args: storeArgs,
  returns: v.null(),
  handler: async (ctx, args) => {
    validateOwner(args.owner);
    validateEnvelope(args.encrypted);
    if (!Number.isSafeInteger(args.expiresAt) || args.expiresAt <= 0) {
      throw new Error('OAuth token expiry is invalid.');
    }

    const existing = await ctx.db
      .query('digitalOceanOAuthTokens')
      .withIndex('by_owner_endpoint', (q) => q.eq('owner', args.owner.toLowerCase()).eq('endpoint', ENDPOINT))
      .first();
    const now = new Date().toISOString();
    const tokenData = {
      owner: args.owner.toLowerCase(),
      endpoint: ENDPOINT,
      scope: SCOPE,
      expiresAt: args.expiresAt,
      encryptedVersion: args.encrypted.encryptedVersion,
      iv: args.encrypted.iv,
      tag: args.encrypted.tag,
      ciphertext: args.encrypted.ciphertext,
      updatedAt: now,
    };
    if (existing) {
      await ctx.db.patch(existing._id, {
        ...tokenData,
        refreshLockId: undefined,
        refreshLockExpiresAt: undefined,
      });
    } else {
      await ctx.db.insert('digitalOceanOAuthTokens', { ...tokenData, createdAt: now });
    }
    return null;
  },
});

export const claimRefreshInternal = internalMutation({
  args: {
    owner: v.string(), endpoint: v.literal(ENDPOINT), lockId: v.string(), expectedExpiresAt: v.number(),
  },
  returns: v.union(v.null(), tokenRecordValidator),
  handler: async (ctx, args) => {
    validateOwner(args.owner);
    validateRefreshLockId(args.lockId);
    if (!Number.isSafeInteger(args.expectedExpiresAt) || args.expectedExpiresAt <= 0) {
      throw new Error('OAuth token expiry is invalid.');
    }
    const now = Date.now();
    const leaseUntil = now + 60_000;
    const record = await ctx.db.query('digitalOceanOAuthTokens')
      .withIndex('by_owner_endpoint', (q) => q.eq('owner', args.owner.toLowerCase()).eq('endpoint', ENDPOINT))
      .first();
    if (
      !record || record.expiresAt !== args.expectedExpiresAt ||
      (record.refreshLockExpiresAt !== undefined && record.refreshLockExpiresAt > now)
    ) return null;
    await ctx.db.patch(record._id, { refreshLockId: args.lockId, refreshLockExpiresAt: leaseUntil });
    return tokenRecordValue({ ...record, refreshLockId: args.lockId, refreshLockExpiresAt: leaseUntil });
  },
});

export const commitRefreshInternal = internalMutation({
  args: { ...storeArgs, lockId: v.string(), lockExpiresAt: v.number() },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    validateOwner(args.owner);
    validateEnvelope(args.encrypted);
    validateRefreshLockId(args.lockId);
    if (!Number.isSafeInteger(args.expiresAt) || args.expiresAt <= 0) throw new Error('OAuth token expiry is invalid.');
    const record = await ctx.db.query('digitalOceanOAuthTokens')
      .withIndex('by_owner_endpoint', (q) => q.eq('owner', args.owner.toLowerCase()).eq('endpoint', ENDPOINT))
      .first();
    const now = Date.now();
    if (
      !record || !isCurrentDigitalOceanRefreshLease(record, args.lockId, args.lockExpiresAt, now)
    ) return false;
    await ctx.db.patch(record._id, {
      owner: args.owner.toLowerCase(), endpoint: ENDPOINT, scope: SCOPE, expiresAt: args.expiresAt,
      encryptedVersion: args.encrypted.encryptedVersion, iv: args.encrypted.iv,
      tag: args.encrypted.tag, ciphertext: args.encrypted.ciphertext,
      refreshLockId: undefined, refreshLockExpiresAt: undefined, updatedAt: new Date().toISOString(),
    });
    return true;
  },
});

export const releaseRefreshInternal = internalMutation({
  args: { owner: v.string(), endpoint: v.literal(ENDPOINT), lockId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    validateOwner(args.owner);
    validateRefreshLockId(args.lockId);
    const record = await ctx.db.query('digitalOceanOAuthTokens')
      .withIndex('by_owner_endpoint', (q) => q.eq('owner', args.owner.toLowerCase()).eq('endpoint', ENDPOINT))
      .first();
    if (record?.refreshLockId === args.lockId) {
      await ctx.db.patch(record._id, { refreshLockId: undefined, refreshLockExpiresAt: undefined });
    }
    return null;
  },
});

const stateHashValidator = v.string();

function validateStateHash(stateHash: string) {
  if (!/^[a-f0-9]{64}$/.test(stateHash)) throw new Error('OAuth state is invalid.');
}

export const registerOAuthStateInternal = internalMutation({
  args: { owner: v.string(), stateHash: stateHashValidator, expiresAt: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    validateOwner(args.owner);
    validateStateHash(args.stateHash);
    const now = Date.now();
    if (!Number.isSafeInteger(args.expiresAt) || args.expiresAt <= now || args.expiresAt > now + 10 * 60 * 1000) {
      throw new Error('OAuth state expiry is invalid.');
    }
    const existing = await ctx.db.query('digitalOceanOAuthStates')
      .withIndex('by_state_hash', (q) => q.eq('stateHash', args.stateHash))
      .first();
    if (existing) throw new Error('OAuth state already exists.');
    await ctx.db.insert('digitalOceanOAuthStates', {
      owner: args.owner.toLowerCase(),
      stateHash: args.stateHash,
      expiresAt: args.expiresAt,
      createdAt: now,
    });
    return null;
  },
});

export const consumeOAuthStateInternal = internalMutation({
  args: { owner: v.string(), stateHash: stateHashValidator },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    validateOwner(args.owner);
    validateStateHash(args.stateHash);
    const row = await ctx.db.query('digitalOceanOAuthStates')
      .withIndex('by_state_hash', (q) => q.eq('stateHash', args.stateHash))
      .first();
    if (!row || row.owner !== args.owner.toLowerCase()) return false;
    await ctx.db.delete(row._id);
    return row.expiresAt > Date.now();
  },
});

export const readCiphertextInternal = internalQuery({
  args: { owner: v.string(), endpoint: v.literal(ENDPOINT) },
  returns: v.union(v.null(), tokenRecordValidator),
  handler: async (ctx, args) => {
    validateOwner(args.owner);
    const record = await ctx.db
      .query('digitalOceanOAuthTokens')
      .withIndex('by_owner_endpoint', (q) => q.eq('owner', args.owner.toLowerCase()).eq('endpoint', ENDPOINT))
      .first();
    return record ? tokenRecordValue(record) : null;
  },
});

/** Service-only action. The Next.js server passes its Convex secret; browsers never call this API. */
export const storeCiphertext = action({
  args: { serverSecret: v.string(), ...storeArgs },
  returns: v.null(),
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    validateOwner(args.owner);
    validateEnvelope(args.encrypted);
    if (!Number.isSafeInteger(args.expiresAt) || args.expiresAt <= 0) {
      throw new Error('OAuth token expiry is invalid.');
    }
    await ctx.runMutation(storeCiphertextReference, {
      owner: args.owner.toLowerCase(),
      endpoint: ENDPOINT,
      scope: SCOPE,
      expiresAt: args.expiresAt,
      encrypted: args.encrypted,
    });
    return null;
  },
});

/** Service-only action. Returns ciphertext to the trusted server for decryption, never plaintext tokens. */
export const deleteTokenInternal = internalMutation({
  args: { owner: v.string(), endpoint: v.literal(ENDPOINT) },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    validateOwner(args.owner);
    const record = await ctx.db.query('digitalOceanOAuthTokens')
      .withIndex('by_owner_endpoint', (q) => q.eq('owner', args.owner.toLowerCase()).eq('endpoint', ENDPOINT))
      .first();
    if (!record) return false;
    await ctx.db.delete(record._id);
    return true;
  },
});

export const deleteToken = action({
  args: { serverSecret: v.string(), owner: v.string(), endpoint: v.literal(ENDPOINT) },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    validateOwner(args.owner);
    return await ctx.runMutation(deleteTokenReference, { owner: args.owner.toLowerCase(), endpoint: ENDPOINT });
  },
});

export const readCiphertext = action({
  args: { serverSecret: v.string(), owner: v.string(), endpoint: v.literal(ENDPOINT) },
  returns: v.union(v.null(), tokenRecordValidator),
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    validateOwner(args.owner);
    return await ctx.runQuery(readCiphertextReference, {
      owner: args.owner.toLowerCase(),
      endpoint: ENDPOINT,
    });
  },
});

export const claimRefresh = action({
  args: {
    serverSecret: v.string(), owner: v.string(), endpoint: v.literal(ENDPOINT),
    lockId: v.string(), expectedExpiresAt: v.number(),
  },
  returns: v.union(v.null(), tokenRecordValidator),
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    validateOwner(args.owner);
    validateRefreshLockId(args.lockId);
    return await ctx.runMutation(makeFunctionReference<'mutation'>('digitalOceanOAuth:claimRefreshInternal') as unknown as FunctionReference<'mutation', 'internal'>, {
      owner: args.owner.toLowerCase(), endpoint: ENDPOINT, lockId: args.lockId,
      expectedExpiresAt: args.expectedExpiresAt,
    });
  },
});

export const commitRefresh = action({
  args: { serverSecret: v.string(), ...storeArgs, lockId: v.string(), lockExpiresAt: v.number() },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    validateOwner(args.owner);
    validateEnvelope(args.encrypted);
    return await ctx.runMutation(makeFunctionReference<'mutation'>('digitalOceanOAuth:commitRefreshInternal') as unknown as FunctionReference<'mutation', 'internal'>, {
      owner: args.owner.toLowerCase(), endpoint: ENDPOINT, scope: SCOPE, expiresAt: args.expiresAt,
      encrypted: args.encrypted, lockId: args.lockId, lockExpiresAt: args.lockExpiresAt,
    });
  },
});

export const registerOAuthState = action({
  args: { serverSecret: v.string(), owner: v.string(), stateHash: stateHashValidator, expiresAt: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    validateOwner(args.owner);
    validateStateHash(args.stateHash);
    await ctx.runMutation(makeFunctionReference<'mutation'>('digitalOceanOAuth:registerOAuthStateInternal') as unknown as FunctionReference<'mutation', 'internal'>, {
      owner: args.owner.toLowerCase(), stateHash: args.stateHash, expiresAt: args.expiresAt,
    });
    return null;
  },
});

export const consumeOAuthState = action({
  args: { serverSecret: v.string(), owner: v.string(), stateHash: stateHashValidator },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    validateOwner(args.owner);
    validateStateHash(args.stateHash);
    return await ctx.runMutation(makeFunctionReference<'mutation'>('digitalOceanOAuth:consumeOAuthStateInternal') as unknown as FunctionReference<'mutation', 'internal'>, {
      owner: args.owner.toLowerCase(), stateHash: args.stateHash,
    });
  },
});

export const releaseRefresh = action({
  args: { serverSecret: v.string(), owner: v.string(), endpoint: v.literal(ENDPOINT), lockId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    validateOwner(args.owner);
    if (!/^[0-9a-f-]{36}$/i.test(args.lockId)) throw new Error('OAuth refresh lease is invalid.');
    await ctx.runMutation(makeFunctionReference<'mutation'>('digitalOceanOAuth:releaseRefreshInternal') as unknown as FunctionReference<'mutation', 'internal'>, {
      owner: args.owner.toLowerCase(), endpoint: ENDPOINT, lockId: args.lockId,
    });
    return null;
  },
});
