import test from 'node:test';
import assert from 'node:assert/strict';
import { convexErrorMessage } from '../src/lib/convexErrorMessage.ts';

test('ConvexError: recupera code/message desde data', () => {
  const error = Object.assign(new Error('[Request ID: abc] Server Error'), {
    data: { code: 'quote_operation_mismatch', message: 'La cotización corresponde a otra operación.' },
  });
  const text = convexErrorMessage(error);
  assert.match(text, /quote_operation_mismatch/);
  assert.match(text, /otra operación/);
  assert.equal(text.includes('Request ID'), false);
});

test('ConvexError: parsea el JSON del mensaje', () => {
  const error = new Error(
    '[Request ID: x] Server Error Uncaught ConvexError: {"code":"quote_args_mismatch","message":"Los argumentos cambiaron."}',
  );
  const text = convexErrorMessage(error);
  assert.match(text, /quote_args_mismatch/);
  assert.match(text, /argumentos cambiaron/i);
});

test('Error sin detalle: fallback explícito, nunca vacío', () => {
  assert.equal(convexErrorMessage(new Error('[Request ID: x] Server Error')), 'La operación falló sin detalle del servidor.');
  assert.equal(convexErrorMessage(null), 'La operación falló sin detalle del servidor.');
});

test('Error textual normal: se conserva', () => {
  assert.equal(convexErrorMessage(new Error('Falta quoteActivityId.')), 'Falta quoteActivityId.');
});
