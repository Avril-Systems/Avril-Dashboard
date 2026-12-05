import { mutation, query } from './_generated/server';
import { v } from 'convex/values';
import { HARNESS_TYPES, isHarnessType } from './lib/harnessActivities';

const SERVER_SECRET_ENV = 'CONVEX_SERVER_SECRET';
const MAX_DELEGATION_DEPTH = 1;
const DEFAULT_GLOBAL_BUDGET = 96_000;
const DEFAULT_CHILD_BUDGET = 48_000;

function requireServerSecret(serverSecret: string | undefined) {
  const expected = process.env[SERVER_SECRET_ENV];
  if (!expected || serverSecret !== expected) throw new Error('Unauthorized: invalid or missing server secret.');
}

function publicDelegation(row: any) {
  return {
    _id: row._id,
    organizationId: row.organizationId,
    sessionId: row.sessionId,
    parentAgentKey: row.parentAgentKey,
    childAgentKey: row.childAgentKey,
    childChatId: row.childChatId ?? null,
    status: row.status,
    objective: row.objective,
    capsule: row.capsule ?? null,
    depth: row.depth,
    missionId: row.missionId ?? null,
    reservedTokens: row.reservedTokens ?? 0,
    settledAt: row.settledAt ?? null,
    globalBudgetTokens: row.globalBudgetTokens,
    childBudgetTokens: row.childBudgetTokens,
    inputTokens: row.inputTokens ?? null,
    outputTokens: row.outputTokens ?? null,
    costUsd: row.costUsd ?? null,
    calls: row.calls ?? null,
    activityId: row.activityId ?? null,
    runId: row.runId ?? null,
    checkpointId: row.checkpointId ?? null,
    result: row.result ?? null,
    error: row.error ?? null,
    cancelRequestedAt: row.cancelRequestedAt ?? null,
    parentResumedAt: row.parentResumedAt ?? null,
    startedAt: row.startedAt ?? null,
    finishedAt: row.finishedAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export const createAgentDelegationServer = mutation({
  args: {
    serverSecret: v.string(),
    tenantId: v.string(),
    workspaceId: v.string(),
    organizationId: v.id('organizations'),
    sessionId: v.id('orchestrationSessions'),
    parentAgentKey: v.string(),
    childAgentKey: v.string(),
    objective: v.string(),
    capsule: v.any(),
    actorAddress: v.string(),
    idempotencyKey: v.string(),
    globalBudgetTokens: v.optional(v.number()),
    childBudgetTokens: v.optional(v.number()),
    missionId: v.optional(v.id('agentMissions')),
    forceNew: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const session = await ctx.db.get(args.sessionId);
    if (!session) throw new Error('session_not_found');
    if (String(session.organizationId) !== String(args.organizationId)) throw new Error('session_org_mismatch');

    const parent = await ctx.db
      .query('orchestrationAgents')
      .withIndex('by_session_agentKey', (q) => q.eq('sessionId', args.sessionId).eq('agentKey', args.parentAgentKey))
      .first();
    const child = await ctx.db
      .query('orchestrationAgents')
      .withIndex('by_session_agentKey', (q) => q.eq('sessionId', args.sessionId).eq('agentKey', args.childAgentKey))
      .first();
    if (!parent) throw new Error('parent_not_in_session');
    if (!child) throw new Error('child_not_in_session');
    if (args.parentAgentKey === args.childAgentKey) throw new Error('cannot_delegate_to_self');
    if (!isHarnessType(args.childAgentKey)) throw new Error('child_is_not_specialist');
    if (child.status === 'error' || child.status === 'spawning') throw new Error('child_not_available');

    const existing = await ctx.db
      .query('agentDelegations')
      .withIndex('by_idempotency', (q) => q.eq('idempotencyKey', args.idempotencyKey))
      .first();
    if (existing && !args.forceNew) {
      return { ...publicDelegation(existing), idempotent: true };
    }

    const mission = args.missionId
      ? await ctx.db.get(args.missionId)
      : (await ctx.db
          .query('agentMissions')
          .withIndex('by_session_status', (q) => q.eq('sessionId', args.sessionId).eq('status', 'active'))
          .order('desc')
          .take(1))[0];
    if (!mission) throw new Error('mission_required');
    if (String(mission.organizationId) !== String(args.organizationId)) throw new Error('mission_org_mismatch');
    if (String(mission.sessionId) !== String(args.sessionId)) throw new Error('mission_session_mismatch');
    if (mission.status !== 'active') throw new Error(`mission_not_active:${mission.status}`);

    const available =
      mission.authorizedBudgetTokens -
      mission.consumedInputTokens -
      mission.consumedOutputTokens -
      mission.reservedTokens;
    const childBudgetTokens = Math.max(1, Math.min(Math.trunc(args.childBudgetTokens ?? DEFAULT_CHILD_BUDGET), 48_000));
    if (childBudgetTokens > available) {
      throw new Error(
        `delegation_budget_exceeded:${JSON.stringify({
          missionId: mission._id,
          total: mission.authorizedBudgetTokens,
          consumed: mission.consumedInputTokens + mission.consumedOutputTokens,
          reserved: mission.reservedTokens,
          available: Math.max(0, available),
          requested: childBudgetTokens,
        })}`,
      );
    }
    const globalBudgetTokens = mission.authorizedBudgetTokens;

    const now = new Date();
    const nowIso = now.toISOString();
    const suffix = Math.random().toString(36).slice(2, 8);
    const activityId = `act_${now.getTime().toString(36)}_${suffix}`;
    const runId = `run_delegation_${now.getTime().toString(36)}_${suffix}`;
    const delegationId = await ctx.db.insert('agentDelegations', {
      organizationId: args.organizationId,
      sessionId: args.sessionId,
      parentAgentKey: args.parentAgentKey,
      childAgentKey: args.childAgentKey,
      status: 'queued',
      objective: args.objective.slice(0, 2_000),
      capsule: args.capsule ?? {},
      depth: MAX_DELEGATION_DEPTH,
      idempotencyKey: args.idempotencyKey,
      actorAddress: args.actorAddress.toLowerCase(),
      missionId: mission._id,
      reservedTokens: childBudgetTokens,
      globalBudgetTokens,
      childBudgetTokens,
      activityId,
      runId,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    await ctx.db.patch(mission._id, {
      reservedTokens: mission.reservedTokens + childBudgetTokens,
      updatedAt: nowIso,
    });

    await ctx.db.insert('harnessActivities', {
      tenantId: args.tenantId,
      workspaceId: args.workspaceId,
      activityId,
      runId,
      harnessType: args.parentAgentKey,
      executionHarnessType: args.childAgentKey,
      agentKey: args.parentAgentKey,
      activity: 'agent_delegate_turn',
      title: `Delegación a ${args.childAgentKey}: ${args.objective.slice(0, 80)}`,
      input: { delegationId },
      status: 'queued',
      createdBy: `agent:${args.parentAgentKey}`,
      createdAt: nowIso,
      updatedAt: nowIso,
      organizationId: args.organizationId,
      sessionId: args.sessionId,
    });

    await ctx.db.insert('orchestratorEvents', {
      version: 'v1.0',
      tenantId: args.tenantId,
      workspaceId: args.workspaceId,
      runId,
      eventType: 'delegation.created',
      payload: {
        delegationId,
        activityId,
        parentAgentKey: args.parentAgentKey,
        childAgentKey: args.childAgentKey,
        objective: args.objective.slice(0, 500),
      },
      ack: true,
      idempotencyKey: `delegation_created_${delegationId}`,
      timestamp: now.getTime(),
      humanApprovalRequired: false,
    });

    const row = await ctx.db.get(delegationId);
    return { ...publicDelegation(row), idempotent: false };
  },
});

export const getAgentDelegationServer = query({
  args: { serverSecret: v.string(), delegationId: v.id('agentDelegations') },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const row = await ctx.db.get(args.delegationId);
    return row ? publicDelegation(row) : null;
  },
});

export const getAgentDelegationRunnerServer = query({
  args: { serverSecret: v.string(), delegationId: v.id('agentDelegations') },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const row = await ctx.db.get(args.delegationId);
    if (!row) return null;
    return { ...publicDelegation(row), actorAddress: row.actorAddress };
  },
});

export const listAgentDelegationsServer = query({
  args: {
    serverSecret: v.string(),
    sessionId: v.optional(v.id('orchestrationSessions')),
    parentAgentKey: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const take = Math.max(1, Math.min(args.limit ?? 30, 100));
    const sessionId = args.sessionId;
    const parentAgentKey = args.parentAgentKey;
    let rows: any[] = [];
    if (sessionId) {
      rows = await ctx.db
        .query('agentDelegations')
        .withIndex('by_session_createdAt', (q) => q.eq('sessionId', sessionId))
        .order('desc')
        .take(take);
    } else if (parentAgentKey) {
      rows = await ctx.db
        .query('agentDelegations')
        .withIndex('by_parent_createdAt', (q) => q.eq('parentAgentKey', parentAgentKey))
        .order('desc')
        .take(take);
    }
    return rows.map(publicDelegation);
  },
});

export const markAgentDelegationRunningServer = mutation({
  args: {
    serverSecret: v.string(),
    delegationId: v.id('agentDelegations'),
    childChatId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const row = await ctx.db.get(args.delegationId);
    if (!row) throw new Error('delegation_not_found');
    if (row.status === 'cancelled') return publicDelegation(row);
    const now = new Date().toISOString();
    await ctx.db.patch(args.delegationId, {
      status: 'running',
      startedAt: row.startedAt ?? now,
      updatedAt: now,
      ...(args.childChatId ? { childChatId: args.childChatId } : {}),
    });
    return publicDelegation(await ctx.db.get(args.delegationId));
  },
});

export const completeAgentDelegationServer = mutation({
  args: {
    serverSecret: v.string(),
    delegationId: v.id('agentDelegations'),
    status: v.union(v.literal('completed'), v.literal('failed'), v.literal('cancelled'), v.literal('blocked')),
    childChatId: v.optional(v.string()),
    checkpointId: v.optional(v.string()),
    result: v.optional(v.any()),
    error: v.optional(v.string()),
    inputTokens: v.optional(v.number()),
    outputTokens: v.optional(v.number()),
    costUsd: v.optional(v.number()),
    calls: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const row = await ctx.db.get(args.delegationId);
    if (!row) throw new Error('delegation_not_found');
    if (row.status === 'cancelled' && args.status !== 'cancelled') {
      return publicDelegation(row);
    }
    const now = new Date().toISOString();
    await ctx.db.patch(args.delegationId, {
      status: args.status,
      finishedAt: now,
      updatedAt: now,
      ...(args.childChatId ? { childChatId: args.childChatId } : {}),
      ...(args.checkpointId ? { checkpointId: args.checkpointId } : {}),
      ...(args.result !== undefined ? { result: args.result } : {}),
      ...(args.error ? { error: args.error.slice(0, 2_000) } : {}),
      ...(args.inputTokens !== undefined ? { inputTokens: Math.max(0, Math.trunc(args.inputTokens)) } : {}),
      ...(args.outputTokens !== undefined ? { outputTokens: Math.max(0, Math.trunc(args.outputTokens)) } : {}),
      ...(args.costUsd !== undefined ? { costUsd: args.costUsd } : {}),
      ...(args.calls !== undefined ? { calls: Math.max(0, Math.trunc(args.calls)) } : {}),
    });
    return publicDelegation(await ctx.db.get(args.delegationId));
  },
});

export const cancelAgentDelegationServer = mutation({
  args: { serverSecret: v.string(), delegationId: v.id('agentDelegations') },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const row = await ctx.db.get(args.delegationId);
    if (!row) throw new Error('delegation_not_found');
    if (row.status === 'completed' || row.status === 'failed' || row.status === 'cancelled') {
      return publicDelegation(row);
    }
    const now = new Date().toISOString();
    if (row.status === 'queued') {
      let settledAt: string | undefined;
      if (row.missionId && !row.settledAt) {
        const mission = await ctx.db.get(row.missionId);
        if (mission) {
          await ctx.db.patch(mission._id, {
            reservedTokens: Math.max(0, mission.reservedTokens - (row.reservedTokens ?? row.childBudgetTokens ?? 0)),
            updatedAt: now,
          });
        }
        settledAt = now;
      }
      await ctx.db.patch(args.delegationId, {
        status: 'cancelled',
        finishedAt: now,
        updatedAt: now,
        reservedTokens: 0,
        ...(settledAt ? { settledAt, settledInputTokens: 0, settledOutputTokens: 0 } : {}),
      });
      if (row.activityId) {
        const activities = await ctx.db
          .query('harnessActivities')
          .withIndex('by_session_createdAt', (q) => q.eq('sessionId', row.sessionId))
          .order('desc')
          .take(50);
        const activity = activities.find((entry) => entry.activityId === row.activityId);
        if (activity && activity.status === 'queued') {
          await ctx.db.patch(activity._id, { status: 'cancelled', updatedAt: now, finishedAt: now });
        }
      }
    } else {
      await ctx.db.patch(args.delegationId, { cancelRequestedAt: now, updatedAt: now });
    }
    return publicDelegation(await ctx.db.get(args.delegationId));
  },
});

export const markParentResumedServer = mutation({
  args: { serverSecret: v.string(), delegationId: v.id('agentDelegations') },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    await ctx.db.patch(args.delegationId, { parentResumedAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    return true;
  },
});
