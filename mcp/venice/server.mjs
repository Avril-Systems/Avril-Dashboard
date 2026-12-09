import readline from 'node:readline';

const VENICE_BASE_URL = (process.env.VENICE_API_BASE_URL || 'https://api.venice.ai/api/v1').replace(/\/+$/, '');
const VENICE_API_KEY = process.env.VENICE_API_KEY || '';
const MODE = (process.env.VENICE_MCP_MODE || '').toLowerCase(); // 'mock' | 'live' | ''

const TOOLS = [
  {
    name: 'venice_list_models',
    description:
      'Consulta los modelos reales disponibles en la API de Venice AI (GET /api/v1/models), opcionalmente filtrados por tipo (image, text, etc.).',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        type: {
          type: 'string',
          enum: ['all', 'image', 'text'],
          description: 'Filtro opcional de tipo de modelo (default: all).',
        },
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
        model: { type: 'string', minLength: 1, maxLength: 120, description: 'ID de modelo verificado en /api/v1/models.' },
        width: { type: 'integer', minimum: 256, maximum: 2048, description: 'Ancho en px (default: 1024).' },
        height: { type: 'integer', minimum: 256, maximum: 2048, description: 'Alto en px (default: 1024).' },
        steps: { type: 'integer', minimum: 1, maximum: 50, description: 'Pasos de inferencia opcionales.' },
        safe_mode: { type: 'boolean', description: 'Filtro de seguridad (default: true).' },
        format: { type: 'string', enum: ['webp', 'png', 'jpeg'], description: 'Formato de salida (default: webp).' },
      },
    },
  },
  {
    name: 'venice_generate_video',
    description:
      'Valida el schema de solicitud de video y verifica disponibilidad real en la API de Venice AI sin inventar endpoints ni modelos.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['prompt', 'model'],
      properties: {
        prompt: { type: 'string', minLength: 3, maxLength: 1500, description: 'Descripción de la escena de video.' },
        model: { type: 'string', minLength: 1, maxLength: 120, description: 'ID de modelo de video verificado en la API.' },
        duration_seconds: { type: 'integer', minimum: 1, maximum: 30, description: 'Duración solicitada en segundos.' },
        job_id: { type: 'string', minLength: 1, maxLength: 120, description: 'ID de trabajo opcional para consultar estado.' },
      },
    },
  },
  {
    name: 'venice_get_status',
    description:
      'Consulta o normaliza el estado de un trabajo/resultado (completed, queued, failed, unsupported_or_unverified_in_api) según la respuesta de la API o mock.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['job_id'],
      properties: {
        job_id: { type: 'string', minLength: 1, maxLength: 120, description: 'Identificador de generación o ejecución.' },
        capability: { type: 'string', enum: ['image', 'video'], description: 'Capacidad asociada (default: image).' },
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
    errors.push('model es obligatorio y debe coincidir con un ID verificado en la API.');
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

function validateVideoArgs(args) {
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
  if (args.duration_seconds !== undefined) {
    if (!Number.isInteger(args.duration_seconds) || args.duration_seconds < 1 || args.duration_seconds > 30) {
      errors.push('duration_seconds debe ser un entero entre 1 y 30.');
    }
  }
  if (errors.length) {
    return validationError('Error de validación en venice_generate_video.', errors);
  }
  return {
    ok: true,
    normalized: {
      prompt: args.prompt.trim(),
      model: args.model.trim(),
      ...(args.duration_seconds !== undefined ? { duration_seconds: args.duration_seconds } : {}),
      ...(typeof args.job_id === 'string' && args.job_id.trim() ? { job_id: args.job_id.trim() } : {}),
    },
  };
}

function shouldUseMock() {
  if (MODE === 'mock') return true;
  if (MODE === 'live') return false;
  return !VENICE_API_KEY;
}

async function callVeniceApi(pathname, { method = 'GET', body } = {}) {
  const url = `${VENICE_BASE_URL}${pathname}`;
  const response = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${VENICE_API_KEY}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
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
    if (!['all', 'image', 'text'].includes(typeFilter)) {
      return validationError('type debe ser all, image o text.');
    }
    if (shouldUseMock()) {
      return {
        source: '[MOCK]',
        endpoint: 'GET /api/v1/models',
        note: 'Prueba simulada etiquetada: configure VENICE_API_KEY y VENICE_MCP_MODE=live para consultar la API real.',
        filter: typeFilter,
        status: 'mock_ready',
        models: [],
      };
    }
    const res = await callVeniceApi(typeFilter === 'all' ? '/models' : `/models?type=${encodeURIComponent(typeFilter)}`);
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
        type: m.type ?? m.model_spec?.capabilities ?? 'unknown',
      })),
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
        note: 'Prueba simulada etiquetada: sin consumo de cuota real. Requiere VENICE_API_KEY y modelo verificado en GET /api/v1/models.',
        status: 'mock_completed',
        job_id: 'mock_img_001',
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
      job_id: res.data?.id ?? 'venice_sync_image',
      result_keys: res.data && typeof res.data === 'object' ? Object.keys(res.data) : [],
      has_images_array: Array.isArray(res.data?.images),
    };
  }

  if (name === 'venice_generate_video') {
    const check = validateVideoArgs(rawArgs);
    if (!check.ok) return check;
    const payload = check.normalized;

    if (shouldUseMock()) {
      return {
        source: '[MOCK]',
        endpoint_verification: 'unverified_public_rest_video_endpoint',
        note:
          'Prueba simulada etiquetada: no se inventa endpoint ni modelo de video. Verifique en docs.venice.ai y GET /api/v1/models si la API pública expone generación de video para su cuenta.',
        status: 'mock_unverified_capability',
        job_id: payload.job_id || 'mock_vid_001',
        request_echo: payload,
      };
    }

    const modelsRes = await callVeniceApi('/models');
    if (!modelsRes.ok) {
      return {
        source: '[REAL]',
        status: 'error',
        http_status: modelsRes.status,
        error: modelsRes.data,
      };
    }
    const rawModels = Array.isArray(modelsRes.data?.data) ? modelsRes.data.data : [];
    const videoModels = rawModels.filter((m) => String(m?.id || '').toLowerCase().includes('video') || m?.type === 'video');
    return {
      source: '[REAL]',
      status: videoModels.length ? 'models_found_check_docs' : 'unsupported_or_unverified_in_api',
      requested_model: payload.model,
      video_models_in_api: videoModels.map((m) => m.id),
      message:
        'Se consultó /api/v1/models en vivo sin inventar rutas de video; valide el endpoint exacto en la documentación oficial de Venice AI antes de invocar generación.',
    };
  }

  if (name === 'venice_get_status') {
    if (!rawArgs || typeof rawArgs.job_id !== 'string' || !rawArgs.job_id.trim()) {
      return validationError('job_id es obligatorio.');
    }
    const jobId = rawArgs.job_id.trim();
    const capability = rawArgs.capability || 'image';
    if (!['image', 'video'].includes(capability)) {
      return validationError('capability debe ser image o video.');
    }

    if (shouldUseMock()) {
      return {
        source: '[MOCK]',
        capability,
        job_id: jobId,
        status: capability === 'image' ? 'mock_completed' : 'mock_unverified_capability',
        note: 'Estado simulado etiquetado para pruebas sin gasto de API.',
      };
    }

    return {
      source: '[REAL]',
      capability,
      job_id: jobId,
      status: 'requires_api_job_or_sync_response',
      note: 'La generación síncrona de imagen devuelve el resultado en la respuesta de POST /api/v1/image/generate; si existe job_id asíncrono, verifique la ruta en docs.venice.ai.',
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
          serverInfo: { name: 'venice-ai-mcp', version: '0.1.0' },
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