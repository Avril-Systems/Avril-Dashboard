import readline from 'node:readline';

const VENICE_BASE_URL = (process.env.VENICE_API_BASE_URL || 'https://api.venice.ai/api/v1').replace(/\/+$/, '');
const VENICE_API_KEY = process.env.VENICE_API_KEY || '';
// Modo de ejecución: `mock` por defecto; `live` solo si se pide explícitamente.
// `VENICE_API_KEY` por sí sola nunca habilita llamadas que consuman crédito.
const MODE = (process.env.VENICE_MCP_MODE || '').toLowerCase(); // 'mock' | 'live' | ''

const TOOLS = [
  {
    name: 'venice_list_models',
    description:
      'Consulta los modelos reales disponibles en Venice AI (GET /api/v1/models; endpoint público según API Reference), filtrable por tipo (all, image, video, text).',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        type: {
          type: 'string',
          enum: ['all', 'image', 'video', 'text'],
          description: 'Filtro opcional de modalidad (default: all).',
        },
      },
    },
  },
  {
    name: 'venice_estimate_cost',
    description:
      'Calcula o consulta el presupuesto estimado en créditos/USD antes de generar una imagen (pricing oficial en GET /api/v1/models) o video (POST /api/v1/video/quote). No consume créditos de generación.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['media_type', 'model'],
      properties: {
        media_type: {
          type: 'string',
          enum: ['image', 'video'],
          description: 'Modalidad a cotizar antes de generar: image o video.',
        },
        model: {
          type: 'string',
          minLength: 1,
          maxLength: 120,
          description: 'ID real del modelo en Venice AI (ej. flux-3.1, nano-banana-3, seedance-2-0-text-to-video-basic).',
        },
        prompt: {
          type: 'string',
          maxLength: 2000,
          description: 'Idea o prompt descriptivo opcional del cliente para contexto de cotización.',
        },
        width: { type: 'integer', minimum: 256, maximum: 2048, description: 'Ancho en px para imagen (default: 1024).' },
        height: { type: 'integer', minimum: 256, maximum: 2048, description: 'Alto en px para imagen (default: 1024).' },
        duration: { type: 'string', enum: ['5s', '10s', '15s', '30s'], description: 'Duración para cotización de video (default: 5s).' },
        aspect_ratio: { type: 'string', enum: ['16:9', '9:16', '1:1'], description: 'Relación de aspecto para video (default: 16:9).' },
        resolution: { type: 'string', enum: ['480p', '720p', '1080p'], description: 'Resolución objetivo para video (default: 720p).' },
        audio: { type: 'boolean', description: 'Incluir audio en la cotización de video si el modelo lo soporta (default: false).' },
      },
    },
  },
  {
    name: 'venice_generate_image',
    description:
      'Valida parámetros y solicita generación de imagen a Venice AI (POST /api/v1/image/generate). No expone API keys ni inventa modelos.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['prompt', 'model'],
      properties: {
        prompt: { type: 'string', minLength: 3, maxLength: 2000, description: 'Prompt descriptivo de la imagen.' },
        model: { type: 'string', minLength: 1, maxLength: 120, description: 'ID real de modelo de imagen (ej. flux-3.1, nano-banana-3).' },
        width: { type: 'integer', minimum: 256, maximum: 2048, description: 'Ancho en px (default: 1024).' },
        height: { type: 'integer', minimum: 256, maximum: 2048, description: 'Alto en px (default: 1024).' },
        steps: { type: 'integer', minimum: 1, maximum: 50, description: 'Pasos de inferencia opcionales.' },
        safe_mode: { type: 'boolean', description: 'Filtro de seguridad (default: true).' },
        format: { type: 'string', enum: ['webp', 'png', 'jpeg'], description: 'Formato de salida (default: webp).' },
      },
    },
  },
  {
    name: 'venice_queue_video',
    description:
      'Encola una solicitud asíncrona de generación de video según la spec oficial de Venice AI (POST /api/v1/video/queue), devolviendo queue_id para polling.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['prompt', 'model'],
      properties: {
        prompt: { type: 'string', minLength: 3, maxLength: 1500, description: 'Descripción de la escena de video.' },
        model: { type: 'string', minLength: 1, maxLength: 120, description: 'ID real de modelo de video (ej. seedance-2-0-text-to-video-basic, happywan).' },
        duration: { type: 'string', enum: ['5s', '10s', '15s', '30s'], description: 'Duración según spec /video/queue (default: 5s).' },
        aspect_ratio: { type: 'string', enum: ['16:9', '9:16', '1:1'], description: 'Relación de aspecto (default: 16:9).' },
        resolution: { type: 'string', enum: ['480p', '720p', '1080p'], description: 'Resolución objetivo (default: 720p).' },
        negative_prompt: { type: 'string', maxLength: 1000, description: 'Prompt negativo opcional.' },
      },
    },
  },
  {
    name: 'venice_retrieve_video',
    description:
      'Recupera el estado y resultado (download_url) de una generación de video encolada usando queue_id (POST /api/v1/video/retrieve).',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['queue_id', 'model'],
      properties: {
        queue_id: { type: 'string', minLength: 1, maxLength: 120, description: 'Identificador queue_id devuelto por POST /api/v1/video/queue.' },
        model: { type: 'string', minLength: 1, maxLength: 120, description: 'Modelo asociado a la solicitud encolada.' },
      },
    },
  },
];

