/**
 * Aprovisionamiento automático por organización: actor/endpoint derivados,
 * idempotencia y aislamiento entre dos organizaciones.
 */
import './ts-resolver.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { gatewayActorForOrganization, gatewayEndpointName } from '../convex/lib/gatewayProviders.ts';
import {
  GatewayProvisionError,
  provisionGateway,
} from '../src/lib/gateway/provisioning.ts';

function makeStore() {
  const targets = new Map();
  const extensions = [];
  return {
    targets,
    extensions,
    store: {
      getTarget: async (organizationId, provider) => targets.get(`${organizationId}:${provider}`) ?? null,
      upsertTarget: async (input) => {
        targets.set(`${input.organizationId}:${input.provider}`, {
          endpointUrl: input.endpointUrl,
          actorId: input.actorId,
          enabled: input.enabled,
        });
        return {};
      },
      upsertExtension: async (input) => {
        extensions.push(input);
        return { extensionId: `ext-${extensions.length}`, created: true };
      },
    },
  };
}

function makeControl({ existingEndpoint = null, catalog = [{ name: 'gmail_list_labels', provider: 'gmail' }] } = {}) {
  const calls = { create: 0, find: 0, catalog: 0 };
  let lastCreate = null;
  return {
    calls,
    get lastCreate() {
      return lastCreate;
    },
    control: {
      findEndpointByName: async () => {
        calls.find += 1;
        return existingEndpoint;
      },
      createEndpoint: async (input) => {
        calls.create += 1;
        lastCreate = input;
        return {
          id: 'ep-new',
          name: input.name,
          mcpUrl: 'https://actions.do-ai.run/mcp/endpoint/ep-new',
          actorId: input.actorId,
        };
      },
      listReadOnlyCatalogTools: async () => {
        calls.catalog += 1;
        return catalog;
      },
    },
  };
}

function makeDiscover(tools = [{ name: 'gmail_list_labels', permission: 'read', requiresHumanApproval: false }]) {
  return async () => ({ tools, total: tools.length });
}

test('crea endpoint y target con actor derivado de la organización', async () => {
  const { store, targets, extensions } = makeStore();
  const control = makeControl();
  const result = await provisionGateway({
    organizationId: 'org-a',
    actorAddress: '0xadmin',
    store,
    control: control.control,
    discover: makeDiscover(),
  });

  assert.equal(result.created, true);
  assert.equal(result.actorId, gatewayActorForOrganization('org-a'));
  assert.equal(control.lastCreate.name, gatewayEndpointName('org-a'));
  assert.equal(control.lastCreate.actorId, gatewayActorForOrganization('org-a'));
  assert.equal(control.lastCreate.policy.defaultAction, 'deny');
  assert.deepEqual(control.lastCreate.tools, ['gmail_list_labels']);
  assert.ok(targets.get('org-a:digitalocean'));
  assert.equal(extensions.length, 1);
  assert.equal(extensions[0].authMode, 'gateway');
  assert.equal(extensions[0].authActorId, gatewayActorForOrganization('org-a'));
});

test('es idempotente: con target activo no vuelve a crear ni descubrir', async () => {
  const { store } = makeStore();
  const control = makeControl();
  await provisionGateway({
    organizationId: 'org-a',
    actorAddress: '0xadmin',
    store,
    control: control.control,
    discover: makeDiscover(),
  });
  const second = await provisionGateway({
    organizationId: 'org-a',
    actorAddress: '0xadmin',
    store,
    control: control.control,
    discover: makeDiscover(),
  });
  assert.equal(second.created, false);
  assert.equal(control.calls.create, 1);
  assert.equal(control.calls.catalog, 1);
});

test('reutiliza un target existente sin crear recursos', async () => {
  const { store, targets } = makeStore();
  targets.set('org-a:digitalocean', {
    endpointUrl: 'https://actions.do-ai.run/mcp/endpoint/legacy',
    actorId: 'avril.systems',
    enabled: true,
  });
  const control = makeControl();
  const result = await provisionGateway({
    organizationId: 'org-a',
    actorAddress: '0xadmin',
    store,
    control: control.control,
    discover: makeDiscover(),
  });
  assert.equal(result.created, false);
  assert.equal(result.actorId, 'avril.systems');
  assert.equal(control.calls.create, 0);
  assert.equal(control.calls.catalog, 0);
});

test('dos organizaciones tienen actores y targets distintos', async () => {
  const { store, targets } = makeStore();
  const controlA = makeControl();
  const controlB = makeControl();
  const a = await provisionGateway({
    organizationId: 'org-a',
    actorAddress: '0xadmin_a',
    store,
    control: controlA.control,
    discover: makeDiscover(),
  });
  const b = await provisionGateway({
    organizationId: 'org-b',
    actorAddress: '0xadmin_b',
    store,
    control: controlB.control,
    discover: makeDiscover(),
  });
  assert.notEqual(a.actorId, b.actorId);
  assert.equal(targets.get('org-a:digitalocean').actorId, gatewayActorForOrganization('org-a'));
  assert.equal(targets.get('org-b:digitalocean').actorId, gatewayActorForOrganization('org-b'));
});

test('no reutiliza un endpoint existente con otro actor', async () => {
  const { store } = makeStore();
  const control = makeControl({
    existingEndpoint: {
      id: 'ep-other',
      name: gatewayEndpointName('org-a'),
      mcpUrl: 'https://actions.do-ai.run/mcp/endpoint/ep-other',
      actorId: 'avril.systems',
    },
  });
  await assert.rejects(
    () =>
      provisionGateway({
        organizationId: 'org-a',
        actorAddress: '0xadmin',
        store,
        control: control.control,
        discover: makeDiscover(),
      }),
    (error) => error instanceof GatewayProvisionError && error.code === 'endpoint_actor_mismatch',
  );
});

test('sin tools read-only no crea endpoint', async () => {
  const { store } = makeStore();
  const control = makeControl({ catalog: [] });
  await assert.rejects(
    () =>
      provisionGateway({
        organizationId: 'org-a',
        actorAddress: '0xadmin',
        store,
        control: control.control,
        discover: makeDiscover(),
      }),
    (error) => error instanceof GatewayProvisionError && error.code === 'no_read_only_tools',
  );
  assert.equal(control.calls.create, 0);
});
