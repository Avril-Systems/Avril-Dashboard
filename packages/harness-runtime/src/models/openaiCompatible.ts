/**
 * Adaptador de inferencia OpenAI-compatible (Venice, DeepSeek, NIM, OpenAI…).
 *
 * Sin red en pruebas: `fetchImpl` es inyectable. No contiene credenciales; se
 * pasan por opciones desde el host (env).
 */
import type { ModelPort, ModelRequest, ModelResponse, ProviderCapabilities } from '../../../harness-core/src/ports/index.ts';
import type { Pricing } from '../../../harness-contracts/src/index.ts';

export type OpenAICompatibleOptions = {
  baseUrl: string;
  apiKey: string;
  fetchImpl?: typeof fetch;
  maxContextTokens?: number;
  pricing?: Pricing;
  timeoutMs?: number;
};

function endpoint(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, '');
  return trimmed.endsWith('/chat/completions') ? trimmed : `${trimmed}/chat/completions`;
}

export function createOpenAICompatibleModel(options: OpenAICompatibleOptions): ModelPort {
  const fetchImpl = options.fetchImpl ?? fetch;
  return {
    async call(request: ModelRequest, signal: AbortSignal): Promise<ModelResponse> {
      const body = {
        model: request.model,
        messages: request.messages.map((message) => {
          if (message.role === 'tool') {
            return { role: 'tool', tool_call_id: message.toolCallId ?? '', content: message.content };
          }
          if (message.role === 'assistant' && message.toolCalls?.length) {
            return {
              role: 'assistant',
              content: message.content ?? '',
              tool_calls: message.toolCalls.map((call) => ({
                id: call.id,
                type: 'function',
                function: { name: call.name, arguments: JSON.stringify(call.args ?? {}) },
              })),
            };
          }
          return { role: message.role, content: message.content };
        }),
        ...(request.tools?.length
          ? {
              tools: request.tools.map((tool) => ({
                type: 'function',
                function: { name: tool.name, description: tool.description, parameters: tool.inputSchema },
              })),
              tool_choice: request.toolChoice ?? 'auto',
              parallel_tool_calls: request.parallelToolCalls ?? true,
            }
          : {}),
        ...(request.maxOutputTokens ? { max_tokens: request.maxOutputTokens } : {}),
        ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
      };

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 60_000);
      const onAbort = () => controller.abort();
      signal.addEventListener('abort', onAbort, { once: true });
      let payload: any;
      try {
        const response = await fetchImpl(endpoint(options.baseUrl), {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${options.apiKey}`,
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error(`inference HTTP ${response.status}`);
        }
        payload = await response.json();
      } finally {
        clearTimeout(timeout);
        signal.removeEventListener('abort', onAbort);
      }

      const message = payload?.choices?.[0]?.message ?? {};
      const toolCalls = Array.isArray(message.tool_calls)
        ? message.tool_calls.map((call: any, index: number) => ({
            id: call.id ?? `call_${index}`,
            name: call.function?.name,
            args: (() => {
              try {
                return JSON.parse(call.function?.arguments ?? '{}');
              } catch {
                return { __raw: call.function?.arguments };
              }
            })(),
          }))
        : [];
      const usage = payload?.usage ?? {};
      return {
        text: typeof message.content === 'string' ? message.content : '',
        toolCalls,
        finishReason: toolCalls.length > 0 ? 'tool_calls' : 'stop',
        usage: {
          promptTokens: Number(usage.prompt_tokens ?? 0),
          completionTokens: Number(usage.completion_tokens ?? 0),
          cachedTokens: Number(usage.prompt_tokens_details?.cached_tokens ?? 0),
        },
        pricing: options.pricing ?? null,
      };
    },
    capabilities(): ProviderCapabilities {
      return {
        nativeTools: true,
        parallelTools: true,
        strictToolSchemas: false,
        jsonSchemaResponse: false,
        toolResultRole: 'tool',
        maxContextTokens: options.maxContextTokens ?? 128_000,
        supportsStreaming: false,
        supportsPromptCache: true,
      };
    },
  };
}
