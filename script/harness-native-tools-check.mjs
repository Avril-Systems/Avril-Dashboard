import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveAgentIdentity } from '../src/modules/agents/agentPersonas.ts';
import { toolsForAgent } from '../src/modules/agents/toolCatalog.ts';
import { selectAgentTools } from '../src/modules/agents/toolSelection.ts';
import {
  nativeToolDefinition,
  toolInputSchema,
  validateToolArgs,
} from '../src/modules/agents/toolSchema.ts';

const identity = resolveAgentIdentity({
  agentKey: 'swarm-strategy',
  name: 'Orquestador',
  role: 'orchestrator',
  meta: { orchestrator: true },
});
const all = toolsForAgent(identity.persona.harnessType, {
  authorized: identity.persona.authorized,
  orchestrator: true,
});

test('selección mínima: no carga las 40 tools ni los schemas nativos completos', () => {
  const selected = selectAgentTools({
    allTools: all,
    harnessType: null,
    orchestrator: true,
  });
  assert.ok(selected.length > 0 && selected.length <= 14, `seleccionadas ${selected.length}`);
  assert.ok(selected.some((tool) => tool.name === 'load_tools'));
  assert.ok(selected.some((tool) => tool.name === 'get_company_blueprint'));
  assert.ok(selected.some((tool) => tool.name === 'data_query_records'));
  assert.equal(selected.some((tool) => tool.name === 'data_create_collection'), false);
});

test('load_tools expande el set sin duplicar', () => {
  const selected = selectAgentTools({
    allTools: all,
    harnessType: null,
    orchestrator: true,
    loaded: ['data_create_collection', 'get_company_blueprint'],
  });
  assert.equal(selected.filter((tool) => tool.name === 'get_company_blueprint').length, 1);
  assert.ok(selected.some((tool) => tool.name === 'data_create_collection'));
});

test('schema nativo de save_company_blueprint exige key/values/sources', () => {
  const def = all.find((tool) => tool.name === 'save_company_blueprint');
  assert.ok(def);
  if (!def) return;
  const schema = toolInputSchema(def);
  const sections = schema.properties.sections;
  assert.ok(sections);
  assert.equal((sections.items).required.includes('key'), true);
  assert.equal((sections.items).properties.key.enum.includes('website'), true);

  const invalid = validateToolArgs(def, {
    sections: [{ content: 'texto', source: 'url', status: 'researched', title: 'Sitio web' }],
  });
  assert.equal(invalid.ok, false);
  if (!invalid.ok) {
    assert.match(invalid.path, /sections\[0\]/);
    assert.match(invalid.path, /key/);
  }

  const valid = validateToolArgs(def, {
    sections: [
      {
        key: 'website',
        values: ['https://example.com'],
        status: 'researched',
        sources: [{ kind: 'url', label: 'Example', url: 'https://example.com' }],
      },
    ],
  });
  assert.equal(valid.ok, true);
});

test('nativeToolDefinition conserva el schema exacto', () => {
  const def = all.find((tool) => tool.name === 'save_company_blueprint');
  assert.ok(def);
  if (!def) return;
  const native = nativeToolDefinition(def);
  assert.equal(native.type, 'function');
  assert.equal(native.function.name, 'save_company_blueprint');
  assert.ok(native.function.parameters.properties.sections);
});