function validationError(message, details = []) {
  return {
    ok: false,
    error_code: 'INVALID_INPUT',
    message,
    details,
  };
}

function validateEstimateArgs(args) {
  const errors = [];
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    return validationError('Los argumentos deben ser un objeto JSON.');
  }
  if (!['image', 'video'].includes(args.media_type)) {
    errors.push('media_type es obligatorio y debe ser image o video.');
  }
  if (typeof args.model !== 'string' || !args.model.trim()) {
    errors.push('model es obligatorio y debe coincidir con un ID real de Venice AI.');
  }
  if (args.media_type === 'image') {
    for (const dim of ['width', 'height']) {
      if (args[dim] !== undefined && (!Number.isInteger(args[dim]) || args[dim] < 256 || args[dim] > 2048)) {
        errors.push(`${dim} debe ser un entero entre 256 y 2048.`);
      }
    }
  }
  if (args.media_type === 'video') {
    if (args.duration !== undefined && !['5s', '10s', '15s', '30s'].includes(args.duration)) {
      errors.push('duration debe ser 5s, 10s, 15s o 30s.');
    }
    if (args.aspect_ratio !== undefined && !['16:9', '9:16', '1:1'].includes(args.aspect_ratio)) {
      errors.push('aspect_ratio debe ser 16:9, 9:16 o 1:1.');
    }
    if (args.resolution !== undefined && !['480p', '720p', '1080p'].includes(args.resolution)) {
      errors.push('resolution debe ser 480p, 720p o 1080p.');
    }
  }
  if (errors.length) {
    return validationError('Error de validación en venice_estimate_cost.', errors);
  }
  return {
    ok: true,
    normalized: {
      media_type: args.media_type,
      model: args.model.trim(),
      ...(typeof args.prompt === 'string' && args.prompt.trim() ? { prompt: args.prompt.trim() } : {}),
      ...(args.media_type === 'image'
        ? {
            width: args.width ?? 1024,
            height: args.height ?? 1024,
          }
        : {
            duration: args.duration ?? '5s',
            aspect_ratio: args.aspect_ratio ?? '16:9',
            resolution: args.resolution ?? '720p',
            audio: Boolean(args.audio),
          }),
    },
  };
}

function validateImageArgs(args) {
  const errors = [];
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    return validationError('Los argumentos deben ser un objeto JSON.');
  }
  if (typeof args.prompt !== 'string' || args.prompt.trim().length < 3) {
    errors.push('prompt es obligatorio y debe tener al menos 3 caracteres.');
  } else if (args.prompt.length > 2000) {
    errors.push('prompt no puede exceder 2000 caracteres.');
  }
  if (typeof args.model !== 'string' || !args.model.trim()) {
    errors.push('model es obligatorio y debe coincidir con un ID verificado en GET /api/v1/models.');
  }
  for (const dim of ['width', 'height']) {
    if (args[dim] !== undefined) {
      if (!Number.isInteger(args[dim]) || args[dim] < 256 || args[dim] > 2048) {
        errors.push(`${dim} debe ser un entero entre 256 y 2048.`);
      }
    }
  }
  if (args.steps !== undefined && (!Number.isInteger(args.steps) || args.steps < 1 || args.steps > 50)) {
    errors.push('steps debe ser un entero entre 1 y 50.');
  }
  if (args.format !== undefined && !['webp', 'png', 'jpeg'].includes(args.format)) {
    errors.push('format debe ser webp, png o jpeg.');
  }
  if (errors.length) {
    return validationError('Error de validación en venice_generate_image.', errors);
  }
  return {
    ok: true,
    normalized: {
      prompt: args.prompt.trim(),
      model: args.model.trim(),
      width: args.width ?? 1024,
      height: args.height ?? 1024,
      ...(args.steps !== undefined ? { steps: args.steps } : {}),
      safe_mode: args.safe_mode !== undefined ? Boolean(args.safe_mode) : true,
      format: args.format ?? 'webp',
    },
  };
}

