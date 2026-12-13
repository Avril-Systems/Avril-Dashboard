import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { registerHooks } from 'node:module';

// Test-only module resolution for the real server-only executor. This leaves the
// production marker intact and maps it to Next's server entry during Node tests.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'server-only') {
      return nextResolve(
        new URL('../node_modules/next/dist/compiled/server-only/empty.js', import.meta.url).href,
        context,
      );
    }
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      !/\.[a-z]+$/i.test(specifier) &&
      context.parentURL
    ) {
      const candidate = new URL(`${specifier}.ts`, context.parentURL);
      if (fs.existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
    }
    return nextResolve(specifier, context);
  },
});

const { executeMcpTool, McpToolExecutorError } = await import('../src/lib/sharedMcpToolExecutor.ts');
const { YOU_MCP_FREE_ENDPOINT } = await import('../src/lib/mcpClient.ts');
const { groupRuns } = await import('../src/lib/swarmyRuns.ts');

// Network tripwire: tests must opt into their local fetch mock explicitly.
globalThis.fetch = async () => {
  throw new Error('Unexpected network request in the You.com cycle test harness.');
};

const RUN_ID = 'run_s01_youcom_mock';
const REQUEST_ID = 'req_s01_youcom_mock';
const EXTENSION_ID = 'ext-valeria-youcom';
const LOCAL_TOOL = 'you_search';
const REMOTE_TOOL = 'you-search';
const MCP_SCHEMA = fs.readFileSync(new URL('../convex/serverOrchestration.ts', import.meta.url), 'utf8');

