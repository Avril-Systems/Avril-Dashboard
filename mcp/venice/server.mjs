import readline from 'node:readline';

const VENICE_BASE_URL = (process.env.VENICE_API_BASE_URL || 'https://api.venice.ai/api/v1').replace(/\/+$/, '');
const VENICE_API_KEY = process.env.VENICE_API_KEY || '';
// Modo de ejecución: `mock` por defecto; `live` solo si se pide explícitamente.
// `VENICE_API_KEY` por sí sola nunca habilita llamadas que consuman crédito.
const MODE = (process.env.VENICE_MCP_MODE || '').toLowerCase(); // 'mock' | 'live' | ''
const QUOTE_TTL_MS = 10 * 60 * 1000;
const MAX_VIDEO_BYTES = Math.max(1_000_000, Math.min(Number(process.env.VENICE_MAX_VIDEO_BYTES || 8_000_000) || 8_000_000, 9_500_000));

/** Contrato G4: cotización normalizada en USD. */
function costQuote(amountUsd, quoteId) {
  const amount = Number(amountUsd);
  if (!Number.isFinite(amount) || amount < 0) return null;
  return {
    amountUsd: amount,
    currency: 'USD',
    expiresAt: Date.now() + QUOTE_TTL_MS,
    quoteId: String(quoteId || `venice-quote-${Date.now()}`).slice(0, 200),
  };
}