function validateVideoQueueArgs(args) {
  const errors = [];
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    return validationError('Los argumentos deben ser un objeto JSON.');
  }
  if (typeof args.prompt !== 'string' || args.prompt.trim().length < 3) {
    errors.push('prompt es obligatorio y debe tener al menos 3 caracteres.');
  } else if (args.prompt.length > 1500) {
    errors.push('prompt no puede exceder 1500 caracteres.');
  }
  if (typeof args.model !== 'string' || !args.model.trim()) {
    errors.push('model es obligatorio.');
  }
  if (args.duration !== undefined && !['5s', '10s', '15s', '30s'].includes(args.duration)) {
    errors.push('duration debe ser 5s, 10s, 15s o 30s.');
  }
  if (args.aspect_ratio !== undefined && !['16:9', '9:16', '1:1'].includes(args.aspect_ratio)) {
    errors.push('aspect_ratio debe ser 16:9, 9:16 o 1:1.');
  }
  if (args.resolution !== undefined && !['480p', '720p', '1080p'].includes(args.resolution)) {
    errors.push('resolution debe ser 480p, 720p o 1080p.');
  }
  if (errors.length) {
    return validationError('Error de validación en venice_queue_video.', errors);
  }
  return {
    ok: true,
    normalized: {
      model: args.model.trim(),
      prompt: args.prompt.trim(),
      duration: args.duration ?? '5s',
      aspect_ratio: args.aspect_ratio ?? '16:9',
      resolution: args.resolution ?? '720p',
      consents: {},
      ...(typeof args.negative_prompt === 'string' && args.negative_prompt.trim()
        ? { negative_prompt: args.negative_prompt.trim() }
        : {}),
    },
  };
}

function shouldUseMock() {
  // Solo `VENICE_MCP_MODE=live` habilita tráfico real. Cualquier otro valor
  // (incluido el vacío y `VENICE_API_KEY` presente) permanece en mock etiquetado.
  return MODE !== 'live';
}

async function callVeniceApi(pathname, { method = 'GET', body, requireAuth = true } = {}) {
  const url = `${VENICE_BASE_URL}${pathname}`;
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    ...(requireAuth && VENICE_API_KEY ? { Authorization: `Bearer ${VENICE_API_KEY}` } : {}),
  };
  const response = await fetch(url, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = { rawText: text };
  }
  return { status: response.status, ok: response.ok, data: parsed };
}

