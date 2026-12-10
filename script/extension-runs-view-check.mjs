import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyExtensionError,
  extensionRunStatus,
  redactText,
  redactValue,
  safeHttpUrl,
  toExtensionRunView,
} from '../src/lib/extensionRunsView.ts';

const base = {
  activityId: 'act_1',
  runId: 'run_1',
  status: 'completed',
  toolId: 'you-search',
  extensionKey: 'youcom',
  createdAt: '2026-12-09T10:00:00.000Z',
  error: null,
  summary: null,
};

test('completed sin error del proveedor es éxito', () => {
  const view = toExtensionRunView({ ...base, summary: { latencyMs: 412, httpStatus: 200 } });
  assert.equal(view.status, 'ok');
  assert.equal(view.rawStatus, 'completed');
  assert.equal(view.latencyMs, 412);
  assert.equal(view.httpStatus, 200);
  assert.equal(view.note, undefined);
});

test('completed con errorKind del proveedor NO es éxito (HTTP 200 incluido)', () => {
  const view = toExtensionRunView({
    ...base,
    summary: { httpStatus: 200, errorKind: 'rate_limited', errorSource: 'provider' },
  });
  assert.equal(view.status, 'failed');
  assert.equal(view.errorKind, 'rate_limited');
  assert.equal(view.errorSource, 'provider');
  assert.equal(view.httpStatus, 200);
  assert.match(view.note ?? '', /no se cuenta como éxito/);
});

test('completed con isError se muestra como fallo', () => {
  const view = toExtensionRunView({ ...base, summary: { isError: true } });
  assert.equal(view.status, 'failed');
});

test('blocked y failed conservan su significado', () => {
  assert.equal(extensionRunStatus({ ...base, status: 'blocked' }).status, 'blocked');
  assert.equal(extensionRunStatus({ ...base, status: 'failed' }).status, 'failed');
  assert.equal(extensionRunStatus({ ...base, status: 'queued' }).status, 'queued');
  assert.equal(extensionRunStatus({ ...base, status: 'running' }).status, 'running');
  assert.equal(extensionRunStatus({ ...base, status: 'cancelled' }).status, 'cancelled');
});

test('un estado desconocido no se inventa como éxito', () => {
  const view = toExtensionRunView({ ...base, status: 'stopped' });
  assert.equal(view.status, 'unknown');
  assert.equal(view.rawStatus, 'stopped');
});

test('mcp_call_failed:rate_limited se normaliza a errorKind y mensaje humano', () => {
  const view = toExtensionRunView({
    ...base,
    status: 'failed',
    error: 'mcp_call_failed:rate_limited:JSON-RPC request failed.',
  });
  assert.equal(view.status, 'failed');
  assert.equal(view.errorKind, 'rate_limited');
  assert.equal(view.errorSource, 'mcp');
  assert.equal(view.message, 'JSON-RPC request failed.');
});

test('extension_denied:<code> se normaliza a code', () => {
  const view = toExtensionRunView({ ...base, status: 'failed', error: 'extension_denied:tool_not_allowed' });
  assert.equal(view.code, 'tool_not_allowed');
  assert.equal(view.message, 'tool_not_allowed');
});

test('fetch_blocked:<code> se normaliza sin exponer detalles internos', () => {
  const view = toExtensionRunView({
    ...base,
    status: 'failed',
    error: 'fetch_blocked:ssrf:Host bloqueado por sandbox de seguridad: 10.0.0.1',
  });
  assert.equal(view.code, 'ssrf');
  assert.equal(view.errorSource, 'native');
  assert.equal(view.message, 'Host bloqueado por sandbox de seguridad: 10.0.0.1');
});

test('prefijos desconocidos no fabrican clasificación', () => {
  assert.deepEqual(classifyExtensionError('algo falló sin prefijo'), {});
  assert.deepEqual(classifyExtensionError('mcp_call_failed:invented_kind'), { errorSource: 'mcp' });
  assert.deepEqual(classifyExtensionError(null), {});
});

test('expone provider, requestId y rpcCode solo si existen', () => {
  const withMeta = toExtensionRunView({
    ...base,
    summary: { provider: 'you.com', requestId: 'search_uuid_1', rpcCode: -32029 },
  });
  assert.equal(withMeta.provider, 'you.com');
  assert.equal(withMeta.requestId, 'search_uuid_1');
  assert.equal(withMeta.rpcCode, -32029);

  const withoutMeta = toExtensionRunView({ ...base });
  assert.equal(withoutMeta.provider, undefined);
  assert.equal(withoutMeta.requestId, undefined);
  assert.equal(withoutMeta.rpcCode, undefined);
  assert.equal(withoutMeta.httpStatus, undefined);
});

test('rpcCode no numérico se ignora', () => {
  const view = toExtensionRunView({ ...base, summary: { rpcCode: '-32029' } });
  assert.equal(view.rpcCode, undefined);
});

test('el mensaje de error oculta tokens, correos y URLs con credenciales', () => {
  const view = toExtensionRunView({
    ...base,
    status: 'failed',
    error: 'fallo con Bearer abc.def.ghi y sk-live-1234567890abcdef1234 para buyer@example.com',
  });
  assert.equal(view.message?.includes('abc.def.ghi'), false);
  assert.equal(view.message?.includes('sk-live'), false);
  assert.equal(view.message?.includes('buyer@example.com'), false);
  assert.match(view.message ?? '', /oculto/);
});

test('redactText y redactValue cubren patrones y claves sensibles', () => {
  assert.match(redactText('token=super-secreto&q=ok'), /\[oculto\]/);
  const value = redactValue({
    ok: 'visible',
    apiKey: 'no-debe-salir',
    nested: { authorization: 'Bearer xyz', note: 'hola' },
  });
  assert.equal(value.ok, 'visible');
  assert.equal(value.apiKey, '[oculto]');
  assert.deepEqual(value.nested, { authorization: '[oculto]', note: 'hola' });
});

test('safeHttpUrl acepta http(s) y descarta esquemas ejecutables o basura', () => {
  assert.equal(safeHttpUrl('https://example.com/a'), 'https://example.com/a');
  assert.equal(safeHttpUrl('https://user:pass@example.com/a'), 'https://example.com/a');
  assert.equal(safeHttpUrl('javascript:alert(1)'), undefined);
  assert.equal(safeHttpUrl('data:text/html,hola'), undefined);
  assert.equal(safeHttpUrl('no es una url'), undefined);
  assert.equal(safeHttpUrl(''), undefined);
});

test('fila vacía no inventa estado ni metadatos', () => {
  const view = toExtensionRunView({ status: 'failed' });
  assert.equal(view.status, 'failed');
  assert.equal(view.message, undefined);
  assert.equal(view.code, undefined);
  assert.equal(view.errorKind, undefined);
  assert.equal(view.activityId, undefined);
});

test('el prefijo de máquina nunca se muestra como mensaje principal', () => {
  const view = toExtensionRunView({
    ...base,
    status: 'failed',
    error: 'mcp_initialize_failed:timeout',
  });
  assert.equal(view.errorKind, 'timeout');
  assert.equal(view.message, 'timeout');
});
