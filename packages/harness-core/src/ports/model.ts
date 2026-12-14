/**
 * ModelPort — inferencia intercambiable.
 *
 * El kernel no conoce proveedores: pide una respuesta y declara capacidades.
 * La matriz de capacidades se cachea por `provider + model + version`; nunca se
 * detecta con un probe por turno.
 */
import type { Pricing, UsageRow } from '../../../harness-contracts/src/index.ts';

export type ProviderCapabilities = {
  nativeTools: boolean;
  parallelTools: boolean;
  strictToolSchemas: boolean;
  jsonSchemaResponse: boolean;
  toolResultRole: 'tool' | 'user' | 'none';
  maxContextTokens: number;
  supportsStreaming: boolean;
  supportsPromptCache: boolean;
};

export type ModelMessage = {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  toolCallId?: string | null;
  /** Tool calls emitidas por el assistant; el adaptador las reenvía al proveedor. */
  toolCalls?: ModelToolCall[] | null;
};

export type ModelToolDefinition = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
};

export type ModelRequest = {
  provider: string;
  model: string;
  messages: ModelMessage[];
  tools?: ModelToolDefinition[];
  toolChoice?: 'auto' | 'none' | { name: string };
  parallelToolCalls?: boolean;
  maxOutputTokens?: number;
  temperature?: number;
};

export type ModelToolCall = { id: string; name: string; args: unknown };

export type ModelResponse = {
  text: string;
  toolCalls: ModelToolCall[];
  finishReason: 'stop' | 'tool_calls' | 'length' | 'error';
  usage: { promptTokens: number; completionTokens: number; cachedTokens?: number };
  /** Fila normalizada lista para el ledger; el adaptador la construye. */
  usageRow?: UsageRow | null;
  pricing?: Pricing | null;
};

export interface ModelPort {
  call(request: ModelRequest, signal: AbortSignal): Promise<ModelResponse>;
  capabilities(provider: string, model: string): ProviderCapabilities;
}
