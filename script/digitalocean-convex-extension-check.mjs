import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { registerHooks } from 'node:module';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === './_generated/server' && context.parentURL?.endsWith('/convex/extensions.ts')) {
      return nextResolve(new URL('../convex/_generated/server.js', import.meta.url).href, context);
    }
    if ((specifier.startsWith('./') || specifier.startsWith('../')) && !/\.[a-z]+$/i.test(specifier) && context.parentURL?.includes('/convex/')) {
      const candidate = new URL(`${specifier}.ts`, context.parentURL);
      if (fs.existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
    }
    return nextResolve(specifier, context);
  },
});

const { enqueueExtensionInvocationServer, resolveExtensionInvocationServer } = await import('../convex/extensions.ts');
const owner = `0x${'a'.repeat(40)}`;
const other = `0x${'b'.repeat(40)}`;
const endpointUrl = 'https://actions.do-ai.run/mcp/endpoint/00a14fb0-0fff-4511-8621-03b29e8f9748';
const originalSecret = process.env.CONVEX_SERVER_SECRET;
process.env.CONVEX_SERVER_SECRET = 'unit-test-server-secret';
after(() => { if (originalSecret === undefined) delete process.env.CONVEX_SERVER_SECRET; else process.env.CONVEX_SERVER_SECRET = originalSecret; });

function fixture({ actor = owner, requestedBy = owner, assigned = true, member = true } = {}) {
  const activity = {
    activity: 'extension_invoke', status: 'running',
    input: { organizationId: 'org-1', sessionId: 'session-1', agentKey: 'agent-1', extensionId: 'extension-1', toolId: 'firecrawl_get_parse_formats', requestedBy },
  };
  const session = { _id: 'session-1', organizationId: 'org-1' };
  const extension = {
    _id: 'extension-1', organizationId: 'org-1', key: 'digitalocean-gateway', name: 'DigitalOcean Action Gateway',
    type: 'mcp', endpointUrl, tools: [{ name: 'firecrawl_get_parse_formats', permission: 'read', requiresHumanApproval: false }], enabled: true,
  };
  const agent = { _id: 'agent-row', agentKey: 'agent-1', sessionId: 'session-1' };
  const assignment = assigned ? { organizationId: 'org-1', sessionId: 'session-1', agentKey: 'agent-1', enabled: true, allowedTools: ['firecrawl_get_parse_formats'] } : null;
  const queryRows = {
    harnessActivities: activity,
    orchestrationAgents: agent,
    agentExtensionAssignments: assignment,
    users: { _id: 'user-1', walletAddress: actor },
    memberships: member ? { organizationId: 'org-1', userId: 'user-1', role: 'operator' } : null,
  };
  const db = {
    async get(id) { return id === 'session-1' ? session : id === 'extension-1' ? extension : null; },
    query(table) {
      const builder = {
        withIndex(_indexName, apply) {
          const q = { eq() { return q; } };
          apply(q);
          return builder;
        },
        async first() { return queryRows[table] ?? null; },
      };
      return builder;
    },
  };
  return { activity, extension, assignment, db, args: {
    serverSecret: 'unit-test-server-secret', tenantId: 'tenant-1', activityId: 'activity-1', actorAddress: actor,
    organizationId: 'org-1', sessionId: 'session-1', agentKey: 'agent-1', extensionId: 'extension-1', toolId: 'firecrawl_get_parse_formats',
  } };
}

test('worker resolver accepts only the queued signed-session actor and current explicit assignment', async () => {
  const good = fixture();
  const result = await resolveExtensionInvocationServer._handler({ db: good.db }, good.args);
  assert.equal(result.allowed, true);
  assert.equal(result.requestedBy, owner);
  assert.equal(result.endpointUrl, endpointUrl);
  assert.equal(result.permission, 'read');

  const mismatch = fixture({ actor: other });
  const denied = await resolveExtensionInvocationServer._handler({ db: mismatch.db }, { ...mismatch.args, actorAddress: other });
  assert.deepEqual(denied, { allowed: false, code: 'activity_actor_mismatch' });

  const unassigned = fixture({ assigned: false });
  const unassignedResult = await resolveExtensionInvocationServer._handler({ db: unassigned.db }, unassigned.args);
  assert.equal(unassignedResult.allowed, false);
  assert.equal(unassignedResult.code, 'not_assigned');
});

test('worker resolver rechecks current organization membership', async () => {
  const outsider = fixture({ member: false });
  await assert.rejects(resolveExtensionInvocationServer._handler({ db: outsider.db }, outsider.args), /no pertenece/);
});

test('the real enqueue mutation stores no bearer in activity input or assigned event', async () => {
  const inserted = [];
  const rows = {
    users: { _id: 'user-1', walletAddress: owner },
    memberships: { _id: 'membership-1', organizationId: 'org-1', userId: 'user-1', role: 'operator' },
    orchestrationAgents: { _id: 'agent-row', agentKey: 'agent-1', sessionId: 'session-1', role: 'support' },
    agentExtensionAssignments: { organizationId: 'org-1', sessionId: 'session-1', agentKey: 'agent-1', extensionId: 'extension-1', enabled: true, allowedTools: ['firecrawl_get_parse_formats'] },
  };
  const db = {
    async get(id) {
      if (id === 'session-1') return { _id: 'session-1', organizationId: 'org-1' };
      if (id === 'extension-1') return {
        _id: 'extension-1', organizationId: 'org-1', key: 'digitalocean-gateway', name: 'DigitalOcean Action Gateway',
        type: 'mcp', endpointUrl, tools: [{ name: 'firecrawl_get_parse_formats', permission: 'read', requiresHumanApproval: false }], enabled: true,
      };
      return null;
    },
    query(table) {
      const constraints = [];
      const builder = {
        withIndex(_name, apply) {
          const q = { eq(field, value) { constraints.push([field, value]); return q; } };
          apply(q);
          return builder;
        },
        order() { return builder; },
        async first() {
          const row = rows[table];
          if (!row) return null;
          return constraints.every(([field, value]) => row[field] === value) ? row : null;
        },
        async take() { return []; },
      };
      return builder;
    },
    async insert(table, value) { inserted.push({ table, value }); return `${table}-${inserted.length}`; },
  };
  const result = await enqueueExtensionInvocationServer._handler({ db }, {
    serverSecret: 'unit-test-server-secret', actorAddress: owner, tenantId: 'tenant-1', workspaceId: 'workspace-1',
    organizationId: 'org-1', sessionId: 'session-1', agentKey: 'agent-1', extensionId: 'extension-1',
    toolId: 'firecrawl_get_parse_formats', args: {},
  });
  assert.equal(result.status, 'queued');
  assert.equal(inserted.length, 2);
  assert.equal(inserted[0].table, 'harnessActivities');
  assert.equal(inserted[1].table, 'orchestratorEvents');
  const serialized = JSON.stringify(inserted);
  assert.equal(serialized.includes('simulated-bearer'), false);
  assert.equal(serialized.includes('Authorization'), false);
  assert.equal(serialized.includes('firecrawl_get_parse_formats'), true);
});
