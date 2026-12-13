/**
 * Verificación autenticada real contra Google Workspace MCP.
 *
 * Requiere:
 *   - GOOGLE_OAUTH_CLIENT_ID/SECRET y OAUTH_TOKEN_ENCRYPTION_KEY en .env.local
 *   - una conexión Google ya autorizada para la organización indicada
 *
 * Uso:
 *   node script/google-workspace-live-check.mjs <organizationId>
 *
 * No crea actividades ni modifica datos. Solo lista labels y busca un hilo
 * (pageSize=1) para validar token/scopes/tools/call. Nunca imprime el token.
 */
import assert from 'node:assert/strict';

try {
  process.loadEnvFile('.env.local');
} catch {
  // Se usan variables del entorno.
}

const organizationId = String(process.argv[2] || process.env.GOOGLE_TEST_ORG_ID || '').trim();
if (!organizationId) {
  console.error('Uso: node script/google-workspace-live-check.mjs <organizationId>');
  process.exit(2);
}
if (!process.env.GOOGLE_OAUTH_CLIENT_ID || !process.env.OAUTH_TOKEN_ENCRYPTION_KEY) {
  console.error('Falta GOOGLE_OAUTH_CLIENT_ID u OAUTH_TOKEN_ENCRYPTION_KEY en el entorno/.env.local.');
  process.exit(2);
}

const { GOOGLE_MCP_SERVERS } = await import('../convex/lib/googleWorkspace.ts');
const { connectMcp } = await import('../src/lib/mcpClient.ts');
const { getOAuthAccessToken } = await import('../src/lib/oauth/runtime.ts');

const gmail = GOOGLE_MCP_SERVERS.find((server) => server.id === 'gmail');
assert.ok(gmail);

console.log(`Organización ${organizationId} · Gmail ${gmail.endpointUrl}`);
const token = await getOAuthAccessToken({ organizationId, provider: 'google' });
console.log(`Token de organización disponible (expira ${new Date(token.expiresAt).toISOString()}).`);

const connection = await connectMcp(gmail.endpointUrl, 20_000, {
  headers: { Authorization: `Bearer ${token.accessToken}` },
});
assert.equal(connection.ok, true, connection.ok ? '' : `${connection.kind}: ${connection.message}`);
console.log(`MCP initialize OK · protocolo ${connection.data.protocolVersion}`);

const listed = await connection.data.listTools();
assert.equal(listed.ok, true, listed.ok ? '' : `${listed.kind}: ${listed.message}`);
const names = listed.data.map((tool) => tool.name);
for (const name of gmail.readOnlyTools) assert.ok(names.includes(name), `falta ${name}`);
console.log(`tools/list OK · ${names.length} tools · allowlist Gmail ${gmail.readOnlyTools.length}`);

const labels = await connection.data.callTool('list_labels', {}, listed.data);
assert.equal(labels.ok, true, labels.ok ? '' : `${labels.kind}: ${labels.message}`);
const labelsText = labels.data.text ?? '';
console.log(`tools/call list_labels OK · ${labelsText.length} chars`);

const search = await connection.data.callTool('search_threads', { query: 'in:inbox', pageSize: 1 }, listed.data);
assert.equal(search.ok, true, search.ok ? '' : `${search.kind}: ${search.message}`);
console.log(`tools/call search_threads OK · ${search.data.text?.length ?? 0} chars`);

console.log('\nPASS: ejecución autenticada real de Gmail Workspace MCP.');
