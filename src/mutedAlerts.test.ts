import { describe, it, expect } from 'vitest';
import { MUTED_ALERTS_KEY, SAMPLE_SOURCE, alertId, alertValue, canStoreMutes, loadMutes, muteStatus, saveMutes } from './mutedAlerts';
import type { CapTrend, CreepTrend } from './trends';

function memoryStorage(initial?: string) {
  const data = new Map<string, string>();
  if (initial !== undefined) data.set(MUTED_ALERTS_KEY, initial);
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
    value: () => data.get(MUTED_ALERTS_KEY) ?? null,
  };
}

const blockedStorage = {
  getItem: () => { throw new Error('storage blocked'); },
  setItem: () => { throw new Error('storage blocked'); },
  removeItem: () => { throw new Error('storage blocked'); },
};

const cap = (recent: number[], name = 'mint'): CapTrend => ({ kind: 'cap', name, recent, slope: 4, commitsToWarning: 5 });
const creep = (values: number[], name = 'mint'): CreepTrend => ({
  kind: 'creep', name, metric: 'cpu_instructions', values, commits: values.map((_, i) => `c${i}`), totalPct: 20, largestStepPct: 8,
});

const A = 'https://example.test/a.json';
const B = 'https://example.test/b.json';

describe('alert ids and values', () => {
  it('gives each kind, metric and function its own id, also for names with colons', () => {
    expect(alertId(cap([1, 2, 3, 4, 5]))).toBe('cap::mint');
    expect(alertId(creep([1, 2, 3, 4]))).toBe('creep:cpu_instructions:mint');
    expect(alertId({ ...creep([1, 2, 3, 4]), metric: 'read_bytes' })).toBe('creep:read_bytes:mint');
    expect(alertId(cap([1, 2, 3, 4, 5], 'a:b'))).not.toBe(alertId(cap([1, 2, 3, 4, 5], 'a')));
  });

  it('uses the latest measurement as the value', () => {
    expect(alertValue(cap([60, 62, 65, 68, 71]))).toBe(71);
    expect(alertValue(creep([100, 110, 120, 130]))).toBe(130);
  });
});

describe('muteStatus', () => {
  it('is none without a mute', () => {
    expect(muteStatus(cap([60, 62, 65, 68, 71]), undefined)).toBe('none');
  });

  it('keeps an alert muted until its value changes, either way', () => {
    const mute = { mode: 'until-change' as const, value: 71 };
    expect(muteStatus(cap([60, 62, 65, 68, 71]), mute)).toBe('muted');
    expect(muteStatus(cap([62, 65, 68, 71, 72]), mute)).toBe('expired');
    expect(muteStatus(cap([62, 65, 68, 71, 70]), mute)).toBe('expired');
  });

  it('keeps an alert muted for good unless the value gets worse', () => {
    const mute = { mode: 'always' as const, value: 130 };
    expect(muteStatus(creep([100, 110, 120, 130]), mute)).toBe('muted');
    expect(muteStatus(creep([90, 100, 110, 125]), mute)).toBe('muted');
    expect(muteStatus(creep([110, 120, 130, 131]), mute)).toBe('expired');
  });
});

describe('canStoreMutes', () => {
  it('allows the sample data and safe URLs, and refuses credentials and token-like queries', () => {
    expect(canStoreMutes(SAMPLE_SOURCE)).toBe(true);
    expect(canStoreMutes(A)).toBe(true);
    expect(canStoreMutes('github://owner/repo/main/history.json')).toBe(true);
    expect(canStoreMutes('https://user:pass@example.test/a.json')).toBe(false);
    expect(canStoreMutes('https://example.test/a.json?token=abc')).toBe(false);
    expect(canStoreMutes('')).toBe(false);
  });
});

describe('mute storage', () => {
  it('returns no mutes when nothing is stored', () => {
    expect(loadMutes(A, memoryStorage())).toEqual({});
  });

  it('keeps each data source separate', () => {
    const storage = memoryStorage();
    saveMutes(A, { 'cap::mint': { mode: 'always', value: 71 } }, storage);
    saveMutes(B, { 'cap::burn': { mode: 'until-change', value: 50 } }, storage);
    expect(loadMutes(A, storage)).toEqual({ 'cap::mint': { mode: 'always', value: 71 } });
    expect(loadMutes(B, storage)).toEqual({ 'cap::burn': { mode: 'until-change', value: 50 } });
    expect(loadMutes(SAMPLE_SOURCE, storage)).toEqual({});

    saveMutes(A, {}, storage);
    expect(loadMutes(A, storage)).toEqual({});
    expect(loadMutes(B, storage)).toEqual({ 'cap::burn': { mode: 'until-change', value: 50 } });
  });

  it('removes the key when no source has a mute left', () => {
    const storage = memoryStorage();
    saveMutes(A, { 'cap::mint': { mode: 'always', value: 71 } }, storage);
    saveMutes(A, {}, storage);
    expect(storage.value()).toBeNull();
  });

  it('never stores a source with credentials or a token-like query', () => {
    const storage = memoryStorage();
    const secret = 'https://example.test/a.json?access_token=ghp_abcdef';
    saveMutes(secret, { 'cap::mint': { mode: 'always', value: 71 } }, storage);
    expect(storage.value()).toBeNull();
    expect(loadMutes(secret, storage)).toEqual({});
  });

  it('drops malformed entries and unsafe sources from what is stored', () => {
    const storage = memoryStorage(JSON.stringify({
      [A]: { 'cap::mint': { mode: 'always', value: 71 }, 'cap::bad': { mode: 'later', value: 1 }, 'cap::nan': { mode: 'always', value: 'x' } },
      'https://u:p@example.test/a.json': { 'cap::mint': { mode: 'always', value: 1 } },
      [B]: [],
    }));
    expect(loadMutes(A, storage)).toEqual({ 'cap::mint': { mode: 'always', value: 71 } });
    expect(loadMutes(B, storage)).toEqual({});
    expect(loadMutes(A, memoryStorage('not json'))).toEqual({});
    expect(loadMutes(A, memoryStorage('[1,2]'))).toEqual({});
  });

  it('works when storage is blocked', () => {
    expect(loadMutes(A, blockedStorage)).toEqual({});
    expect(() => saveMutes(A, { 'cap::mint': { mode: 'always', value: 71 } }, blockedStorage)).not.toThrow();
    expect(loadMutes(A, null)).toEqual({});
  });
});
