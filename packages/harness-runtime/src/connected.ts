/**
 * Cliente del kernel conectado al Dashboard: envía el turno al puente HTTP y
 * consume los eventos SSE del kernel. No duplica store, tools ni memoria; solo
 * transporta y entrega los eventos al renderizador del CLI.
 */
export type ConnectedTurnRequest = {
  apiUrl: string;
  token: string;
  wallet: string;
  organizationId: string;
  sessionId: string;
  agentKey?: string;
  message: string;
  tools?: string[];
  stream?: boolean;
};

export type ConnectedTurnOutcome =
  | {
      ok: true;
      turnId: string;
      agentKey?: string;
      result: {
        turnId: string;
        text: string;
        stopReason: string;
        steps: number;
        inputTokens: number;
        outputTokens: number;
        costUsd: number;
      };
      events: unknown[];
    }
  | { ok: false; code: string; status: number; error: string; missing?: string[] };

export class ConnectedRequestError extends Error {
  status: number;
  code: string;
  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = 'ConnectedRequestError';
    this.status = status;
    this.code = code;
  }
}

function endpoint(apiUrl: string): string {
  return `${apiUrl.replace(/\/+$/, '')}/api/harness/turn`;
}

async function readError(response: Response): Promise<ConnectedRequestError> {
  let code = 'CONNECTED_TURN_FAILED';
  let message = `Dashboard respondió ${response.status}`;
  try {
    const body = (await response.json()) as { error?: string; message?: string };
    if (body.error) code = body.error;
    if (body.message) message = body.message;
  } catch {
    // cuerpo no JSON
  }
  return new ConnectedRequestError(message, response.status, code);
}

export async function runConnectedTurn(
  input: ConnectedTurnRequest,
  options: { onEvent?: (event: unknown) => void; signal?: AbortSignal } = {},
): Promise<ConnectedTurnOutcome> {
  const response = await fetch(endpoint(input.apiUrl), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-dashboard-token': input.token,
      accept: input.stream === false ? 'application/json' : 'text/event-stream',
    },
    body: JSON.stringify({
      message: input.message,
      sessionId: input.sessionId,
      agentKey: input.agentKey,
      organizationId: input.organizationId,
      wallet: input.wallet,
      tools: input.tools,
      stream: input.stream !== false,
    }),
    signal: options.signal,
  });
  if (!response.ok) throw await readError(response);

  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('text/event-stream')) {
    const data = (await response.json()) as {
      turnId?: string;
      agentKey?: string;
      events?: unknown[];
      result?: ConnectedTurnOutcome extends { ok: true; result: infer R } ? R : never;
      error?: string;
      message?: string;
    };
    if (data.error) {
      throw new ConnectedRequestError(data.message ?? data.error, response.status, data.error);
    }
    for (const event of data.events ?? []) options.onEvent?.(event);
    return {
      ok: true,
      turnId: data.turnId ?? '',
      agentKey: data.agentKey,
      result: data.result as any,
      events: data.events ?? [],
    };
  }

  if (!response.body) throw new ConnectedRequestError('El Dashboard no devolvió stream.', 502, 'NO_STREAM');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let outcome: ConnectedTurnOutcome | null = null;
  const handleChunk = (chunk: string) => {
    for (const line of chunk.split('\n')) {
      if (!line.startsWith('data:')) continue;
      const raw = line.slice(5).trim();
      if (!raw) continue;
      let parsed: any;
      try {
        parsed = JSON.parse(raw);
      } catch {
        continue;
      }
      if (parsed?.type === 'outcome') {
        outcome = parsed.outcome as ConnectedTurnOutcome;
      } else {
        options.onEvent?.(parsed);
      }
    }
  };
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let separator = buffer.indexOf('\n\n');
    while (separator >= 0) {
      handleChunk(buffer.slice(0, separator));
      buffer = buffer.slice(separator + 2);
      separator = buffer.indexOf('\n\n');
    }
  }
  if (buffer.trim()) handleChunk(buffer);
  if (!outcome) throw new ConnectedRequestError('El stream no incluyó el resultado del turno.', 502, 'NO_OUTCOME');
  return outcome;
}
