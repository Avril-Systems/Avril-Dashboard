import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const SERVER_PATH = fileURLToPath(new URL('../mcp/venice/server.mjs', import.meta.url));

function runMcpSession(requests, envExtra = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SERVER_PATH], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, VENICE_MCP_MODE: 'mock', ...envExtra },
    });
    const rl = readline.createInterface({ input: child.stdout });
    const responses = [];

    rl.on('line', (line) => {
      if (!line.trim()) return;
      responses.push(JSON.parse(line));
      if (responses.length === requests.length) {
        rl.close();
        child.kill();
        resolve(responses);
      }
    });
    child.on('error', reject);
    for (const req of requests) {
      child.stdin.write(`${JSON.stringify(req)}\n`);
    }
  });
}

const responses = await runMcpSession([
  { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
  { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
  {
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: {
      name: 'venice_generate_image',
      arguments: { prompt: 'Minimalist studio render of an AI agent node', model: 'flux-3.1', width: 1024, height: 1024 },
    },
  },
  {
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/call',
    params: {
      name: 'venice_generate_image',
      arguments: { prompt: '', model: '', width: 50 },
    },
  },
  {
    jsonrpc: '2.0',
    id: 5,
    method: 'tools/call',
    params: {
      name: 'venice_queue_video',
      arguments: { prompt: 'Camera pan over a modern hardware lab', model: 'seedance-2-0-text-to-video-basic', duration: '5s' },
    },
  },
  {
    jsonrpc: '2.0',
    id: 6,
    method: 'tools/call',
    params: {
      name: 'venice_retrieve_video',
      arguments: { queue_id: 'mock-queue-123e4567-e89b-12d3-a456-426614174000', model: 'seedance-2-0-text-to-video-basic' },
    },
  },
  {
    jsonrpc: '2.0',
    id: 7,
    method: 'tools/call',
    params: {
      name: 'venice_estimate_cost',
      arguments: { media_type: 'image', model: 'flux-3.1', prompt: 'Studio render of an agent node', width: 1024, height: 1024 },
    },
  },
  {
    jsonrpc: '2.0',
    id: 8,
    method: 'tools/call',
    params: {
      name: 'venice_estimate_cost',
      arguments: {
        media_type: 'video',
        model: 'seedance-2-0-text-to-video-basic',
        prompt: 'Camera pan over a modern hardware lab',
        duration: '5s',
        resolution: '720p',
      },
    },
  },
]);

const tools = responses[1].result.tools.map((t) => t.name);
assert.deepEqual(tools, [
  'venice_list_models',
  'venice_estimate_cost',
  'venice_generate_image',
  'venice_queue_video',
  'venice_retrieve_video',
]);

const validImg = JSON.parse(responses[2].result.content[0].text);
assert.equal(validImg.source, '[MOCK]');
assert.equal(validImg.status, 'mock_completed');

const badImg = JSON.parse(responses[3].result.content[0].text);
assert.equal(badImg.error_code, 'INVALID_INPUT');
assert.equal(responses[3].result.isError, true);

const queueVid = JSON.parse(responses[4].result.content[0].text);
assert.equal(queueVid.source, '[MOCK]');
assert.equal(queueVid.status, 'mock_queued');
assert.ok(queueVid.queue_id);

const retrieveVid = JSON.parse(responses[5].result.content[0].text);
assert.equal(retrieveVid.source, '[MOCK]');
assert.equal(retrieveVid.status, 'mock_completed');

const estImg = JSON.parse(responses[6].result.content[0].text);
assert.equal(estImg.source, '[MOCK]');
assert.equal(estImg.status, 'mock_quoted');
assert.equal(estImg.media_type, 'image');

const estVid = JSON.parse(responses[7].result.content[0].text);
assert.equal(estVid.source, '[MOCK]');
assert.equal(estVid.status, 'mock_quoted');
assert.equal(estVid.media_type, 'video');

// Guardia de costo: una API key presente sin `VENICE_MCP_MODE=live` no debe
// disparar generación real (mock por defecto, live explícito).
const defaultMode = await runMcpSession(
  [
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'venice_generate_image',
        arguments: { prompt: 'Default mode guard', model: 'flux-3.1' },
      },
    },
  ],
  { VENICE_MCP_MODE: '', VENICE_API_KEY: 'present-but-unused' }
);
const defaultImg = JSON.parse(defaultMode[0].result.content[0].text);
assert.equal(defaultImg.source, '[MOCK]');
assert.equal(defaultImg.status, 'mock_completed');

console.log(
  'PASS: venice-mcp-check (7/7 escenarios: 6 [MOCK] — input válido imagen, error de input, queue_video, retrieve_video, estimate_cost imagen y estimate_cost video — y guardia de mock por defecto con VENICE_API_KEY sin modo live)'
);