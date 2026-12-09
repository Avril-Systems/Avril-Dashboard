import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import readline from 'node:readline';

function runMcpSession(requests, envExtra = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['mcp/venice/server.mjs'], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, VENICE_MCP_MODE: 'mock', ...envExtra },
    });
    const rl = readline.createInterface({ input: child.stdout });
    const responses = [];
    let stderr = '';

    child.stderr.on('data', (d) => {
      stderr += d.toString();
    });
    rl.on('line', (line) => {
      if (!line.trim()) return;
      responses.push(JSON.parse(line));
      if (responses.length === requests.length) {
        rl.close();
        child.kill();
        resolve({ responses, stderr });
      }
    });
    child.on('error', reject);
    for (const req of requests) {
      child.stdin.write(`${JSON.stringify(req)}\n`);
    }
  });
}

const { responses } = await runMcpSession([
  { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
  { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
  {
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: {
      name: 'venice_generate_image',
      arguments: { prompt: 'Minimalist studio render of an AI agent node', model: 'venice-sd35', width: 1024, height: 1024 },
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
      name: 'venice_generate_video',
      arguments: { prompt: 'Camera pan over a modern hardware lab', model: 'video-model-check', duration_seconds: 5 },
    },
  },
  {
    jsonrpc: '2.0',
    id: 6,
    method: 'tools/call',
    params: {
      name: 'venice_get_status',
      arguments: { job_id: 'mock_img_001', capability: 'image' },
    },
  },
]);

const tools = responses[1].result.tools.map((t) => t.name);
assert.deepEqual(tools, ['venice_list_models', 'venice_generate_image', 'venice_generate_video', 'venice_get_status']);

const validImg = JSON.parse(responses[2].result.content[0].text);
assert.equal(validImg.source, '[MOCK]');
assert.equal(validImg.status, 'mock_completed');

const badImg = JSON.parse(responses[3].result.content[0].text);
assert.equal(badImg.error_code, 'INVALID_INPUT');
assert.equal(responses[3].result.isError, true);

const videoRes = JSON.parse(responses[4].result.content[0].text);
assert.equal(videoRes.source, '[MOCK]');
assert.equal(videoRes.status, 'mock_unverified_capability');

const statusRes = JSON.parse(responses[5].result.content[0].text);
assert.equal(statusRes.source, '[MOCK]');
assert.equal(statusRes.job_id, 'mock_img_001');

console.log('PASS: venice-mcp-check (3/3 escenarios [MOCK]: input válido, error de input y estado/recuperación)');