async function handleToolCall(name, rawArgs = {}) {
  if (name === 'venice_list_models') {
    const typeFilter = rawArgs?.type || 'all';
    if (!['all', 'image', 'video', 'text'].includes(typeFilter)) {
      return validationError('type debe ser all, image, video o text.');
    }
    if (shouldUseMock()) {
      return {
        source: '[MOCK]',
        endpoint: 'GET /api/v1/models',
        note: 'Prueba simulada etiquetada. GET /api/v1/models es público en Venice API: exporte VENICE_MCP_MODE=live para consultar el catálogo real sin consumir créditos.',
        filter: typeFilter,
        status: 'mock_ready',
        verified_examples_from_docs: {
          image: ['nano-banana-3', 'flux-3.1', 'flux-3.1-fast'],
          video: ['seedance-2-0-text-to-video-basic', 'happywan'],
        },
      };
    }
    const res = await callVeniceApi(typeFilter === 'all' ? '/models' : `/models?type=${encodeURIComponent(typeFilter)}`, {
      requireAuth: Boolean(VENICE_API_KEY),
    });
    if (!res.ok) {
      return {
        source: '[REAL]',
        endpoint: 'GET /api/v1/models',
        status: 'error',
        http_status: res.status,
        error: res.data,
      };
    }
    const items = Array.isArray(res.data?.data) ? res.data.data : Array.isArray(res.data) ? res.data : [];
    return {
      source: '[REAL]',
      endpoint: 'GET /api/v1/models',
      status: 'completed',
      count: items.length,
      models: items.map((m) => ({
        id: m.id,
        type: m.type ?? 'unknown',
        pricing: m.model_spec?.pricing ?? null,
      })),
    };
  }

  if (name === 'venice_estimate_cost') {
    const check = validateEstimateArgs(rawArgs);
    if (!check.ok) return check;
    const params = check.normalized;

    if (params.media_type === 'image') {
      if (shouldUseMock()) {
        return {
          source: '[MOCK]',
          endpoint: 'GET /api/v1/models?type=image',
          status: 'mock_quoted',
          media_type: 'image',
          model: params.model,
          requested_specs: { width: params.width, height: params.height },
          estimated_cost: null,
          note: 'Cotización previa simulada etiquetada (VENICE_MCP_MODE=live para consultar model_spec.pricing real).',
        };
      }
      const res = await callVeniceApi('/models?type=image', { requireAuth: Boolean(VENICE_API_KEY) });
      if (!res.ok) {
        return {
          source: '[REAL]',
          endpoint: 'GET /api/v1/models?type=image',
          status: 'error',
          http_status: res.status,
          error: res.data,
        };
      }
      const items = Array.isArray(res.data?.data) ? res.data.data : Array.isArray(res.data) ? res.data : [];
      const found = items.find((m) => m.id === params.model);
      if (!found) {
        return {
          source: '[REAL]',
          endpoint: 'GET /api/v1/models?type=image',
          status: 'model_not_found',
          model: params.model,
          available_image_models: items.map((m) => m.id),
        };
      }
      return {
        source: '[REAL]',
        endpoint: 'GET /api/v1/models?type=image',
        status: 'quoted',
        media_type: 'image',
        model: found.id,
        requested_specs: { width: params.width, height: params.height },
        pricing: found.model_spec?.pricing ?? null,
        note: 'Tarifa oficial reportada por el catálogo de Venice AI antes de ejecutar POST /api/v1/image/generate (0 créditos consumidos en esta consulta).',
      };
    }

    // media_type === 'video'
    const quoteBody = {
      model: params.model,
      duration: params.duration,
      aspect_ratio: params.aspect_ratio,
      resolution: params.resolution,
      audio: params.audio,
    };

    if (shouldUseMock()) {
      return {
        source: '[MOCK]',
        endpoint: 'POST /api/v1/video/quote',
        status: 'mock_quoted',
        media_type: 'video',
        request_echo: quoteBody,
        quote: null,
        note: 'Cotización previa simulada etiquetada según spec oficial POST /api/v1/video/quote. Requiere VENICE_API_KEY y VENICE_MCP_MODE=live para consultar la cotización exacta en vivo.',
      };
    }

    const res = await callVeniceApi('/video/quote', { method: 'POST', body: quoteBody });
    if (!res.ok) {
      return {
        source: '[REAL]',
        endpoint: 'POST /api/v1/video/quote',
        status: 'failed',
        http_status: res.status,
        error: res.data,
      };
    }
    return {
      source: '[REAL]',
      endpoint: 'POST /api/v1/video/quote',
      status: 'quoted',
      media_type: 'video',
      request_echo: quoteBody,
      quote: res.data,
      note: 'Cotización oficial previa a la generación (POST /api/v1/video/quote); no inicia renderizado ni descuenta saldo.',
    };
  }

  if (name === 'venice_generate_image') {
    const check = validateImageArgs(rawArgs);
    if (!check.ok) return check;
    const payload = check.normalized;

    if (shouldUseMock()) {
      return {
        source: '[MOCK]',
        endpoint: 'POST /api/v1/image/generate',
        note: 'Prueba simulada etiquetada (0 créditos en cuenta): sin consumo real. Configure VENICE_API_KEY con saldo y VENICE_MCP_MODE=live para ejecución real.',
        status: 'mock_completed',
        request_echo: payload,
        result: {
          has_image_data: false,
          format: payload.format,
        },
      };
    }

    const res = await callVeniceApi('/image/generate', { method: 'POST', body: payload });
    if (!res.ok) {
      return {
        source: '[REAL]',
        endpoint: 'POST /api/v1/image/generate',
        status: 'failed',
        http_status: res.status,
        error: res.data,
      };
    }
    return {
      source: '[REAL]',
      endpoint: 'POST /api/v1/image/generate',
      status: 'completed',
      http_status: res.status,
      id: res.data?.id ?? 'sync_response',
      result_keys: res.data && typeof res.data === 'object' ? Object.keys(res.data) : [],
      has_images_array: Array.isArray(res.data?.images),
    };
  }

  if (name === 'venice_queue_video') {
    const check = validateVideoQueueArgs(rawArgs);
    if (!check.ok) return check;
    const payload = check.normalized;

    if (shouldUseMock()) {
      return {
        source: '[MOCK]',
        endpoint: 'POST /api/v1/video/queue',
        note: 'Prueba simulada etiquetada (0 créditos en cuenta): encolado asíncrono según spec oficial /video/queue.',
        status: 'mock_queued',
        queue_id: 'mock-queue-123e4567-e89b-12d3-a456-426614174000',
        request_echo: payload,
        next_step: 'Invocar venice_retrieve_video con queue_id y model (POST /api/v1/video/retrieve).',
      };
    }

    const res = await callVeniceApi('/video/queue', { method: 'POST', body: payload });
    if (!res.ok) {
      return {
        source: '[REAL]',
        endpoint: 'POST /api/v1/video/queue',
        status: 'failed',
        http_status: res.status,
        error: res.data,
      };
    }
    return {
      source: '[REAL]',
      endpoint: 'POST /api/v1/video/queue',
      status: 'queued',
      http_status: res.status,
      queue_id: res.data?.queue_id ?? null,
      model: res.data?.model ?? payload.model,
      download_url: res.data?.download_url ?? null,
    };
  }

  if (name === 'venice_retrieve_video') {
    if (!rawArgs || typeof rawArgs.queue_id !== 'string' || !rawArgs.queue_id.trim()) {
      return validationError('queue_id es obligatorio.');
    }
    if (typeof rawArgs.model !== 'string' || !rawArgs.model.trim()) {
      return validationError('model es obligatorio.');
    }
    const payload = {
      queue_id: rawArgs.queue_id.trim(),
      model: rawArgs.model.trim(),
    };

    if (shouldUseMock()) {
      return {
        source: '[MOCK]',
        endpoint: 'POST /api/v1/video/retrieve',
        status: 'mock_completed',
        queue_id: payload.queue_id,
        model: payload.model,
        download_url: null,
        note: 'Recuperación/estado simulado etiquetado según spec oficial POST /api/v1/video/retrieve.',
      };
    }

    const res = await callVeniceApi('/video/retrieve', { method: 'POST', body: payload });
    if (!res.ok) {
      return {
        source: '[REAL]',
        endpoint: 'POST /api/v1/video/retrieve',
        status: 'failed',
        http_status: res.status,
        error: res.data,
      };
    }
    return {
      source: '[REAL]',
      endpoint: 'POST /api/v1/video/retrieve',
      status: res.data?.download_url ? 'completed' : 'processing',
      http_status: res.status,
      queue_id: payload.queue_id,
      download_url: res.data?.download_url ?? null,
    };
  }

  return {
    ok: false,
    error_code: 'UNKNOWN_TOOL',
    message: `Herramienta desconocida: ${name}`,
  };
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try {
    req = JSON.parse(trimmed);
  } catch {
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })}\n`);
    return;
  }

  const { id, method, params } = req;
  if (method === 'initialize') {
    process.stdout.write(
      `${JSON.stringify({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          serverInfo: { name: 'venice-ai-mcp', version: '0.3.0' },
          capabilities: { tools: {} },
        },
      })}\n`
    );
    return;
  }

  if (method === 'tools/list') {
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result: { tools: TOOLS } })}\n`);
    return;
  }

  if (method === 'tools/call') {
    const toolName = params?.name;
    const toolArgs = params?.arguments ?? {};
    try {
      const payload = await handleToolCall(toolName, toolArgs);
      const isError = payload?.ok === false || payload?.status === 'error' || payload?.status === 'failed';
      process.stdout.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id,
          result: {
            isError,
            content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
          },
        })}\n`
      );
    } catch (err) {
      process.stdout.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [{ type: 'text', text: JSON.stringify({ error: err instanceof Error ? err.message : String(err) }) }],
          },
        })}\n`
      );
    }
    return;
  }

  if (id !== undefined) {
    process.stdout.write(
      `${JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } })}\n`
    );
  }
});