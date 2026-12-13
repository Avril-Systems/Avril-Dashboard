import './ts-resolver.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseGenUiDocument,
  parseModelGenUiBlock,
} from '../src/modules/generativeUi/schema.ts';
import { buildTurnGenUi } from '../src/modules/generativeUi/turn.ts';

const proposal = {
  id: 'conectar',
  type: 'action',
  props: { kind: 'connect_integration', source: 'digitalocean', provider: 'gmail' },
};

const full = {
  id: 'conectar',
  type: 'action',
  props: {
    kind: 'connect_integration',
    source: 'digitalocean',
    provider: 'gmail',
    displayName: 'Gmail',
    status: 'disconnected',
    canConnect: true,
    canRequest: false,
    requiresRole: 'admin',
    actionId: 'act_0123456789abcdef',
    expiresAt: Date.now() + 60_000,
  },
};

test('el modelo solo puede proponer kind + source/provider', () => {
  const parsed = parseModelGenUiBlock(proposal);
  assert.equal(parsed.ok, true);
  const invalid = parseModelGenUiBlock({ ...proposal, props: { ...proposal.props, source: 'otro' } });
  assert.equal(invalid.ok, false);
});

test('el documento persistido exige el bloque enriquecido', () => {
  assert.equal(parseGenUiDocument({ v: 1, blocks: [full] }).ok, true);
  assert.equal(parseGenUiDocument({ v: 1, blocks: [proposal] }).ok, false);
  const badId = { ...full, props: { ...full.props, actionId: 'nope' } };
  assert.equal(parseGenUiDocument({ v: 1, blocks: [badId] }).ok, false);
});

test('buildTurnGenUi conserva la acción enriquecida', () => {
  const result = buildTurnGenUi({ blocks: [full] });
  assert.ok(result.doc);
  assert.equal(result.doc.blocks.length, 1);
  assert.equal(result.doc.blocks[0].type, 'action');
});

test('el paquete de GitHub incluye repositorios e issues, no escrituras', async () => {
  const { resolveCapabilityPack } = await import('../src/lib/integrations/capabilities.ts');
  const pack = resolveCapabilityPack('digitalocean', 'github', []);
  assert.ok(pack.includes('github_list_auth_user_repos'));
  assert.ok(pack.includes('github_list_issues'));
  assert.ok(pack.includes('github_list_pull_requests'));
  assert.ok(pack.every((tool) => !/create|update|delete|merge|send/i.test(tool)));
});

test('proveedores sin pack usan solo lecturas seguras', async () => {
  const { resolveCapabilityPack } = await import('../src/lib/integrations/capabilities.ts');
  const pack = resolveCapabilityPack('digitalocean', 'custom', [
    'custom_list_items',
    'custom_get_item',
    'custom_create_item',
    'custom_delete_item',
  ]);
  assert.deepEqual(pack, ['custom_list_items', 'custom_get_item']);
});

test('activity_table acepta referencias con guiones bajos y no exige filas', async () => {
  const { parseModelGenUiBlock } = await import('../src/modules/generativeUi/schema.ts');
  const parsed = parseModelGenUiBlock({
    id: 'repos',
    type: 'activity_table',
    props: { title: 'Repositorios', activityId: 'act_mxlrb5he_htvvc4', pageSize: 25 },
  });
  assert.equal(parsed.ok, true);
});

test('detecta conectar Notion/Drive sin nombrar DigitalOcean', async () => {
  const { detectConnectIntent } = await import('../src/lib/integrations/connectIntent.ts');
  assert.deepEqual(detectConnectIntent('ayúdame a conectarme a notion'), {
    source: 'digitalocean',
    provider: 'notion',
  });
  assert.deepEqual(detectConnectIntent('conéctame a Google Drive'), {
    source: 'digitalocean',
    provider: 'google-drive',
  });
  assert.equal(detectConnectIntent('lista mis archivos'), null);
});
