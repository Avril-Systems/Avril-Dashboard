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