/** Precio por imagen según el catálogo oficial (generation, resolutions o quality). */
function imageAmountFromPricing(pricing, specs) {
  if (!pricing || typeof pricing !== 'object') return null;
  if (typeof pricing.generation?.usd === 'number') return pricing.generation.usd;
  const longEdge = Math.max(Number(specs.width) || 1024, Number(specs.height) || 1024);
  const tier = specs.resolution || (longEdge > 3072 ? '4K' : longEdge > 1536 ? '2K' : '1K');
  const resolutions = pricing.resolutions;
  if (resolutions && typeof resolutions === 'object') {
    const order = ['1K', '1.5K', '2K', '4K'];
    const available = order.filter((key) => resolutions[key] && typeof resolutions[key].usd === 'number');
    const chosen = resolutions[tier]?.usd;
    if (typeof chosen === 'number') return chosen;
    for (let index = order.indexOf(tier); index >= 0; index -= 1) {
      const amount = resolutions[order[index]]?.usd;
      if (typeof amount === 'number') return amount;
    }
    if (available.length) return resolutions[available[available.length - 1]].usd;
  }
  const quality = pricing.quality;
  if (quality && typeof quality === 'object') {
    const tierConfig = quality[tier] || quality['1K'] || quality['2K'];
    if (tierConfig && typeof tierConfig === 'object') {
      for (const level of ['medium', 'low', 'high']) {
        if (typeof tierConfig[level]?.usd === 'number') return tierConfig[level].usd;
      }
    }
  }
  return null;
}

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
        aspect_ratio: {
          type: 'string',
          enum: ['16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3'],
          description: 'Relación de aspecto para imagen o video.',
        },
        resolution: {
          type: 'string',
          enum: ['480p', '720p', '1080p', '1K', '1.5K', '2K', '4K'],
          description: 'Resolución/tier para imagen (1K/2K/4K) o video (480p/720p/1080p).',
        },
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
        aspect_ratio: {
          type: 'string',
          enum: ['16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3'],
          description: 'Relación de aspecto para modelos que la soportan.',
        },
        resolution: { type: 'string', enum: ['1K', '1.5K', '2K', '4K'], description: 'Tier de resolución para modelos que lo soportan.' },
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
        download_url: {
          type: 'string',
          maxLength: 2000,
          description: 'URL interna pre-firmada del proveedor; la inyecta el worker, no el modelo.',
        },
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
      if (args[dim] !== undefined && (!Number.isInteger(args[dim]) || args[dim] < 256 || args[dim] > 4096)) {
        errors.push(`${dim} debe ser un entero entre 256 y 4096.`);
      }
    }
    if (args.resolution !== undefined && !['1K', '1.5K', '2K', '4K'].includes(args.resolution)) {
      errors.push('resolution de imagen debe ser 1K, 1.5K, 2K o 4K.');
    }
    if (args.aspect_ratio !== undefined && !['16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3'].includes(args.aspect_ratio)) {
      errors.push('aspect_ratio inválido.');
    }
  }
  if (args.media_type === 'video') {
    if (args.duration !== undefined && !['5s', '10s', '15s', '30s'].includes(args.duration)) {
      errors.push('duration debe ser 5s, 10s, 15s o 30s.');
    }
    if (args.aspect_ratio !== undefined && !['16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3'].includes(args.aspect_ratio)) {
      errors.push('aspect_ratio inválido.');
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
            ...(args.resolution ? { resolution: args.resolution } : {}),
            ...(args.aspect_ratio ? { aspect_ratio: args.aspect_ratio } : {}),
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
      if (!Number.isInteger(args[dim]) || args[dim] < 256 || args[dim] > 4096) {
        errors.push(`${dim} debe ser un entero entre 256 y 4096.`);
      }
    }
  }
  if (args.steps !== undefined && (!Number.isInteger(args.steps) || args.steps < 1 || args.steps > 50)) {
    errors.push('steps debe ser un entero entre 1 y 50.');
  }
  if (args.format !== undefined && !['webp', 'png', 'jpeg'].includes(args.format)) {
    errors.push('format debe ser webp, png o jpeg.');
  }
  if (args.aspect_ratio !== undefined && !['16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3'].includes(args.aspect_ratio)) {
    errors.push('aspect_ratio inválido.');
  }
  if (args.resolution !== undefined && !['1K', '1.5K', '2K', '4K'].includes(args.resolution)) {
    errors.push('resolution debe ser 1K, 1.5K, 2K o 4K.');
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
      ...(args.aspect_ratio ? { aspect_ratio: args.aspect_ratio } : {}),
      ...(args.resolution ? { resolution: args.resolution } : {}),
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

/** Respuesta con cuerpo binario (video/mp4) o JSON. */
async function callVeniceApiRaw(pathname, { method = 'GET', body } = {}) {
  const url = `${VENICE_BASE_URL}${pathname}`;
  const response = await fetch(url, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, video/mp4',
      ...(VENICE_API_KEY ? { Authorization: `Bearer ${VENICE_API_KEY}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('video/mp4')) {
    const buffer = Buffer.from(await response.arrayBuffer());
    return { status: response.status, ok: response.ok, contentType, buffer, data: null };
  }
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { rawText: text };
  }
  return { status: response.status, ok: response.ok, contentType, buffer: null, data };
}

async function downloadVideo(url) {
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetch(url, { redirect: 'follow' });
      if (!response.ok) {
        lastError = Object.assign(new Error(`Proveedor devolvió HTTP ${response.status}.`), {
          code: 'VIDEO_DOWNLOAD_HTTP',
        });
        continue;
      }
      const finalUrl = new URL(response.url);
      if (
        finalUrl.protocol !== 'https:' ||
        !(finalUrl.hostname === 'venice.ai' || finalUrl.hostname.endsWith('.venice.ai'))
      ) {
        throw Object.assign(new Error('La descarga redirigió fuera de Venice AI.'), {
          code: 'DOWNLOAD_URL_NOT_ALLOWED',
        });
      }
      const declared = Number(response.headers.get('content-length') || 0);
      if (Number.isFinite(declared) && declared > MAX_VIDEO_BYTES) {
        throw Object.assign(new Error(`El video excede el límite de ${MAX_VIDEO_BYTES} bytes.`), {
          code: 'VIDEO_TOO_LARGE',
          size_bytes: declared,
        });
      }
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.length > MAX_VIDEO_BYTES) {
        throw Object.assign(new Error(`El video excede el límite de ${MAX_VIDEO_BYTES} bytes.`), {
          code: 'VIDEO_TOO_LARGE',
          size_bytes: buffer.length,
        });
      }
      return buffer;
    } catch (error) {
      lastError = error;
      if (error && typeof error === 'object' && 'code' in error && error.code === 'VIDEO_TOO_LARGE') throw error;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  throw lastError ?? Object.assign(new Error('No se pudo descargar el video.'), { code: 'VIDEO_DOWNLOAD_FAILED' });
}

function videoArtifactResult(buffer, payload) {
  return {
    source: '[REAL]',
    endpoint: 'POST /api/v1/video/retrieve',
    status: 'completed',
    queue_id: payload.queue_id,
    bytes: buffer.length,
    artifact: {
      base64: buffer.toString('base64'),
      mimeType: 'video/mp4',
      name: `venice-video-${String(payload.queue_id).slice(0, 24)}.mp4`,
    },
  };
}

function failure(code, message, extra = {}) {
  return {
    source: '[REAL]',
    status: 'failed',
    error_code: code,
    message,
    ...extra,
  };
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
          estimated_cost: 0.01,
          cost_quote: costQuote(0.01, 'mock-image-quote'),
          note: 'Cotización simulada etiquetada (solo tests). En live se calcula desde model_spec.pricing.',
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
      const pricing = found.model_spec?.pricing ?? null;
      const amountUsd = imageAmountFromPricing(pricing, params);
      if (amountUsd === null) {
        return {
          source: '[REAL]',
          endpoint: 'GET /api/v1/models?type=image',
          status: 'quote_unavailable',
          media_type: 'image',
          model: found.id,
          pricing,
          note: 'El catálogo no expone un precio por imagen para este modelo/especificación.',
        };
      }
      return {
        source: '[REAL]',
        endpoint: 'GET /api/v1/models?type=image',
        status: 'quoted',
        media_type: 'image',
        model: found.id,
        requested_specs: {
          width: params.width,
          height: params.height,
          ...(params.resolution ? { resolution: params.resolution } : {}),
          ...(params.aspect_ratio ? { aspect_ratio: params.aspect_ratio } : {}),
        },
        pricing,
        estimated_cost: amountUsd,
        cost_quote: costQuote(amountUsd, `venice-image-${found.id}-${Date.now()}`),
        note: 'Tarifa oficial del catálogo antes de POST /api/v1/image/generate (0 créditos consumidos en esta consulta).',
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
        estimated_cost: 0.01,
        cost_quote: costQuote(0.01, 'mock-video-quote'),
        note: 'Cotización simulada etiquetada (solo tests). En live se consulta POST /api/v1/video/quote.',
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
    const amountUsd = Number(res.data?.quote);
    if (!Number.isFinite(amountUsd) || amountUsd < 0) {
      return {
        source: '[REAL]',
        endpoint: 'POST /api/v1/video/quote',
        status: 'quote_unavailable',
        media_type: 'video',
        request_echo: quoteBody,
        error: res.data,
        note: 'La respuesta de /video/quote no incluyó un monto USD utilizable.',
      };
    }
    return {
      source: '[REAL]',
      endpoint: 'POST /api/v1/video/quote',
      status: 'quoted',
      media_type: 'video',
      request_echo: quoteBody,
      quote: amountUsd,
      estimated_cost: amountUsd,
      cost_quote: costQuote(amountUsd, `venice-video-${params.model}-${Date.now()}`),
      note: 'Cotización oficial previa a la generación; no inicia renderizado ni descuenta saldo.',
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
        artifact: {
          base64:
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
          mimeType: 'image/png',
          name: 'venice-mock.png',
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
    const images = Array.isArray(res.data?.images) ? res.data.images : [];
    if (!images.length || typeof images[0] !== 'string') {
      return {
        source: '[REAL]',
        endpoint: 'POST /api/v1/image/generate',
        status: 'failed',
        http_status: res.status,
        error_code: 'IMAGE_EMPTY',
        error: res.data,
      };
    }
    const format = payload.format ?? 'webp';
    const mimeType = format === 'png' ? 'image/png' : format === 'jpeg' ? 'image/jpeg' : 'image/webp';
    const extension = format === 'jpeg' ? 'jpg' : format;
    return {
      source: '[REAL]',
      endpoint: 'POST /api/v1/image/generate',
      status: 'completed',
      http_status: res.status,
      id: res.data?.id ?? 'sync_response',
      images_count: images.length,
      ...(res.data?.content_policy_violation_count
        ? { content_policy_violation_count: res.data.content_policy_violation_count }
        : {}),
      artifact: {
        base64: images[0],
        mimeType,
        name: `venice-${res.data?.id ?? 'image'}.${extension}`,
      },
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
        artifact: {
          base64: Buffer.from('venice-mock-mp4-bytes').toString('base64'),
          mimeType: 'video/mp4',
          name: 'venice-mock.mp4',
        },
        note: 'Recuperación/estado simulado etiquetado (solo tests).',
      };
    }

    const res = await callVeniceApiRaw('/video/retrieve', { method: 'POST', body: payload });
    if (!res.ok) {
      return {
        source: '[REAL]',
        endpoint: 'POST /api/v1/video/retrieve',
        status: 'failed',
        http_status: res.status,
        error: res.data,
      };
    }
    if (String(res.contentType || '').includes('video/mp4')) {
      if (!res.buffer || res.buffer.length === 0) {
        return failure('VIDEO_EMPTY', 'El proveedor devolvió un video vacío.');
      }
      if (res.buffer.length > MAX_VIDEO_BYTES) {
        return failure('VIDEO_TOO_LARGE', `El video excede el límite de ${MAX_VIDEO_BYTES} bytes.`, {
          size_bytes: res.buffer.length,
        });
      }
      return videoArtifactResult(res.buffer, payload);
    }

    const data = res.data && typeof res.data === 'object' ? res.data : {};
    if (String(data.status || '').toUpperCase() === 'COMPLETED') {
      const candidate =
        (typeof rawArgs.download_url === 'string' && rawArgs.download_url) ||
        (typeof data.download_url === 'string' ? data.download_url : '');
      if (!candidate) {
        return failure('DOWNLOAD_URL_MISSING', 'El video está completo pero no hay forma de descargarlo.');
      }
      let url;
      try {
        url = new URL(candidate);
      } catch {
        return failure('DOWNLOAD_URL_INVALID', 'La URL de descarga del proveedor no es válida.');
      }
      if (url.protocol !== 'https:' || !(url.hostname === 'venice.ai' || url.hostname.endsWith('.venice.ai'))) {
        return failure('DOWNLOAD_URL_NOT_ALLOWED', 'La URL de descarga no pertenece a Venice AI.');
      }
      try {
        const video = await downloadVideo(url);
        return videoArtifactResult(video, payload);
      } catch (error) {
        return failure(
          error && typeof error === 'object' && 'code' in error ? String(error.code) : 'VIDEO_DOWNLOAD_FAILED',
          error instanceof Error ? error.message : String(error),
          error && typeof error === 'object' && 'size_bytes' in error ? { size_bytes: error.size_bytes } : {},
        );
      }
    }

    if (data.error) {
      return {
        source: '[REAL]',
        endpoint: 'POST /api/v1/video/retrieve',
        status: 'failed',
        queue_id: payload.queue_id,
        error: data.error,
        credits_refunded: data.credits_refunded === true,
      };
    }
    return {
      source: '[REAL]',
      endpoint: 'POST /api/v1/video/retrieve',
      status: 'processing',
      queue_id: payload.queue_id,
      provider_status: data.status ?? 'PROCESSING',
      ...(Number.isFinite(Number(data.execution_duration))
        ? { execution_duration_ms: Number(data.execution_duration) }
        : {}),
      note: 'El video sigue procesándose; vuelve a consultar con el mismo jobId. No se reencola ni se vuelve a cobrar.',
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