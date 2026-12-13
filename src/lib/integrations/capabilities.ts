/**
 * Paquetes mínimos de tools read-only para el orquestador.
 *
 * No se asignan todas las tools de una integración: solo consulta y
 * coordinación. Las capacidades especializadas quedan para arneses futuros.
 */
import { GOOGLE_MCP_SERVERS } from '../../../convex/lib/googleWorkspace.ts';

const PACKS: Record<string, string[]> = {
  'digitalocean:github': [
    'github_list_auth_user_repos',
    'github_list_user_repos',
    'github_list_org_repos',
    'github_list_starred_repos',
    'github_search_repositories',
    'github_get_repo',
    'github_list_issues',
    'github_get_issue',
    'github_list_pull_requests',
    'github_get_pull_request',
    'github_list_branches',
    'github_get_rate_limit',
    'github_get_a_user',
  ],
  'digitalocean:gmail': [
    'gmail_list_labels',
    'gmail_get_profile',
    'gmail_list_messages',
    'gmail_messages_get',
    'gmail_threads_get',
  ],
  'digitalocean:google-drive': [
    'google-drive_list_files',
    'google-drive_get_file',
    'google-drive_get_account_info',
    'google-drive_list_permissions',
  ],
  'digitalocean:google-calendar': [
    'google-calendar_list_events',
    'google-calendar_get_event',
    'google-calendar_list_calendars',
    'google-calendar_query_free_busy',
  ],
  'digitalocean:notion': [
    'notion_get_page',
    'notion_get_database',
    'notion_get_view_query_results',
    'notion_list_users',
    'notion_get_bot_user',
  ],
  'digitalocean:linear': [
    'linear_get_issue',
    'linear_get_project',
    'linear_get_cycle',
    'linear_get_organization',
  ],
};

function fallbackPack(available: string[], provider: string): string[] {
  const prefix = `${provider}_`;
  const safe = available.filter((name) => {
    const base = name.startsWith(prefix) ? name.slice(prefix.length) : name;
    return (
      /^(get|list|search|check|compare|query)_/i.test(base) &&
      !/(create|update|delete|remove|send|write|merge|archive|close|reopen|add|set)_/i.test(base)
    );
  });
  return Array.from(new Set(safe)).slice(0, 12);
}

/** Tools deseadas para consulta; puede incluir tools aún no registradas. */
export function resolveCapabilityPack(source: 'digitalocean' | 'google', provider: string, available: string[]): string[] {
  if (source === 'google') {
    const pack = GOOGLE_MCP_SERVERS.find((server) => server.id === provider);
    if (pack) return pack.readOnlyTools.slice(0, 8);
    return fallbackPack(available, provider);
  }
  const curated = PACKS[`digitalocean:${provider}`];
  if (curated) return curated;
  return fallbackPack(available, provider);
}

/** Clave de extensión granular por integración (una por proveedor). */
export function capabilityExtensionKey(source: 'digitalocean' | 'google', provider: string): string {
  return source === 'digitalocean' ? `doag-${provider}` : `google-${provider}`;
}

/** Nombre visible de la capacidad granular. */
export function capabilityExtensionName(displayName: string): string {
  return `${displayName} · consulta`;
}

export function parseEndpointId(endpointUrl: string): string | null {
  const match = /\/mcp\/endpoint\/([0-9a-f-]{36})(?:\/|$)/i.exec(endpointUrl);
  return match ? match[1] : null;
}
