import { listTools, callTool, compactSearchResults } from '../src/lib/mcpClient.ts';

const ENDPOINT = 'https://api.you.com/mcp?profile=free';

const show = (label, res) => {
  console.log(`\n== ${label}`);
  console.log(res.ok ? `OK ${res.latencyMs} ms` : `ERROR [${res.kind}] ${res.message}`);
};

const listed = await listTools(ENDPOINT);
show('tools/list', listed);
if (!listed.ok) process.exit(1);
console.log('Herramientas:', listed.data.map((t) => t.name).join(', '));

const search = await callTool(ENDPOINT, listed.data, 'you-search', {
  query: 'Model Context Protocol specification',
  count: 3,
  extraction: 'none',
});
show('you-search', search);
if (search.ok) {
  console.log('requestId:', search.data.requestId);
  console.log(compactSearchResults(search.data.structured, 3));
}

show('you-search sin query (validacion local)', await callTool(ENDPOINT, listed.data, 'you-search', {}));

show(
  'you-extract con URL invalida (error del servidor)',
  await callTool(ENDPOINT, listed.data, 'you-extract', { url: 'esto-no-es-una-url' })
);

show('plugin sin autenticacion (401 esperado)', await listTools('https://api.you.com/mcp'));
