/**
 * Detecta intenciones simples de conexión ("conéctame a Notion") sin exigir
 * que el usuario nombre DigitalOcean. Devuelve el proveedor del gateway.
 */
export type ConnectIntent = { source: 'digitalocean'; provider: string };

const CONNECT_VERB =
  /\b(con[eé]ct(?:a|ar|ame|arme|ate|arlo|arla)?|conectar|con[eé]ctame|vincular|vincula|integrar|integra|link|connect)\b/i;

const ALIASES: Array<{ pattern: RegExp; provider: string }> = [
  { pattern: /\bgoogle\s*drive\b|\bdrive\b/i, provider: 'google-drive' },
  { pattern: /\bgoogle\s*calendar\b|\bcalendar\b|\bcalendario\b/i, provider: 'google-calendar' },
  { pattern: /\bgoogle\s*docs\b|\bdocs\b/i, provider: 'google-docs' },
  { pattern: /\bgoogle\s*sheets\b|\bsheets\b|\bhojas?\b/i, provider: 'google-sheets' },
  { pattern: /\bgmail\b|\bcorreo\b/i, provider: 'gmail' },
  { pattern: /\bgithub\b/i, provider: 'github' },
  { pattern: /\bnotion\b/i, provider: 'notion' },
  { pattern: /\blinear\b/i, provider: 'linear' },
  { pattern: /\basana\b/i, provider: 'asana' },
  { pattern: /\bhubspot\b/i, provider: 'hubspot' },
  { pattern: /\bslack\b/i, provider: 'slack' },
];

export function detectConnectIntent(message: string): ConnectIntent | null {
  const text = String(message ?? '').replace(/\s+/g, ' ').trim();
  if (!text || !CONNECT_VERB.test(text)) return null;
  for (const alias of ALIASES) {
    if (alias.pattern.test(text)) return { source: 'digitalocean', provider: alias.provider };
  }
  return null;
}
