// Data sources that loaded successfully, kept only in this browser's localStorage.
// A source with credentials or a token-like query is never stored.

export const RECENT_SOURCES_KEY = 'budgetgate.recentDataSources.v1';
export const MAX_RECENT_SOURCES = 5;

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const SENSITIVE_KEY = /(^|[-_.])(token|secret|password|passwd|pwd|auth|authorization|api[-_]?key|apikey|credential|signature|sig|session|jwt|key)($|[-_.])/i;
const TOKEN_VALUE = /(gh[pousr]_|github_pat_|glpat-|xox[baprs]-|AKIA[0-9A-Z]{16})/i;

function browserStorage(): StorageLike | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

// Usernames/passwords (userinfo) and token-like query keys or values are private.
export function isSafeToStore(url: string): boolean {
  if (!url) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.username !== '' || parsed.password !== '') return false;
  for (const [key, value] of parsed.searchParams) {
    if (SENSITIVE_KEY.test(key) || TOKEN_VALUE.test(value)) return false;
  }
  return true;
}

export function loadRecentSources(storage: StorageLike | null = browserStorage()): string[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(RECENT_SOURCES_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const sources: string[] = [];
    for (const item of parsed) {
      if (typeof item === 'string' && isSafeToStore(item) && !sources.includes(item)) {
        sources.push(item);
      }
    }
    return sources.slice(0, MAX_RECENT_SOURCES);
  } catch {
    return [];
  }
}

function persist(sources: string[], storage: StorageLike | null): void {
  if (!storage) return;
  try {
    if (sources.length === 0) storage.removeItem(RECENT_SOURCES_KEY);
    else storage.setItem(RECENT_SOURCES_KEY, JSON.stringify(sources));
  } catch {
    // Storage can be blocked or full; the page still works for this visit.
  }
}

// Adds a successfully loaded source to the front, dropping duplicates and old entries.
export function rememberRecentSource(
  url: string,
  current?: string[],
  storage: StorageLike | null = browserStorage(),
): string[] {
  const existing = current ?? loadRecentSources(storage);
  if (!isSafeToStore(url)) return existing;
  const next = [url, ...existing.filter(item => item !== url && isSafeToStore(item))].slice(0, MAX_RECENT_SOURCES);
  persist(next, storage);
  return next;
}

export function forgetRecentSource(
  url: string,
  current?: string[],
  storage: StorageLike | null = browserStorage(),
): string[] {
  const existing = current ?? loadRecentSources(storage);
  const next = existing.filter(item => item !== url);
  persist(next, storage);
  return next;
}

export function clearRecentSources(storage: StorageLike | null = browserStorage()): string[] {
  persist([], storage);
  return [];
}
