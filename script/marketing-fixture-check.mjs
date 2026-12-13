/**
 * Contrato de la fixture reproducible de Marketing.
 *
 * Cubre el briefing que entregó Iván (`harness/original/marketing/briefing_swarmy_s01.json`)
 * contra el normalizador real de `main` (`src/lib/harnessInput.ts`), no contra una copia.
 * Así la fixture no se queda como archivo huérfano: si el contrato de `marketing_campaign`
 * cambia, esta prueba falla.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { HarnessInputError, normalizeActivityInput } from '../src/lib/harnessInput.ts';

const FIXTURE_PATH = new URL(
  '../harness/original/marketing/briefing_swarmy_s01.json',
  import.meta.url,
);
const fixture = JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf8'));

test('la fixture existe y declara al menos una pieza con los campos del contrato', () => {
  assert.ok(Array.isArray(fixture.piezas), 'piezas debe ser un arreglo');
  assert.equal(fixture.piezas.length, 1);
  const [pieza] = fixture.piezas;
  for (const key of ['tipo_pieza', 'tema', 'audiencia', 'oferta', 'cta']) {
    assert.equal(typeof pieza[key], 'string', `${key} debe ser string`);
    assert.ok(pieza[key].trim().length > 0, `${key} no puede estar vacío`);
  }
});

test('la fixture se acepta como string JSON, que es como la manda la UI', () => {
  const { harnessType, input } = normalizeActivityInput(
    'marketing',
    'marketing_campaign',
    { briefing: JSON.stringify(fixture) },
  );
  assert.equal(harnessType, 'marketing');
  assert.equal(input.modelo, undefined);
  assert.ok(input.briefing && typeof input.briefing === 'object');
  assert.equal(input.briefing.piezas.length, 1);
  assert.equal(input.briefing.piezas[0].tipo_pieza, 'post');
});

test('la fixture se acepta como objeto ya parseado', () => {
  const { input } = normalizeActivityInput('marketing', 'marketing_campaign', { briefing: fixture });
  assert.deepEqual(input.briefing, fixture);
});

test('sin briefing el adaptador aplica su propio fallback (input vacío)', () => {
  const { input } = normalizeActivityInput('marketing', 'marketing_campaign', {});
  assert.deepEqual(input, {});
});

test('una campaña con más de 5 piezas se rechaza', () => {
  const tooMany = { piezas: Array.from({ length: 6 }, () => ({ tipo_pieza: 'post' })) };
  assert.throws(
    () => normalizeActivityInput('marketing', 'marketing_campaign', { briefing: tooMany }),
    HarnessInputError,
  );
});

test('un briefing sin "piezas" ni "tipo_pieza" se rechaza', () => {
  assert.throws(
    () => normalizeActivityInput('marketing', 'marketing_campaign', { briefing: { tema: 'x' } }),
    HarnessInputError,
  );
});

test('un briefing con "piezas" vacío se rechaza', () => {
  assert.throws(
    () => normalizeActivityInput('marketing', 'marketing_campaign', { briefing: { piezas: [] } }),
    HarnessInputError,
  );
});

test('site_audit normaliza solo su propio contrato e ignora el briefing', () => {
  const { input } = normalizeActivityInput('marketing', 'site_audit', { briefing: fixture });
  assert.equal(input.url, 'https://avril.systems/');
  assert.equal(input.briefing, undefined);
});
