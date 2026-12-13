/**
 * G4 — contrato puro de cotización, costos y tope diario.
 */

import './ts-resolver.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.EXTENSION_ENABLE_TEST_SERVERS = '1';

const {
  buildQuoteToolArgs,
  decideBudgetReservation,
  extractActualCost,
  extractCommercialPrice,
  extractCostQuote,
  pickQuoteArgs,
  quoteExpiresAt,
  utcDay,
} = await import('../convex/lib/extensionCosts.ts');
const { validateExtensionDefinition } = await import('../convex/lib/extensionPolicy.ts');

const baseExtension = {
  key: 'fixture-cost',
  name: 'Fixture cost',
  type: 'mcp',
  transport: 'stdio',
  stdioServerId: 'fixture-echo',
  authMode: 'none',
};

function tools(overrides = {}) {
  return [
    { name: 'quote_cost', permission: 'read', requiresHumanApproval: false },
    {
      name: 'write_cost',
      permission: 'write',
      requiresHumanApproval: true,
      cost: 'metered',
      quoteToolId: 'quote_cost',
      quoteArgKeys: ['units'],
      ...overrides,
    },
  ];
}

test('quote: extrae cost_quote desde structured o text', () => {
  const quote = { amountUsd: 0.02, currency: 'USD', quoteId: 'q-1', expiresAt: Date.now() + 60_000 };
  assert.deepEqual(extractCostQuote({ structured: { cost_quote: quote } })?.amountUsd, 0.02);
  assert.deepEqual(
    extractCostQuote({ text: JSON.stringify({ cost_quote: quote }) })?.quoteId,
    'q-1',
  );
  assert.equal(extractCostQuote({ structured: { cost_quote: { amountUsd: -1, currency: 'USD' } } }), null);
  assert.equal(extractCostQuote({ structured: { cost_quote: { amountUsd: 1, currency: 'EUR' } } }), null);
  assert.equal(extractCostQuote({ structured: { cost_quote: { amountUsd: 'abc', currency: 'USD' } } }), null);
});

test('costos: real del proveedor y precio comercial son campos distintos', () => {
  const result = {
    structured: {
      cost_actual: { amountUsd: 0.01, currency: 'USD' },
      commercial_price: { amountUsd: 0.03, currency: 'USD' },
    },
  };
  assert.equal(extractActualCost(result), 0.01);
  assert.equal(extractCommercialPrice(result), 0.03);
  assert.equal(extractActualCost({ structured: {} }), null);
  assert.equal(extractCommercialPrice({ structured: {} }), null);
});

test('quote: media_type se deriva de la operación, no del modelo', () => {
  const imageTool = {
    quoteArgKeys: ['model', 'width', 'height'],
    quoteArgs: { media_type: 'image' },
  };
  const videoTool = {
    quoteArgKeys: ['model', 'duration', 'resolution'],
    quoteArgs: { media_type: 'video' },
  };
  assert.deepEqual(buildQuoteToolArgs(imageTool, { model: 'm', width: 1024, height: 1024, prompt: 'x' }), {
    model: 'm',
    width: 1024,
    height: 1024,
    media_type: 'image',
  });
  assert.equal(
    buildQuoteToolArgs(videoTool, { model: 'v', duration: '5s', resolution: '720p' }).media_type,
    'video',
  );
  // Un media_type inyectado en los args de la operación no puede sobrescribir
  // el de la herramienta autorizada.
  assert.equal(
    buildQuoteToolArgs(imageTool, { model: 'm', width: 1024, height: 1024, media_type: 'video' }).media_type,
    'image',
  );
});

test('quote: proyección de args declarada', () => {
  assert.deepEqual(pickQuoteArgs({ units: 2, prompt: 'x' }, ['units']), { units: 2 });
  assert.deepEqual(pickQuoteArgs({ units: 2 }, undefined), { units: 2 });
  assert.deepEqual(pickQuoteArgs({ units: 2 }, []), { units: 2 });
});

test('quote: expiración explícita o TTL desde finishedAt', () => {
  const finished = '2026-12-13T10:00:00.000Z';
  const explicit = { amountUsd: 1, currency: 'USD', expiresAt: Date.parse(finished) + 5_000 };
  assert.equal(quoteExpiresAt(explicit, finished), explicit.expiresAt);
  const fallback = { amountUsd: 1, currency: 'USD' };
  assert.ok(quoteExpiresAt(fallback, finished) > Date.parse(finished));
});

test('presupuesto: falla cerrado sin tope, respeta el disponible', () => {
  assert.equal(
    decideBudgetReservation({ capUsd: null, reservedUsd: 0, settledUsd: 0, amountUsd: 1 }).code,
    'budget_cap_not_configured',
  );
  assert.equal(
    decideBudgetReservation({ capUsd: 0.03, reservedUsd: 0.01, settledUsd: 0.01, amountUsd: 0.02 }).code,
    'budget_exceeded',
  );
  const ok = decideBudgetReservation({ capUsd: 0.03, reservedUsd: 0.01, settledUsd: 0.01, amountUsd: 0.01 });
  assert.equal(ok.ok, true);
  assert.equal(ok.remainingUsd, 0);
});

test('día UTC estable', () => {
  assert.equal(utcDay(Date.parse('2026-12-13T23:59:59.000Z')), '2026-12-13');
  assert.equal(utcDay(Date.parse('2026-12-14T00:00:00.000Z')), '2026-12-14');
});

test('política: metered exige una tool read de cotización', () => {
  const valid = validateExtensionDefinition({ ...baseExtension, tools: tools() });
  assert.equal(valid.ok, true);

  const missing = validateExtensionDefinition({
    ...baseExtension,
    tools: tools({ quoteToolId: undefined }),
  });
  assert.equal(missing.ok, false);
  assert.ok(missing.errors.some((error) => error.includes('quoteToolId')));

  const writeQuote = validateExtensionDefinition({
    ...baseExtension,
    tools: tools({ quoteToolId: 'write_cost' }),
  });
  assert.equal(writeQuote.ok, false);

  const unknown = validateExtensionDefinition({
    ...baseExtension,
    tools: tools({ quoteToolId: 'nope' }),
  });
  assert.equal(unknown.ok, false);

  const quoteArgs = validateExtensionDefinition({
    ...baseExtension,
    tools: tools({ quoteArgs: { media_type: 'image' } }),
  });
  assert.equal(quoteArgs.ok, true);

  const badQuoteArgs = validateExtensionDefinition({
    ...baseExtension,
    tools: tools({ quoteArgs: ['no'] }),
  });
  assert.equal(badQuoteArgs.ok, false);
});
