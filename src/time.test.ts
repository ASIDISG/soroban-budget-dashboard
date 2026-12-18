import { describe, it, expect } from 'vitest';
import {
  formatTime, isRecent, loadTimeSettings, parseTime, readableTime, relativeTime, saveTimeSettings, sortableTime, TIME_SETTINGS_KEY,
} from './time';
import type { TimeSettings } from './time';

// Every test names its zone and language, so none depends on this computer's.
const newYork = (style: TimeSettings['style'] = 'sortable'): TimeSettings => ({ zone: 'local', style, locale: 'en-US', localTimeZone: 'America/New_York' });
const berlin = (style: TimeSettings['style'] = 'sortable'): TimeSettings => ({ zone: 'local', style, locale: 'de-DE', localTimeZone: 'Europe/Berlin' });
const utc = (style: TimeSettings['style'] = 'sortable', locale = 'en-US'): TimeSettings => ({ zone: 'utc', style, locale, localTimeZone: 'America/New_York' });
// Intl may put a narrow no-break space before AM/PM.
const plain = (text: string) => text.replace(/\s/g, ' ');

describe('parseTime', () => {
  it('accepts snapshot strings, dates and epoch milliseconds', () => {
    expect(parseTime('2026-12-03T13:00:00Z')?.toISOString()).toBe('2026-12-03T13:00:00.000Z');
    expect(parseTime(new Date(Date.UTC(2026, 0, 1)))?.toISOString()).toBe('2026-01-01T00:00:00.000Z');
    expect(parseTime(0)?.toISOString()).toBe('1970-01-01T00:00:00.000Z');
  });

  it('treats missing and invalid times as unknown', () => {
    for (const value of ['', '   ', 'yesterday', '2026-13-45T99:00:00Z', null, undefined, Number.NaN, Infinity, new Date('nope'), {}, []]) {
      expect(parseTime(value)).toBeNull();
    }
  });
});

describe('formatTime', () => {
  it('says "not recorded" for a missing or invalid time, never a date or 0', () => {
    for (const value of ['', 'garbage', null, undefined]) {
      expect(formatTime(value, utc())).toEqual({ text: 'not recorded', iso: null, relative: null });
    }
  });

  it('always names the zone', () => {
    const at = '2026-12-03T13:00:00Z';
    expect(formatTime(at, utc()).text).toBe('2026-12-03 13:00:00 UTC');
    expect(plain(formatTime(at, utc('readable')).text)).toBe('Dec 3, 2026, 1:00:00 PM UTC');
    expect(formatTime(at, newYork()).text).toBe('2026-12-03 08:00:00 −05:00');
    expect(plain(formatTime(at, newYork('readable')).text)).toBe('Dec 3, 2026, 8:00:00 AM EST');
    expect(formatTime(at, { ...newYork(), localTimeZone: 'Asia/Kolkata' }).text).toBe('2026-12-03 18:30:00 +05:30');
    expect(formatTime(at, utc()).iso).toBe('2026-12-03T13:00:00.000Z');
  });

  it('follows the reader\'s language in the readable form', () => {
    const at = '2026-12-03T13:00:00Z';
    expect(plain(formatTime(at, utc('readable', 'de-DE')).text)).toBe('3. Dez. 2026, 13:00:00 UTC');
    expect(plain(formatTime(at, utc('readable', 'ja-JP')).text)).toBe('2026年12月3日 13:00:00 UTC');
    // The sortable form is the same in every language.
    expect(formatTime(at, utc('sortable', 'ja-JP')).text).toBe('2026-12-03 13:00:00 UTC');
  });

  it('sorts as text in the sortable form', () => {
    const times = ['2026-12-03T09:05:00Z', '2025-01-30T23:59:59Z', '2026-02-01T00:00:00Z'];
    const texts = times.map(t => formatTime(t, utc()).text);
    expect([...texts].sort()).toEqual(['2025-01-30 23:59:59 UTC', '2026-02-01 00:00:00 UTC', '2026-12-03 09:05:00 UTC']);
  });
});

