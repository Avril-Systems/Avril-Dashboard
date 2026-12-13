/**
 * Manifiesto de registro de Venice para el sistema genérico de Extensions.
 * No contiene credenciales: solo capacidades, permisos, costos y esquemas.
 */

export const VENICE_EXTENSION = {
  key: 'venice',
  name: 'Venice AI (imagen y video)',
  type: 'mcp',
  transport: 'stdio',
  stdioServerId: 'venice-mcp',
  authMode: 'api_key',
  authProvider: 'venice',
  config: {
    maxDailyUsd: 5,
    artifactRetentionDays: 7,
  },
  tools: [
    {
      name: 'venice_list_models',
      permission: 'read',
      requiresHumanApproval: false,
      requiresCredential: false,
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: { type: { type: 'string', enum: ['all', 'image', 'video', 'text'] } },
      },
    },
    {
      name: 'venice_estimate_cost',
      permission: 'read',
      requiresHumanApproval: false,
      requiresCredential: false,
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['media_type', 'model'],
        properties: {
          media_type: { type: 'string', enum: ['image', 'video'] },
          model: { type: 'string' },
          prompt: { type: 'string' },
          width: { type: 'integer' },
          height: { type: 'integer' },
          duration: { type: 'string' },
          aspect_ratio: { type: 'string' },
          resolution: { type: 'string' },
          audio: { type: 'boolean' },
        },
      },
    },
    {
      name: 'venice_generate_image',
      permission: 'write',
      requiresHumanApproval: true,
      cost: 'metered',
      quoteToolId: 'venice_estimate_cost',
      quoteArgKeys: ['model', 'width', 'height', 'resolution', 'aspect_ratio'],
      quoteArgs: { media_type: 'image' },
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['prompt', 'model'],
        properties: {
          prompt: { type: 'string' },
          model: { type: 'string' },
          width: { type: 'integer' },
          height: { type: 'integer' },
          steps: { type: 'integer' },
          safe_mode: { type: 'boolean' },
          format: { type: 'string', enum: ['webp', 'png', 'jpeg'] },
          aspect_ratio: { type: 'string' },
          resolution: { type: 'string' },
        },
      },
    },
    {
      name: 'venice_queue_video',
      permission: 'write',
      requiresHumanApproval: true,
      cost: 'metered',
      quoteToolId: 'venice_estimate_cost',
      quoteArgKeys: ['model', 'duration', 'resolution', 'aspect_ratio', 'audio'],
      quoteArgs: { media_type: 'video' },
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['prompt', 'model'],
        properties: {
          prompt: { type: 'string' },
          model: { type: 'string' },
          duration: { type: 'string' },
          aspect_ratio: { type: 'string' },
          resolution: { type: 'string' },
          negative_prompt: { type: 'string' },
        },
      },
    },
    {
      name: 'venice_retrieve_video',
      permission: 'read',
      requiresHumanApproval: false,
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['jobId'],
        properties: {
          jobId: { type: 'string', description: 'jobId devuelto por venice_queue_video.' },
        },
      },
    },
  ],
};
