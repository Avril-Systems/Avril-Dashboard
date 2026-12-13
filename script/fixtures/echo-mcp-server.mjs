/**
 * Servidor MCP `stdio` de prueba (solo tests).
 *
 * Existe para validar el transporte genérico de Extensions sin depender de
 * Venice ni de red. No se registra en un runtime real: el registro lo marca
 * como `environment: 'test'` y exige `EXTENSION_ENABLE_TEST_SERVERS=1`.
 */

import readline from 'node:readline';

const TOOLS = [
  {
    name: 'echo',
    description: 'Devuelve los argumentos recibidos.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['message'],
      properties: { message: { type: 'string', minLength: 1, maxLength: 200 } },
    },
  },
  {
    name: 'slow',
    description: 'Responde tras un retraso (prueba de timeout).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'mock',
    description: 'Devuelve un resultado [MOCK] (prueba de guardia anti-mock).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'quote_cost',
    description: 'Cotiza una operación con costo (G4).',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['units'],
      properties: { units: { type: 'integer', minimum: 1, maximum: 10 } },
    },
  },
  {
    name: 'write_cost',
    description: 'Escritura con costo real reportado (G4).',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['units'],
      properties: { units: { type: 'integer', minimum: 1, maximum: 10 } },
    },
  },
  {
    name: 'write_fail',
    description: 'Escritura que falla antes de cualquier efecto (G4).',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['units'],
      properties: { units: { type: 'integer', minimum: 1, maximum: 10 } },
    },
  },
  {
    name: 'write_slow',
    description: 'Escritura que excede el timeout del worker (resultado incierto).',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['units'],
      properties: { units: { type: 'integer', minimum: 1, maximum: 10 } },
    },
  },
  {
    name: 'artifact_text',
    description: 'Devuelve un artefacto de texto para G5.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'artifact_image',
    description: 'Devuelve un artefacto PNG mínimo para G5.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'queue_job',
    description: 'Simula el queue de un video asíncrono (V3).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'retrieve_job',
    description: 'Simula la recuperación de un video asíncrono (V3).',
    inputSchema: {
      type: 'object',
      properties: {
        queue_id: { type: 'string' },
        model: { type: 'string' },
        download_url: { type: 'string' },
      },
    },
  },
];

function reply(id, result) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
}

function replyError(id, code, message) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } })}\n`);
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on('line', async (line) => {
  if (!line.trim()) return;
  let request;
  try {
    request = JSON.parse(line);
  } catch {
    process.stdout.write(
      `${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })}\n`
    );
    return;
  }
  const { id, method, params } = request;

  if (method === 'initialize') {
    reply(id, {
      protocolVersion: '2024-11-05',
      serverInfo: { name: 'fixture-echo', version: '0.0.1' },
      capabilities: { tools: {} },
    });
    return;
  }
  if (method === 'notifications/initialized') return;
  if (method === 'tools/list') {
    reply(id, { tools: TOOLS });
    return;
  }
  if (method === 'tools/call') {
    const name = params?.name;
    const args = params?.arguments ?? {};
    if (name === 'echo') {
      if (typeof args.message !== 'string' || !args.message) {
        reply(id, {
          isError: true,
          content: [{ type: 'text', text: JSON.stringify({ error_code: 'INVALID_INPUT' }) }],
        });
        return;
      }
      reply(id, {
        content: [{ type: 'text', text: JSON.stringify({ ok: true, echo: args.message }) }],
      });
      return;
    }
    if (name === 'slow') {
      await new Promise((resolve) => setTimeout(resolve, 2_000));
      reply(id, { content: [{ type: 'text', text: JSON.stringify({ ok: true, slow: true }) }] });
      return;
    }
    if (name === 'quote_cost') {
      reply(id, {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              cost_quote: {
                amountUsd: 0.02,
                currency: 'USD',
                expiresAt: Date.now() + 10 * 60_000,
                quoteId: `fixture-quote-${Date.now()}`,
              },
            }),
          },
        ],
      });
      return;
    }
    if (name === 'write_cost') {
      reply(id, {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              ok: true,
              units: args.units,
              cost_actual: { amountUsd: 0.01, currency: 'USD' },
            }),
          },
        ],
      });
      return;
    }
    if (name === 'write_fail') {
      reply(id, {
        isError: true,
        content: [{ type: 'text', text: JSON.stringify({ error_code: 'FIXTURE_FAILED' }) }],
      });
      return;
    }
    if (name === 'write_slow') {
      await new Promise((resolve) => setTimeout(resolve, 2_500));
      reply(id, {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              ok: true,
              units: args.units,
              cost_actual: { amountUsd: 0.01, currency: 'USD' },
            }),
          },
        ],
      });
      return;
    }
    if (name === 'artifact_text') {
      reply(id, {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              ok: true,
              artifact: {
                base64: Buffer.from('hola artefacto G5').toString('base64'),
                mimeType: 'text/plain',
                name: 'nota.txt',
                retentionDays: 1,
              },
            }),
          },
        ],
      });
      return;
    }
    if (name === 'artifact_image') {
      // PNG 1x1 transparente.
      reply(id, {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              ok: true,
              artifact: {
                base64:
                  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
                mimeType: 'image/png',
                name: 'pixel.png',
                retentionDays: 7,
              },
            }),
          },
        ],
      });
      return;
    }
    if (name === 'queue_job') {
      reply(id, {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              queue_id: `fixture-queue-${Date.now()}`,
              model: 'fixture-video',
              status: 'queued',
              download_url: 'https://example.invalid/fixture-video.mp4',
            }),
          },
        ],
      });
      return;
    }
    if (name === 'retrieve_job') {
      reply(id, {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              status: 'COMPLETED',
              queue_id: args.queue_id,
              model: args.model,
              artifact: {
                base64: Buffer.from('fixture-mp4-bytes').toString('base64'),
                mimeType: 'video/mp4',
                name: 'fixture-video.mp4',
                retentionDays: 2,
              },
            }),
          },
        ],
      });
      return;
    }
    if (name === 'mock') {
      reply(id, {
        content: [{ type: 'text', text: JSON.stringify({ source: '[MOCK]', status: 'mock_completed' }) }],
      });
      return;
    }
    replyError(id, -32602, `Herramienta desconocida: ${String(name)}`);
    return;
  }
  if (id !== undefined) replyError(id, -32601, `Método no encontrado: ${String(method)}`);
});