describe('daylight saving time', () => {
  it('moves the clock forward in New York on 8 March 2026', () => {
    expect(sortableTime(new Date('2026-03-08T06:59:59Z'), newYork())).toBe('2026-03-08 01:59:59 −05:00');
    expect(sortableTime(new Date('2026-03-08T07:00:00Z'), newYork())).toBe('2026-03-08 03:00:00 −04:00');
    expect(plain(readableTime(new Date('2026-03-08T06:59:59Z'), newYork('readable')))).toBe('Mar 8, 2026, 1:59:59 AM EST');
    expect(plain(readableTime(new Date('2026-03-08T07:00:00Z'), newYork('readable')))).toBe('Mar 8, 2026, 3:00:00 AM EDT');
  });

  it('tells apart the two 02:00–03:00 hours in Berlin on 25 October 2026', () => {
    // The same wall-clock time twice: only the offset or the zone name differs.
    expect(sortableTime(new Date('2026-10-25T00:30:00Z'), berlin())).toBe('2026-10-25 02:30:00 +02:00');
    expect(sortableTime(new Date('2026-10-25T01:30:00Z'), berlin())).toBe('2026-10-25 02:30:00 +01:00');
    expect(plain(readableTime(new Date('2026-10-25T00:30:00Z'), berlin('readable')))).toBe('25. Okt. 2026, 2:30:00 MESZ');
    expect(plain(readableTime(new Date('2026-10-25T01:30:00Z'), berlin('readable')))).toBe('25. Okt. 2026, 2:30:00 MEZ');
  });

  it('is not affected in UTC', () => {
    expect(sortableTime(new Date('2026-10-25T00:30:00Z'), utc())).toBe('2026-10-25 00:30:00 UTC');
    expect(sortableTime(new Date('2026-10-25T01:30:00Z'), utc())).toBe('2026-10-25 01:30:00 UTC');
  });
});

describe('relativeTime', () => {
  const now = Date.parse('2026-12-03T12:00:00Z');
  const at = (offsetMs: number) => new Date(now + offsetMs);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;

  it('says how long ago, or how long until, for times within a week', () => {
    expect(relativeTime(at(-10_000), now, 'en-US')).toBe('now');
    expect(relativeTime(at(-5 * minute), now, 'en-US')).toBe('5 minutes ago');
    expect(relativeTime(at(5 * minute), now, 'en-US')).toBe('in 5 minutes');
    expect(relativeTime(at(-3 * hour), now, 'en-US')).toBe('3 hours ago');
    expect(relativeTime(at(-day), now, 'en-US')).toBe('yesterday');
    expect(relativeTime(at(-6 * day), now, 'en-US')).toBe('6 days ago');
    expect(relativeTime(at(-3 * hour), now, 'de-DE')).toBe('vor 3 Stunden');
  });

  it('says nothing for older times', () => {
    expect(relativeTime(at(-8 * day), now, 'en-US')).toBeNull();
    expect(formatTime(at(-30 * day), utc(), now).relative).toBeNull();
    expect(isRecent(at(-30 * day), now)).toBe(false);
    expect(isRecent('not a time', now)).toBe(false);
    expect(isRecent(at(-day), now)).toBe(true);
  });
});

describe('the reader\'s choice', () => {
  const memory = () => {
    const items = new Map<string, string>();
    return { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), items };
  };

  it('defaults to the reader\'s own zone, readable', () => {
    expect(loadTimeSettings(memory())).toEqual({ zone: 'local', style: 'readable' });
    expect(loadTimeSettings(null)).toEqual({ zone: 'local', style: 'readable' });
  });

  it('is kept in this browser', () => {
    const storage = memory();
    saveTimeSettings({ zone: 'utc', style: 'sortable', locale: 'xx', localTimeZone: 'yy' }, storage);
    expect(JSON.parse(storage.items.get(TIME_SETTINGS_KEY)!)).toEqual({ zone: 'utc', style: 'sortable' });
    expect(loadTimeSettings(storage)).toEqual({ zone: 'utc', style: 'sortable' });
  });

  it('ignores damaged values and blocked storage', () => {
    const storage = memory();
    storage.setItem(TIME_SETTINGS_KEY, '{not json');
    expect(loadTimeSettings(storage)).toEqual({ zone: 'local', style: 'readable' });
    storage.setItem(TIME_SETTINGS_KEY, JSON.stringify({ zone: 'mars', style: 42 }));
    expect(loadTimeSettings(storage)).toEqual({ zone: 'local', style: 'readable' });
    const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
    expect(loadTimeSettings(blocked)).toEqual({ zone: 'local', style: 'readable' });
    expect(() => saveTimeSettings({ zone: 'utc', style: 'readable' }, blocked)).not.toThrow();
  });
});
