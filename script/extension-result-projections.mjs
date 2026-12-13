/**
 * Proyecciones compactas de resultados de Extensions.
 *
 * El worker ya recibe el JSON del proveedor; aquí se reduce a los campos que el
 * orquestador necesita, con conteos honestos y paginación. No inventa registros
 * ni presenta un parcial como completo.
 */

const MAX_FALLBACK_ROWS = 50;
const MAX_STRING = 300;

function parseJson(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function short(value, max = MAX_STRING) {
  return typeof value === 'string' ? value.slice(0, max) : value ?? null;
}

function parseNextPage(link) {
  if (typeof link !== 'string') return null;
  const match = /[?&]page=(\d+)/.exec(link);
  return match ? Number(match[1]) : null;
}

function scalarRow(row, keys) {
  const output = {};
  for (const key of keys) {
    if (row?.[key] !== undefined) output[key] = short(row[key]);
  }
  return output;
}

function githubRepositories(data, args) {
  const repos = Array.isArray(data?.repos)
    ? data.repos
    : Array.isArray(data?.repositories)
      ? data.repositories
      : Array.isArray(data?.items) && data.items.some((row) => row?.full_name)
        ? data.items
        : null;
  if (!repos) return null;
  const repositories = repos.map((repo) => ({
    full_name: short(repo.full_name, 200),
    organization: short(
      repo.organization ?? repo.owner?.login ?? String(repo.full_name ?? '').split('/')[0] ?? null,
      120,
    ),
    visibility: short(repo.visibility ?? (repo.private ? 'private' : 'public'), 20),
    url: short(repo.html_url ?? repo.url, 300),
    updated_at: short(repo.updated_at, 40),
  }));
  const maxResults = Number(args?.max_results);
  const linkNext = parseNextPage(data?.next_page_link);
  const hasMore = Number.isFinite(maxResults) && maxResults > 0
    ? repositories.length >= maxResults
    : linkNext !== null;
  return {
    kind: 'github_repositories',
    repositories,
    items: repositories,
    counts: {
      retrieved: repositories.length,
      delivered: repositories.length,
      pending: hasMore ? null : 0,
    },
    pagination: {
      hasMore,
      nextPage: hasMore ? linkNext ?? (Number.isFinite(maxResults) ? 2 : null) : null,
    },
    complete: !hasMore,
    text: [
      JSON.stringify({
        tool: 'github_list_auth_user_repos',
        complete: !hasMore,
        counts: { retrieved: repositories.length, delivered: repositories.length, pending: hasMore ? null : 0 },
        pagination: { hasMore, nextPage: hasMore ? linkNext : null },
        fields: ['full_name', 'organization', 'visibility', 'updated_at', 'url'],
      }),
      ...repositories.map((repo) =>
        [repo.full_name, repo.organization, repo.visibility, repo.updated_at, repo.url].join('|'),
      ),
    ].join('\n'),
  };
}

function githubIssues(data) {
  const rows = Array.isArray(data?.issues)
    ? data.issues
    : Array.isArray(data?.items) && data.items.some((row) => row?.number !== undefined)
      ? data.items
      : null;
  if (!rows) return null;
  const items = rows.map((row) =>
    scalarRow(
      {
        number: row.number,
        title: row.title,
        state: row.state,
        url: row.html_url,
        updated_at: row.updated_at,
        user: row.user?.login,
      },
      ['number', 'title', 'state', 'url', 'updated_at', 'user'],
    ),
  );
  return {
    kind: 'github_issues',
    items,
    counts: { retrieved: rows.length, delivered: items.length, pending: 0 },
    pagination: { hasMore: false, nextPage: null },
    complete: true,
    text: JSON.stringify({ tool: 'github_issues', counts: { retrieved: rows.length, delivered: items.length, pending: 0 }, items }),
  };
}

function gmailMessages(data) {
  const rows = Array.isArray(data?.messages) ? data.messages : null;
  if (!rows) return null;
  const items = rows.map((row) => ({ id: row.id, threadId: row.threadId }));
  return {
    kind: 'gmail_messages',
    items,
    counts: { retrieved: rows.length, delivered: items.length, pending: 0 },
    pagination: { hasMore: false, nextPage: null },
    complete: true,
    text: JSON.stringify({ tool: 'gmail_list_messages', counts: { retrieved: rows.length, delivered: items.length, pending: 0 }, items }),
  };
}

function fallbackArray(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const entry = Object.entries(data).find(([, value]) => Array.isArray(value) && value.length > 0);
  if (!entry) return null;
  const [key, rows] = entry;
  const delivered = rows.slice(0, MAX_FALLBACK_ROWS).map((row) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return short(row);
    return Object.fromEntries(
      Object.entries(row)
        .filter(([, value]) => value === null || ['string', 'number', 'boolean'].includes(typeof value))
        .slice(0, 12)
        .map(([field, value]) => [field, short(value)]),
    );
  });
  const pending = Math.max(0, rows.length - delivered.length);
  return {
    kind: `array:${key}`,
    items: delivered,
    counts: { retrieved: rows.length, delivered: delivered.length, pending },
    pagination: { hasMore: pending > 0, nextPage: null },
    complete: pending === 0,
    text: JSON.stringify({
      tool: key,
      complete: pending === 0,
      counts: { retrieved: rows.length, delivered: delivered.length, pending },
      items: delivered,
    }),
  };
}

/** Devuelve null si no hay una proyección conocida; el worker usa su salida normal. */
export function projectExtensionResult({ toolId, text, structured, args } = {}) {
  const data = structured && typeof structured === 'object' ? structured : parseJson(text);
  if (!data) return null;
  if (/github_(list_auth_user_repos|list_user_repos|list_org_repos|list_starred_repos)$/.test(String(toolId))) {
    const projection = githubRepositories(data, args);
    if (projection) return projection;
  }
  if (/github_(list_issues|search_issues|list_my_issues)$/.test(String(toolId))) {
    const projection = githubIssues(data);
    if (projection) return projection;
  }
  if (toolId === 'gmail_list_messages') {
    const projection = gmailMessages(data);
    if (projection) return projection;
  }
  return fallbackArray(data);
}
