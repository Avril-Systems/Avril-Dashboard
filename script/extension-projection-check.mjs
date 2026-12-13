import test from 'node:test';
import assert from 'node:assert/strict';
import { projectExtensionResult } from './extension-result-projections.mjs';

test('proyecta repositorios con campos mínimos y conteos', () => {
  const text = JSON.stringify({
    next_page_link: '<https://api.github.com/user/repos?per_page=30&page=2>; rel="next"',
    repos: [
      { full_name: 'AgentMotus/brahma101-next', owner: { login: 'AgentMotus' }, private: true, html_url: 'https://github.com/AgentMotus/brahma101-next', updated_at: '2026-12-01T00:00:00Z', extra: 'x' },
      { full_name: 'AgentMotus/design-system', owner: { login: 'AgentMotus' }, visibility: 'public', html_url: 'https://github.com/AgentMotus/design-system', updated_at: '2026-11-01T00:00:00Z' },
    ],
  });
  const projection = projectExtensionResult({ toolId: 'github_list_auth_user_repos', text, args: { max_results: 100 } });
  assert.equal(projection.kind, 'github_repositories');
  assert.deepEqual(projection.repositories[0], {
    full_name: 'AgentMotus/brahma101-next',
    organization: 'AgentMotus',
    visibility: 'private',
    url: 'https://github.com/AgentMotus/brahma101-next',
    updated_at: '2026-12-01T00:00:00Z',
  });
  assert.equal(projection.counts.retrieved, 2);
  assert.equal(projection.counts.delivered, 2);
  assert.equal(projection.counts.pending, 0);
  assert.equal(projection.pagination.hasMore, false);
  assert.equal(projection.complete, true);
});

test('no presenta como completo un resultado con más páginas', () => {
  const text = JSON.stringify({
    next_page_link: '<https://api.github.com/user/repos?per_page=30&page=2>; rel="next"',
    repos: [{ full_name: 'a/b', owner: { login: 'a' }, private: false, html_url: 'https://github.com/a/b', updated_at: '2026-01-01T00:00:00Z' }],
  });
  const projection = projectExtensionResult({ toolId: 'github_list_auth_user_repos', text, args: { max_results: 1 } });
  assert.equal(projection.complete, false);
  assert.equal(projection.pagination.hasMore, true);
  assert.equal(projection.counts.pending, null);
});

test('fallback array declara pendientes en vez de truncar en silencio', () => {
  const rows = Array.from({ length: 60 }, (_, index) => ({ id: index, name: `item-${index}` }));
  const projection = projectExtensionResult({ toolId: 'custom_list_items', text: JSON.stringify({ items: rows }), args: {} });
  assert.equal(projection.counts.retrieved, 60);
  assert.equal(projection.counts.delivered, 50);
  assert.equal(projection.counts.pending, 10);
  assert.equal(projection.complete, false);
});
