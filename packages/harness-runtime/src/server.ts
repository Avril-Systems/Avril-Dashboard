/**
 * API HTTP mínima (/v1) sobre el kernel — P5 slice.
 *
 *   POST /v1/turns            → 202 { turnId }
 *   GET  /v1/turns/:id        → estado y resultado
 *   GET  /v1/turns/:id/events → text/event-stream
 *   POST /v1/turns/:id/cancel
 *   GET  /v1/capabilities
 *   GET  /health
 *
 * Sin dependencias de Next. Guarda los eventos en memoria para SSE; la
 * persistencia durable es del store.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { runTurn, type TurnCommand, type TurnResult } from './kernel.ts';
import { confirmProposal } from './approvals.ts';
import type { AuditPort, ModelPort, ProvenancePort, StorePort, TelemetryPort, ToolPort } from '../../harness-core/src/ports/index.ts';

export type HarnessServerDeps = {
  store: StorePort;
  model: ModelPort;
  tools: ToolPort;
  audit?: AuditPort;
  provenance?: ProvenancePort;
  telemetry?: TelemetryPort;
  token?: string | null;
  maxBodyBytes?: number;
};

type LiveTurn = {
  status: 'running' | 'completed' | 'failed';
  result?: TurnResult;
  events: unknown[];
  listeners: Set<(event: unknown) => void>;
  controller: AbortController;
};

function readBody(request: IncomingMessage, limit: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = '';
    request.on('data', (chunk) => {
      body += chunk;
      if (body.length > limit) {
        reject(new Error('payload_too_large'));
        request.destroy();
      }
    });
    request.on('end', () => resolve(body));
    request.on('error', reject);
  });
}

export const OPENAPI_SPEC = {
  openapi: '3.1.0',
  info: { title: 'Avril Harness API', version: '1.0.0' },
  paths: {
    '/health': { get: { summary: 'Liveness' } },
    '/v1/capabilities': { get: { summary: 'Capacidades del runtime' } },
    '/v1/turns': {
      post: {
        summary: 'Crea un turno asíncrono',
        requestBody: { required: true },
        responses: { '202': { description: 'turnId' } },
      },
    },
    '/v1/turns/{id}': { get: { summary: 'Estado y resultado del turno' } },
    '/v1/turns/{id}/events': { get: { summary: 'SSE de eventos' } },
    '/v1/turns/{id}/cancel': { post: { summary: 'Cancela el turno' } },
    '/v1/proposals/{id}/decide': { post: { summary: 'Confirma una propuesta' } },
  },
} as const;

function sendJson(response: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  response.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) });
  response.end(body);
}

export function createHarnessServer(deps: HarnessServerDeps): Server {
  const turns = new Map<string, LiveTurn>();
  const maxBody = deps.maxBodyBytes ?? 128 * 1024;

  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? '/', 'http://localhost');
      if (request.method === 'GET' && url.pathname === '/health') {
        sendJson(response, 200, { ok: true });
        return;
      }
      if (request.method === 'GET' && url.pathname === '/openapi.json') {
        sendJson(response, 200, OPENAPI_SPEC);
        return;
      }
      if (deps.token) {
        const header = request.headers.authorization ?? '';
        if (header !== `Bearer ${deps.token}`) {
          sendJson(response, 401, { error: 'unauthorized' });
          return;
        }
      }
      if (request.method === 'GET' && url.pathname === '/v1/capabilities') {
        sendJson(response, 200, { harness: 'avril-harness', contracts: '1.0.0', modalities: ['api'], sse: true });
        return;
      }
      const proposalMatch = url.pathname.match(/^\/v1\/proposals\/([^/]+)\/decide$/);
      if (request.method === 'POST' && proposalMatch) {
        const body = JSON.parse((await readBody(request, maxBody)) || '{}');
        if (body.approve !== true) {
          sendJson(response, 400, { error: 'cancel_not_supported' });
          return;
        }
        const result = await confirmProposal({
          proposalId: decodeURIComponent(proposalMatch[1]),
          scope: {
            organizationId: body.org ?? 'local',
            sessionId: body.session ?? 'default',
            agentKey: body.agent ?? 'assistant',
          },
          actor: { id: body.actor ?? 'api:operator', kind: 'human', role: 'operator' },
          deps: { store: deps.store, tools: deps.tools },
        });
        sendJson(response, result.ok ? 200 : 409, result);
        return;
      }
      if (request.method === 'POST' && url.pathname === '/v1/turns') {
        const body = JSON.parse((await readBody(request, maxBody)) || '{}');
        if (!body.message || typeof body.message !== 'string') {
          sendJson(response, 400, { error: 'message_required' });
          return;
        }
        const turnId = body.turnId ?? `turn_${randomUUID()}`;
        const live: LiveTurn = { status: 'running', events: [], listeners: new Set(), controller: new AbortController() };
        turns.set(turnId, live);
        const command: TurnCommand = {
          turnId,
          scope: {
            organizationId: body.org ?? 'local',
            sessionId: body.session ?? 'default',
            agentKey: body.agent ?? 'assistant',
          },
          actor: { id: body.actor ?? 'api:local', kind: 'service' },
          agentKey: body.agent ?? 'assistant',
          input: { kind: 'message', text: body.message },
          budget: { turnInputBudgetTokens: Number(body.budgetTokens ?? 48_000) },
          idempotencyKey: body.idempotencyKey ?? turnId,
          mode: body.mode === 'conversation' ? 'conversation' : 'operation',
          model: { provider: body.provider ?? 'configured', model: body.model ?? 'configured' },
          tools: Array.isArray(body.tools) ? body.tools : [],
          signal: live.controller.signal,
        };
        void (async () => {
          try {
            for await (const event of runTurn(command, deps)) {
              live.events.push(event);
              for (const listener of live.listeners) listener(event);
              if (event.type === 'turn.completed') {
                live.result = event.result;
                live.status = 'completed';
              }
              if (event.type === 'turn.failed') live.status = 'failed';
            }
          } catch {
            live.status = 'failed';
          }
        })();
        sendJson(response, 202, { turnId });
        return;
      }
      const turnMatch = url.pathname.match(/^\/v1\/turns\/([^/]+)(\/events|\/cancel)?$/);
      if (turnMatch) {
        const turnId = decodeURIComponent(turnMatch[1]);
        const action = turnMatch[2];
        const live = turns.get(turnId);
        if (!live) {
          sendJson(response, 404, { error: 'turn_not_found' });
          return;
        }
        if (request.method === 'GET' && action === '/events') {
          response.writeHead(200, {
            'content-type': 'text/event-stream',
            'cache-control': 'no-cache',
            connection: 'keep-alive',
          });
          for (const event of live.events) response.write(`data: ${JSON.stringify(event)}\n\n`);
          if (live.status !== 'running') {
            response.end();
            return;
          }
          const listener = (event: unknown) => {
            response.write(`data: ${JSON.stringify(event)}\n\n`);
            if ((event as { type?: string }).type === 'turn.completed' || (event as { type?: string }).type === 'turn.failed') {
              response.end();
            }
          };
          live.listeners.add(listener);
          request.on('close', () => live.listeners.delete(listener));
          return;
        }
        if (request.method === 'POST' && action === '/cancel') {
          live.controller.abort();
          sendJson(response, 200, { cancelled: true });
          return;
        }
        if (request.method === 'GET') {
          sendJson(response, 200, { turnId, status: live.status, result: live.result ?? null });
          return;
        }
      }
      sendJson(response, 404, { error: 'not_found' });
    } catch (error) {
      sendJson(response, 500, { error: error instanceof Error ? error.message : 'internal_error' });
    }
  });
  return server;
}
