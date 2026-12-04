const LAST_OFFICE_SESSION_KEY = 'avril-dashboard:last-office-session';

export function rememberOfficeSessionId(sessionId: string) {
  if (typeof window === 'undefined') return;
  const id = sessionId.trim();
  if (!id) return;
  try {
    window.localStorage.setItem(LAST_OFFICE_SESSION_KEY, id);
  } catch {
    // ignore quota / private mode
  }
}

export function readLastOfficeSessionId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const id = window.localStorage.getItem(LAST_OFFICE_SESSION_KEY)?.trim();
    return id || null;
  } catch {
    return null;
  }
}

const HIDDEN_SESSIONS_KEY = 'avril-dashboard:hidden-office-sessions';

/** Sesiones ocultas por el operador (solo en este navegador). */
export function readHiddenSessionIds(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(HIDDEN_SESSIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function writeHiddenSessionIds(ids: string[]) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(HIDDEN_SESSIONS_KEY, JSON.stringify(ids));
  } catch {
    // ignore quota / private mode
  }
}

export function toggleHiddenSessionId(sessionId: string): string[] {
  const id = sessionId.trim();
  if (!id) return readHiddenSessionIds();
  const current = readHiddenSessionIds();
  const next = current.includes(id) ? current.filter((value) => value !== id) : [...current, id];
  writeHiddenSessionIds(next);
  return next;
}
