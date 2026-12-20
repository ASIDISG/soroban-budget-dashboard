import { describe, it, expect } from 'vitest';
import {
  RECENT_SOURCES_KEY,
  clearRecentSources,
  forgetRecentSource,
  isSafeToStore,
  loadRecentSources,
  rememberRecentSource,
} from './recentSources';

function memoryStorage(initial?: string) {
  const data = new Map<string, string>();
  if (initial !== undefined) data.set(RECENT_SOURCES_KEY, initial);
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
    value: () => data.get(RECENT_SOURCES_KEY) ?? null,
  };
}

const blockedStorage = {
  getItem: () => { throw new Error('storage blocked'); },
  setItem: () => { throw new Error('storage blocked'); },
  removeItem: () => { throw new Error('storage blocked'); },
};

describe('isSafeToStore', () => {
  it.each([
    'https://example.test/history.json',
    'https://raw.githubusercontent.com/owner/repo/budgetgate-history/history.json',
    'https://example.test/history.json?ref=main',
    'http://127.0.0.1:8765/snapshot_testnet.json',
    'github://owner/repo/main/history.json',
  ])('allows %s', url => {
    expect(isSafeToStore(url)).toBe(true);
  });

  it.each([
    { name: 'username and password', url: 'https://user:pass@example.test/history.json' },
    { name: 'username only', url: 'https://user@example.test/history.json' },
    { name: 'token query', url: 'https://example.test/history.json?token=abc' },
    { name: 'access_token query', url: 'https://example.test/history.json?access_token=abc' },
    { name: 'api_key query', url: 'https://example.test/history.json?api_key=abc' },
    { name: 'password query', url: 'https://example.test/history.json?password=abc' },
    { name: 'auth query', url: 'https://example.test/history.json?auth=abc' },
    { name: 'sig query', url: 'https://example.test/history.json?sig=abc' },
    { name: 'secret query', url: 'https://example.test/history.json?secret=abc' },
    { name: 'token-like query value', url: 'https://example.test/history.json?q=ghp_1234567890abcdef' },
    { name: 'credentials on github://', url: 'github://user:pass@owner/repo/main/history.json' },
    { name: 'token query on github://', url: 'github://owner/repo/main/history.json?token=abc' },
    { name: 'not a URL', url: 'not a url' },
    { name: 'empty', url: '' },
  ])('refuses $name', ({ url }) => {
    expect(isSafeToStore(url)).toBe(false);
  });
});

describe('recent source storage', () => {
  it('returns an empty list when nothing is stored', () => {
    expect(loadRecentSources(memoryStorage())).toEqual([]);
  });

  it.each([
    { name: 'malformed JSON', raw: '{not json' },
    { name: 'an object', raw: '{"a":"b"}' },
    { name: 'a string', raw: '"https://example.test/history.json"' },
  ])('returns an empty list for $name', ({ raw }) => {
    expect(loadRecentSources(memoryStorage(raw))).toEqual([]);
  });

  it('loads valid sources, dropping unsafe values and duplicates', () => {
    const raw = JSON.stringify([
      'https://example.test/a.json',
      'https://user:pass@example.test/private.json',
      'https://example.test/a.json',
      42,
      'https://example.test/history.json?token=secret',
      'github://owner/repo/main/history.json',
    ]);
    expect(loadRecentSources(memoryStorage(raw))).toEqual([
      'https://example.test/a.json',
      'github://owner/repo/main/history.json',
    ]);
  });

  it('remembers a source at the front, moves repeats to the front and keeps the last five', () => {
    const storage = memoryStorage();
    const urls = ['https://example.test/1.json', 'https://example.test/2.json', 'https://example.test/3.json', 'https://example.test/4.json', 'https://example.test/5.json', 'https://example.test/6.json'];
    let sources: string[] = [];
    for (const url of urls) {
      sources = rememberRecentSource(url, sources, storage);
    }
    expect(sources).toEqual([...urls].reverse().slice(0, 5));

    sources = rememberRecentSource('https://example.test/3.json', sources, storage);
    expect(sources[0]).toBe('https://example.test/3.json');
    expect(sources).toHaveLength(5);
    expect(new Set(sources).size).toBe(5);
    expect(JSON.parse(storage.value() ?? '[]')).toEqual(sources);
  });

  it('does not store a source with credentials or a token-like query', () => {
    const storage = memoryStorage();
    const first = rememberRecentSource('https://example.test/history.json', [], storage);
    expect(rememberRecentSource('https://user:pass@example.test/history.json', first, storage)).toEqual(first);
    expect(rememberRecentSource('https://example.test/history.json?token=abc', first, storage)).toEqual(first);
    expect(JSON.parse(storage.value() ?? '[]')).toEqual(['https://example.test/history.json']);
  });

  it('removes one source and clears all', () => {
    const storage = memoryStorage();
    const first = rememberRecentSource('https://example.test/a.json', [], storage);
    const second = rememberRecentSource('https://example.test/b.json', first, storage);
    expect(forgetRecentSource('https://example.test/a.json', second, storage)).toEqual(['https://example.test/b.json']);
    expect(clearRecentSources(storage)).toEqual([]);
    expect(storage.value()).toBeNull();
  });

  it('removes the key when the last source is removed', () => {
    const storage = memoryStorage();
    const first = rememberRecentSource('https://example.test/a.json', [], storage);
    expect(forgetRecentSource('https://example.test/a.json', first, storage)).toEqual([]);
    expect(storage.value()).toBeNull();
  });

  it('works when storage methods throw', () => {
    expect(loadRecentSources(blockedStorage)).toEqual([]);
    expect(() => rememberRecentSource('https://example.test/a.json', [], blockedStorage)).not.toThrow();
    expect(rememberRecentSource('https://example.test/a.json', [], blockedStorage)).toEqual(['https://example.test/a.json']);
    expect(forgetRecentSource('https://example.test/a.json', ['https://example.test/a.json'], blockedStorage)).toEqual([]);
    expect(() => clearRecentSources(blockedStorage)).not.toThrow();
  });

  it('works when reading window.localStorage itself throws', () => {
    const descriptor = Object.getOwnPropertyDescriptor(window, 'localStorage');
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() { throw new DOMException('blocked', 'SecurityError'); },
    });
    try {
      expect(loadRecentSources()).toEqual([]);
      expect(rememberRecentSource('https://example.test/history.json')).toEqual(['https://example.test/history.json']);
      expect(() => clearRecentSources()).not.toThrow();
    } finally {
      if (descriptor) Object.defineProperty(window, 'localStorage', descriptor);
    }
  });
});