function getExistingRunEventContract() {
  const ingestIndex = MCP_SCHEMA.indexOf('export const ingestEvent');
  assert.notEqual(ingestIndex, -1, 'Convex ingestEvent mutation must exist');
  const ingestSource = MCP_SCHEMA.slice(ingestIndex);
  const args = ingestSource.match(/args:\s*\{([\s\S]*?)\n\s*\},\s*\n\s*handler:/);
  assert.ok(args, 'ingestEvent argument schema must exist');
  const requiredArgs = [...args[1].matchAll(/^\s{4}([A-Za-z]\w*):\s*v\.(?:string|boolean|any|union)\(/gm)]
    .map((match) => match[1]);
  const union = ingestSource.match(/eventType:\s*v\.union\(([\s\S]*?)\),\s*payload:/);
  assert.ok(union, 'ingestEvent must declare an eventType union before payload');
  const eventTypes = [...union[1].matchAll(/v\.literal\(["']([^"']+)["']\)/g)].map((match) => match[1]);
  assert.match(ingestSource, /payload:\s*v\.any\(\)/, 'error payload is intentionally untyped in the current contract');
  const required = ingestSource.match(/if \(args\.eventType === ["']tool\.call\.completed["']\)\s*\{\s*const requiredFields = \[([\s\S]*?)\];/);
  assert.ok(required, 'tool.call.completed required fields must be discoverable in the real mutation');
  const requiredFields = [...required[1].matchAll(/["']([^"']+)["']/g)].map((match) => match[1]);
  return { requiredArgs, eventTypes, requiredFields };
}

const RUN_CONTRACT = getExistingRunEventContract();

function validateRunEvent(event) {
  assert.ok(RUN_CONTRACT.eventTypes.includes(event.eventType), `${event.eventType} is not accepted by ingestEvent`);
  assert.equal(typeof event.runId, 'string');
  assert.ok(event.runId.length > 0);
  assert.ok(event.payload && typeof event.payload === 'object' && !Array.isArray(event.payload));
  if (event.eventType === 'tool.call.completed') {
    for (const field of RUN_CONTRACT.requiredFields) {
      assert.notEqual(event.payload[field], undefined, `completed payload lacks ${field}`);
      assert.notEqual(event.payload[field], null, `completed payload has null ${field}`);
    }
  }
  return event;
}

// Deliberately test-only. Production parseToolCall validates AgentToolName and
// cannot parse you_search until Alejandro's Extensions dispatcher is integrated.
function parseExtensionToolRequest(block) {
  const match = /^```tool\s*\r?\n([\s\S]*?)\r?\n```$/.exec(String(block ?? '').trim());
  if (!match) throw new Error('Invalid tool request.');
  let request;
  try {
    request = JSON.parse(match[1]);
  } catch {
    throw new Error('Invalid tool request.');
  }
  if (!request || typeof request !== 'object' || Array.isArray(request) || request.tool !== LOCAL_TOOL) {
    throw new Error('Tool is not authorized.');
  }
  const args = request.arguments;
  if (
    !args || typeof args !== 'object' || Array.isArray(args) ||
    Object.keys(args).some((key) => key !== 'query') ||
    typeof args.query !== 'string' || !args.query.trim()
  ) {
    throw new Error('Tool arguments are invalid.');
  }
  return { tool: LOCAL_TOOL, arguments: { query: args.query.trim() } };
}

function safeExecutionError(error) {
  if (error instanceof McpToolExecutorError) {
    return {
      kind: error.kind,
      httpStatus: error.httpStatus,
      errorSource: error.errorSource,
      rpcCode: error.rpcCode,
      message: error.message,
    };
  }
  return { kind: 'protocol', message: 'MCP tool execution failed.' };
}

/**
 * Explicit test harness, not Swarmy's production runtime. Its seams represent
 * the future authorization, executor-registration, model, and Runs dependencies.
 * recordRunEvent receives the persisted event projection in memory; it does not
 * call ingestEvent or emulate its serverSecret/envelope handling.
 */
async function runSimulatedExtensionCycle({
  userMessage,
  runId,
  requestId,
  agent,
  authorizeExtension,
  executor,
  recordRunEvent,
}) {
  const requestBlock = await agent.proposeTool({ userMessage });
  const request = parseExtensionToolRequest(requestBlock);
  const authorization = await authorizeExtension({
    extensionId: EXTENSION_ID,
    toolId: request.tool,
    agentKey: 'orchestrator',
  });

  if (!authorization?.enabled || !authorization?.allowedTools?.includes(request.tool)) {
    const event = validateRunEvent({
      eventType: 'error.reported',
      runId,
      payload: { status: 'BLOCKED', message: 'Extension is not available to this agent.' },
    });
    await recordRunEvent(event);
    const outcome = { ok: false, error: { kind: 'auth', message: event.payload.message } };
    return { ok: false, outcome, answer: await agent.respondToToolOutcome({ userMessage, outcome }) };
  }

  // Fail closed: this harness has no direct HTTP/JSON-RPC fallback transport.
  if (typeof executor !== 'function') {
    const event = validateRunEvent({
      eventType: 'error.reported',
      runId,
      payload: { status: 'BLOCKED', message: 'Shared MCP executor is not registered.' },
    });
    await recordRunEvent(event);
    const outcome = { ok: false, error: { kind: 'protocol', message: event.payload.message } };
    return { ok: false, outcome, answer: await agent.respondToToolOutcome({ userMessage, outcome }) };
  }

  let outcome;
  try {
    // Explicitly exercise the real shared executor contract and its You allowlist.
    const execution = await executor({
      endpointUrl: YOU_MCP_FREE_ENDPOINT,
      toolName: REMOTE_TOOL,
      arguments: request.arguments,
    });
    outcome = { ok: true, result: execution.result, httpStatus: execution.httpStatus };
    const event = validateRunEvent({
      eventType: 'tool.call.completed',
      runId,
      payload: {
        extension: EXTENSION_ID,
        harnessType: 'orchestrator',
        tool: request.tool,
        requestId,
        httpStatus: execution.httpStatus,
        responseHash: createHash('sha256').update(JSON.stringify(execution.result)).digest('hex'),
        credentialRef: 'NONE',
        isMock: true,
        sandbox: true,
      },
    });
    await recordRunEvent(event);
  } catch (error) {
    const safeError = safeExecutionError(error);
    outcome = { ok: false, error: safeError };
    // error.reported has a real eventType in Convex; its payload is v.any today.
    // Store only the executor's already-sanitized public message in this fixture.
    const event = validateRunEvent({
      eventType: 'error.reported',
      runId,
      payload: { message: safeError.message },
    });
    await recordRunEvent(event);
  }

  const answer = await agent.respondToToolOutcome({ userMessage, outcome });
  return { ok: outcome.ok, outcome, answer };
}

// Deterministic model double: it records the prompt and returns a fixture tool block.
function createFakeAgent({ query = 'What is the MCP specification?', seen = {} } = {}) {
  return {
    seen,
    async proposeTool({ userMessage }) {
      seen.userMessage = userMessage;
      return `\`\`\`tool\n${JSON.stringify({ tool: LOCAL_TOOL, arguments: { query } })}\n\`\`\``;
    },
    async respondToToolOutcome({ userMessage, outcome }) {
      seen.toolOutcome = outcome;
      if (!outcome.ok) return `I could not complete the search: ${outcome.error.message}`;
      const first = outcome.result?.results?.[0];
      return first
        ? `For “${userMessage}”, I found ${first.title}: ${first.description}`
        : 'The search returned no results.';
    },
  };
}

function createMcpFetch({ callFailure, throwAt } = {}) {
  const requests = [];
  const fetchMock = async (url, init) => {
    const rpc = JSON.parse(init.body);
    requests.push({ url: String(url), method: rpc.method, rpc, redirect: init.redirect, headers: new Headers(init.headers) });
    if (rpc.method === throwAt) throw new TypeError('https://internal.invalid Authorization: Bearer TRANSPORT_CANARY');
    if (rpc.method === 'notifications/initialized') return new Response(null, { status: 202 });
    if (rpc.method === 'initialize') {
      return new Response(`event: message\ndata: ${JSON.stringify({
        jsonrpc: '2.0', id: rpc.id,
        result: { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'fake-you', version: '1' } },
      })}\n\n`, { status: 200, headers: { 'content-type': 'text/event-stream', 'mcp-session-id': 'mock-you-session' } });
    }
    if (rpc.method === 'tools/list') {
      return new Response(`event: message\ndata: ${JSON.stringify({
        jsonrpc: '2.0', id: rpc.id,
        result: { tools: [{
          name: REMOTE_TOOL,
          inputSchema: {
            type: 'object',
            required: ['query'],
            properties: {
              query: { type: 'string', minLength: 1 },
              count: { type: 'integer', minimum: 1, maximum: 100 },
              extraction: { type: 'string', enum: ['none', 'highlights', 'full_page'] },
            },
          },
        }] },
      })}\n\n`, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    }
    if (rpc.method === 'tools/call') {
      if (callFailure === 'jsonrpc-rate-limit') {
        return new Response(`event: message\ndata: ${JSON.stringify({
          jsonrpc: '2.0', id: rpc.id,
          error: { code: -32029, message: 'Rate limit reached; apiKey=RPC_CANARY' },
        })}\n\n`, { status: 200, headers: { 'content-type': 'text/event-stream' } });
      }
      if (callFailure === 'tool-is-error') {
        return new Response(`event: message\ndata: ${JSON.stringify({
          jsonrpc: '2.0', id: rpc.id,
          result: { isError: true, content: [{ type: 'text', text: 'Rate limit; access_token=TOOL_CANARY' }] },
        })}\n\n`, { status: 200, headers: { 'content-type': 'text/event-stream' } });
      }
      return new Response(`event: message\ndata: ${JSON.stringify({
        jsonrpc: '2.0', id: rpc.id,
        result: {
          structuredContent: {
            metadata: { search_uuid: 'mock-search-id' },
            results: { web: [{
              title: 'MCP overview',
              url: 'https://example.test/mcp',
              description: 'The Model Context Protocol standardizes tool access. apiKey=RESULT_CANARY',
              access_token: 'STRUCTURED_CANARY',
              fullPage: 'RAW_BODY_CANARY',
            }] },
          },
          content: [{ type: 'text', text: 'Full raw MCP response RAW_RESPONSE_CANARY' }],
        },
      })}\n\n`, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    }
    throw new Error(`Unexpected MCP method: ${rpc.method}`);
  };
  return { fetchMock, requests };
}

async function withFetch(fetchMock, run) {
  const original = globalThis.fetch;
  globalThis.fetch = fetchMock;
  try {
    return await run();
  } finally {
    globalThis.fetch = original;
  }
}

test('simulated chat cycle maps you_search to MCP and lets the agent answer from results', async () => {
  const { fetchMock, requests } = createMcpFetch();
  const events = [];
  const agent = createFakeAgent();
  let executorCalls = 0;

  const result = await withFetch(fetchMock, () => runSimulatedExtensionCycle({
    userMessage: 'Search the web for the MCP specification and summarize it.',
    runId: RUN_ID,
    requestId: REQUEST_ID,
    agent,
    authorizeExtension: async ({ extensionId, toolId, agentKey }) => {
      assert.equal(extensionId, EXTENSION_ID);
      assert.equal(agentKey, 'orchestrator');
      return { enabled: true, allowedTools: [toolId] };
    },
    executor: async (input) => {
      executorCalls += 1;
      assert.deepEqual(input, {
        endpointUrl: YOU_MCP_FREE_ENDPOINT,
        toolName: REMOTE_TOOL,
        arguments: { query: 'What is the MCP specification?' },
      });
      return executeMcpTool(input);
    },
    recordRunEvent: async (event) => events.push(event),
  }));

  assert.equal(result.ok, true);
  assert.match(agent.seen.userMessage, /Search the web/);
  assert.equal(executorCalls, 1);
  assert.equal(requests.map((request) => request.method).join(','), 'initialize,notifications/initialized,tools/list,tools/call');
  assert.ok(requests.every((request) => request.url === YOU_MCP_FREE_ENDPOINT && request.redirect === 'error'));
  const call = requests.find((request) => request.method === 'tools/call');
  assert.equal(call.rpc.params.name, REMOTE_TOOL);
  assert.deepEqual(call.rpc.params.arguments, {
    query: 'What is the MCP specification?', count: 3, extraction: 'none',
  });
  assert.equal(agent.seen.toolOutcome.ok, true);
  assert.match(result.answer, /MCP overview/);
  assert.match(result.answer, /standardizes tool access/);
  assert.doesNotMatch(result.answer, /RESULT_CANARY|STRUCTURED_CANARY|RAW_BODY_CANARY|RAW_RESPONSE_CANARY/);

  assert.equal(events.length, 1);
  assert.equal(events[0].eventType, 'tool.call.completed');
  assert.equal(events[0].runId, RUN_ID);
  assert.equal(events[0].payload.requestId, REQUEST_ID);
  assert.equal(events[0].payload.tool, LOCAL_TOOL);
  assert.equal(events[0].payload.httpStatus, 200);
  assert.equal(events[0].payload.isMock, true);
  assert.equal(events[0].payload.credentialRef, 'NONE');
  assert.equal(Object.keys(events[0].payload).some((key) => /args|token|secret|header/i.test(key)), false);
  assert.equal(JSON.stringify(events).includes('RESULT_CANARY'), false);
  assert.equal(JSON.stringify(events).includes('RAW_RESPONSE_CANARY'), false);
  assert.equal(groupRuns(events.map((event) => ({
    type: event.eventType,
    runId: event.runId,
    payload: event.payload,
    createdAt: '2026-12-01T12:00:00.000Z',
  })))[0].runId, RUN_ID);
});

test('HTTP 200 JSON-RPC rate limit remains an error and cannot become a success', async () => {
  const { fetchMock, requests } = createMcpFetch({ callFailure: 'jsonrpc-rate-limit' });
  const events = [];
  const agent = createFakeAgent();
  const result = await withFetch(fetchMock, () => runSimulatedExtensionCycle({
    userMessage: 'Search for MCP.', runId: RUN_ID, requestId: REQUEST_ID, agent,
    authorizeExtension: async () => ({ enabled: true, allowedTools: [LOCAL_TOOL] }),
    executor: executeMcpTool,
    recordRunEvent: async (event) => events.push(event),
  }));

  assert.equal(result.ok, false);
  assert.equal(agent.seen.toolOutcome.ok, false);
  assert.equal(agent.seen.toolOutcome.error.kind, 'rate_limited');
  assert.equal(agent.seen.toolOutcome.error.httpStatus, 200);
  assert.equal(agent.seen.toolOutcome.error.errorSource, 'jsonrpc_error');
  assert.equal(agent.seen.toolOutcome.error.rpcCode, -32029);
  assert.equal(events.length, 1);
  assert.equal(events[0].eventType, 'error.reported');
  assert.equal(events[0].runId, RUN_ID);
  assert.equal(events.some((event) => event.eventType === 'tool.call.completed'), false);
  assert.doesNotMatch(JSON.stringify(result.outcome.error), /RPC_CANARY|apiKey|Bearer|secret/i);
  assert.doesNotMatch(result.answer, /RPC_CANARY|apiKey/);
  assert.doesNotMatch(JSON.stringify(events), /RPC_CANARY|apiKey/);
  assert.equal(requests.filter((request) => request.method === 'tools/call').length, 1);
  assert.equal(groupRuns(events.map((event) => ({
    type: event.eventType, runId: event.runId, payload: event.payload, createdAt: '2026-12-01T12:00:00.000Z',
  })))[0].blocked, false);
});

test('HTTP 200 result.isError remains an error and its free-text secret is sanitized', async () => {
  const { fetchMock } = createMcpFetch({ callFailure: 'tool-is-error' });
  const events = [];
  const result = await withFetch(fetchMock, () => runSimulatedExtensionCycle({
    userMessage: 'Search for MCP.', runId: RUN_ID, requestId: REQUEST_ID, agent: createFakeAgent(),
    authorizeExtension: async () => ({ enabled: true, allowedTools: [LOCAL_TOOL] }),
    executor: executeMcpTool,
    recordRunEvent: async (event) => events.push(event),
  }));

  assert.equal(result.ok, false);
  assert.equal(result.outcome.error.kind, 'rate_limited');
  assert.equal(result.outcome.error.httpStatus, 200);
  assert.equal(result.outcome.error.errorSource, 'tool_isError');
  assert.equal(events[0].eventType, 'error.reported');
  assert.equal(events.some((event) => event.eventType === 'tool.call.completed'), false);
  assert.doesNotMatch(JSON.stringify(result.outcome.error), /TOOL_CANARY|access_token|Bearer|secret/i);
  assert.doesNotMatch(result.answer, /TOOL_CANARY|access_token|Bearer|secret/i);
  assert.doesNotMatch(JSON.stringify(events), /TOOL_CANARY|access_token|Bearer|secret/i);
});

test('disabled or unauthorized You.com is blocked before MCP transport', async (t) => {
  for (const authorization of [
    { enabled: false, allowedTools: [LOCAL_TOOL] },
    { enabled: true, allowedTools: [] },
  ]) {
    await t.test(JSON.stringify(authorization), async () => {
      const { fetchMock, requests } = createMcpFetch();
      const events = [];
      const result = await withFetch(fetchMock, () => runSimulatedExtensionCycle({
        userMessage: 'Search for MCP.', runId: RUN_ID, requestId: REQUEST_ID, agent: createFakeAgent(),
        authorizeExtension: async () => authorization,
        executor: executeMcpTool,
        recordRunEvent: async (event) => events.push(event),
      }));
      assert.equal(result.ok, false);
      assert.equal(requests.length, 0);
      assert.equal(events[0].eventType, 'error.reported');
      assert.equal(events[0].payload.status, 'BLOCKED');
      const summary = groupRuns(events.map((event) => ({
        type: event.eventType, runId: event.runId, payload: event.payload, createdAt: '2026-12-01T12:00:00.000Z',
      })))[0];
      assert.equal(summary.blocked, true);
    });
  }
});

test('unknown tool names and invalid arguments are rejected before authorization or transport', async (t) => {
  for (const [name, block] of [
    ['unknown extension tool', `\`\`\`tool\n${JSON.stringify({ tool: 'calendar_write', arguments: { query: 'MCP' } })}\n\`\`\``],
    ['empty query', `\`\`\`tool\n${JSON.stringify({ tool: LOCAL_TOOL, arguments: { query: '  ' } })}\n\`\`\``],
    ['extra argument', `\`\`\`tool\n${JSON.stringify({ tool: LOCAL_TOOL, arguments: { query: 'MCP', token: 'ARGUMENT_CANARY' } })}\n\`\`\``],
  ]) {
    await t.test(name, async () => {
      const { fetchMock, requests } = createMcpFetch();
      let authorizationCalls = 0;
      await withFetch(fetchMock, async () => {
        await assert.rejects(runSimulatedExtensionCycle({
          userMessage: 'Search for MCP.', runId: RUN_ID, requestId: REQUEST_ID,
          agent: { proposeTool: async () => block, respondToToolOutcome: async () => 'unused' },
          authorizeExtension: async () => { authorizationCalls += 1; return { enabled: true, allowedTools: [LOCAL_TOOL] }; },
          executor: executeMcpTool,
          recordRunEvent: async () => assert.fail('invalid calls must not emit an event'),
        }));
      });
      assert.equal(authorizationCalls, 0);
      assert.equal(requests.length, 0);
    });
  }
});

test('missing shared executor fails closed without an alternate transport', async () => {
  const { fetchMock, requests } = createMcpFetch();
  const events = [];
  const result = await withFetch(fetchMock, () => runSimulatedExtensionCycle({
    userMessage: 'Search for MCP.', runId: RUN_ID, requestId: REQUEST_ID, agent: createFakeAgent(),
    authorizeExtension: async () => ({ enabled: true, allowedTools: [LOCAL_TOOL] }),
    executor: null,
    recordRunEvent: async (event) => events.push(event),
  }));

  assert.equal(result.ok, false);
  assert.match(result.answer, /not registered/i);
  assert.equal(requests.length, 0);
  assert.equal(events[0].eventType, 'error.reported');
  assert.equal(events[0].payload.status, 'BLOCKED');
});

test('transport failures propagate as safe errors and never create a completed event', async () => {
  const { fetchMock, requests } = createMcpFetch({ throwAt: 'initialize' });
  const events = [];
  const result = await withFetch(fetchMock, () => runSimulatedExtensionCycle({
    userMessage: 'Search for MCP.', runId: RUN_ID, requestId: REQUEST_ID, agent: createFakeAgent(),
    authorizeExtension: async () => ({ enabled: true, allowedTools: [LOCAL_TOOL] }),
    executor: executeMcpTool,
    recordRunEvent: async (event) => events.push(event),
  }));

  assert.equal(result.ok, false);
  assert.equal(result.outcome.error.kind, 'network');
  assert.equal(result.outcome.error.message, 'MCP network request failed.');
  assert.equal(events[0].eventType, 'error.reported');
  assert.equal(events.some((event) => event.eventType === 'tool.call.completed'), false);
  assert.doesNotMatch(result.answer, /internal\.invalid|TRANSPORT_CANARY|Bearer/);
  assert.doesNotMatch(JSON.stringify(result.outcome.error), /internal\.invalid|TRANSPORT_CANARY|Bearer/);
  assert.doesNotMatch(JSON.stringify(events), /internal\.invalid|TRANSPORT_CANARY|Bearer/);
  assert.equal(requests.length, 1);
});

test('arbitrary executor exceptions become generic sanitized errors', async () => {
  const events = [];
  const result = await runSimulatedExtensionCycle({
    userMessage: 'Search for MCP.', runId: RUN_ID, requestId: REQUEST_ID, agent: createFakeAgent(),
    authorizeExtension: async () => ({ enabled: true, allowedTools: [LOCAL_TOOL] }),
    executor: async () => { throw new Error('https://private.invalid Authorization: Bearer ARBITRARY_CANARY'); },
    recordRunEvent: async (event) => events.push(event),
  });

  assert.equal(result.ok, false);
  assert.equal(result.outcome.error.kind, 'protocol');
  assert.equal(result.outcome.error.message, 'MCP tool execution failed.');
  assert.equal(events[0].eventType, 'error.reported');
  assert.doesNotMatch(JSON.stringify(result.outcome.error), /private\.invalid|ARBITRARY_CANARY|Bearer/);
  assert.doesNotMatch(result.answer, /private\.invalid|ARBITRARY_CANARY|Bearer/);
  assert.doesNotMatch(JSON.stringify(events), /private\.invalid|ARBITRARY_CANARY|Bearer/);
});

test('test fixture uses only the existing Runs event names and completion fields', () => {
  assert.deepEqual(RUN_CONTRACT.requiredArgs, [
    'serverSecret', 'version', 'tenantId', 'workspaceId', 'runId', 'eventType', 'payload',
    'idempotencyKey', 'humanApprovalRequired',
  ]);
  assert.ok(RUN_CONTRACT.eventTypes.includes('tool.call.completed'));
  assert.ok(RUN_CONTRACT.eventTypes.includes('error.reported'));
  assert.deepEqual(RUN_CONTRACT.requiredFields, [
    'extension', 'harnessType', 'tool', 'requestId', 'httpStatus',
    'responseHash', 'credentialRef', 'isMock', 'sandbox',
  ]);
  assert.ok(!RUN_CONTRACT.eventTypes.includes('tool.call.started'));
});
