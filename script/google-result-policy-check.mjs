/**
 * Política de resultados Google: no se persisten cuerpos completos por defecto.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeGoogleWorkspaceResult, googleResultPolicy } from '../src/lib/googleWorkspaceResult.ts';

const ENV = {
  GOOGLE_MCP_MAX_CONTENT_CHARS: '200',
  GOOGLE_MCP_MAX_TEXT_CHARS: '300',
};

test('trunca cuerpos largos y conserva metadatos', () => {
  const body = 'A'.repeat(10_000);
  const result = sanitizeGoogleWorkspaceResult({
    env: ENV,
    structured: {
      id: 'msg-1',
      threadId: 'thread-1',
      subject: 'Propuesta',
      body,
      payload: { mimeType: 'text/plain', body },
    },
    text: `Mensaje con cuerpo ${body}`,
  });
  assert.equal(result.truncated, true);
  assert.equal(result.policy.fullBodiesPersisted, false);
  const value = result.structured;
  assert.equal(value.id, 'msg-1');
  assert.equal(value.subject, 'Propuesta');
  assert.ok(value.body.length < 500);
  assert.match(value.body, /truncado/);
  assert.ok(value.payload.body.length < 500);
  assert.ok(result.text.length <= 400);
  assert.match(result.text, /truncado/);
  assert.ok(result.persistedBytes < result.originalBytes);
});

test('limita arrays grandes (hojas/filas)', () => {
  const values = Array.from({ length: 800 }, (_, index) => [`fila-${index}`, index]);
  const result = sanitizeGoogleWorkspaceResult({
    env: ENV,
    structured: { range: 'Sheet1!A1:B800', values },
    text: null,
  });
  assert.equal(Array.isArray(result.structured.values), true);
  assert.equal(result.structured.values.length, 501);
  assert.match(result.structured.values[500], /omitidos/);
});

test('degrada a resumen si el JSON total sigue siendo enorme', () => {
  const rows = Array.from({ length: 400 }, () => ['x'.repeat(180), 'y'.repeat(180)]);
  const result = sanitizeGoogleWorkspaceResult({
    env: ENV,
    structured: { values: rows },
    text: 'resumen',
  });
  assert.equal(result.truncated, true);
  assert.equal(result.structured.reason, 'result_too_large');
  assert.equal(result.structured.fullBodiesPersisted, undefined);
  assert.match(result.structured.note, /vista previa/i);
});

test('redacta tokens si aparecen en la respuesta', () => {
  const result = sanitizeGoogleWorkspaceResult({
    env: ENV,
    structured: {
      access_token: 'ya29.secreto',
      refresh_token: '1//secreto',
      pageToken: 'token-de-paginacion-permitido',
      note: 'ok',
    },
    text: null,
  });
  assert.equal(result.structured.access_token, '[redacted]');
  assert.equal(result.structured.refresh_token, '[redacted]');
  assert.equal(result.structured.pageToken, 'token-de-paginacion-permitido');
});

test('la política por defecto es 4k/6k y preview-only', () => {
  const policy = googleResultPolicy({});
  assert.equal(policy.maxContentChars, 4000);
  assert.equal(policy.maxTextChars, 6000);
  assert.equal(policy.fullBodiesPersisted, false);
});
