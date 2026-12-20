import { describe, it, expect } from 'vitest';
import {
  copiedNumber, digitsToTellApart, exactNumber, formatChange, formatDecimal, loadNumberSettings, NUMBER_SETTINGS_KEY,
  numberFormatter, saveNumberSettings, shortNumber, unitWord,
} from './numbers';
import type { NumberSettings } from './numbers';

// Every test names its language, so none depends on this computer's.
const compact: NumberSettings = { compact: true, kib: false, locale: 'en-US' };
const exact: NumberSettings = { compact: false, kib: false, locale: 'en-US' };
const kib: NumberSettings = { compact: true, kib: true, locale: 'en-US' };

describe('compact numbers', () => {
  it.each([
    [999, '999'],
    [1_000, '1K'],
    [999_499, '999.5K'],
    [999_949, '999.9K'],
    // The border: rounds up to the next unit, never "1000K".
    [999_950, '1M'],
    [999_999, '1M'],
    [1_000_000, '1M'],
    [38_214_556, '38.2M'],
    [3_821_455, '3.8M'],
    // Above a billion.
    [999_950_000, '1B'],
    [1_234_567_890, '1.2B'],
    [12_345_678_901_234, '12.3T'],
  ])('%d reads %s', (value, text) => {
    expect(shortNumber(value, 'instructions', compact)).toBe(text);
  });

  it('shows the whole number when compact is off', () => {
    expect(shortNumber(38_214_556, 'instructions', exact)).toBe('38,214,556');
    expect(shortNumber(1_234_567_890, 'instructions', exact)).toBe('1,234,567,890');
  });

  it('follows the reader\'s language', () => {
    expect(shortNumber(38_214_556, 'instructions', { ...compact, locale: 'de-DE' })).toBe('38,2\u00a0Mio.');
    expect(shortNumber(38_214_556, 'instructions', { ...exact, locale: 'de-DE' })).toBe('38.214.556');
  });
});

describe('bytes', () => {
  it('always carry their unit', () => {
    expect(shortNumber(80, 'bytes', compact)).toBe('80 B');
    // Bytes are shortened by KiB, never as "204.8K B".
    expect(shortNumber(204_800, 'bytes', compact)).toBe('204,800 B');
    expect(shortNumber(204_800, 'bytes', exact)).toBe('204,800 B');
  });

  it.each([
    [0, '0 KiB'],
    // A few bytes keep enough digits not to read as 0.
    [5, '0.0049 KiB'],
    [80, '0.08 KiB'],
    [1_024, '1 KiB'],
    [1_536, '1.5 KiB'],
    [204_800, '200 KiB'],
    [1_048_576, '1,024 KiB'],
  ])('%d bytes read %s', (value, text) => {
    expect(shortNumber(value, 'bytes', kib)).toBe(text);
  });

  it('leave instructions and entries alone in KiB mode', () => {
    expect(shortNumber(2_048, 'instructions', kib)).toBe('2K');
    expect(shortNumber(3, 'entries', kib)).toBe('3');
  });
});

describe('telling values apart', () => {
  it('adds digits when two values would look the same', () => {
    // 38.2M and 38.2M: one more digit tells them apart.
    expect(digitsToTellApart([38_214_556, 38_219_999], 'instructions', compact)).toBe(2);
    const format = numberFormatter([38_214_556, 38_219_999], 'instructions', compact);
    expect(format(38_214_556).text).toBe('38.21M');
    expect(format(38_219_999).text).toBe('38.22M');
  });

  it('falls back to the whole number when digits are not enough', () => {
    expect(digitsToTellApart([38_214_556, 38_214_557], 'instructions', compact)).toBeNull();
    const format = numberFormatter([38_214_556, 38_214_557], 'instructions', compact);
    expect(format(38_214_556).text).toBe('38,214,556');
    expect(format(38_214_557).text).toBe('38,214,557');
  });

  it('does the same for KiB', () => {
    const format = numberFormatter([1_024, 1_025], 'bytes', kib);
    expect(format(1_024).text).toBe('1 KiB');
    expect(format(1_025).text).toBe('1.001 KiB');
  });

  it('ignores unknown values and repeats', () => {
    expect(digitsToTellApart([1_000, null, undefined, 1_000, Number.NaN], 'instructions', compact)).toBe(1);
    expect(digitsToTellApart([], 'instructions', compact)).toBe(1);
  });

  it('gives the exact value and the copied form alongside', () => {
    const shown = numberFormatter([38_214_556], 'instructions', compact)(38_214_556);
    expect(shown).toEqual({ text: '38.2M', exact: '38,214,556 instructions', copied: '38,214,556' });
    expect(numberFormatter([80], 'bytes', kib)(80)).toEqual({ text: '0.08 KiB', exact: '80 bytes', copied: '80 B' });
  });
});

describe('words for screen readers', () => {
  it('reads the whole value with its unit, singular for one', () => {
    expect(exactNumber(1_234_567_890, 'instructions', 'en-US')).toBe('1,234,567,890 instructions');
    expect(exactNumber(1, 'entries', 'en-US')).toBe('1 entry');
    expect(exactNumber(1, 'bytes', 'en-US')).toBe('1 byte');
    expect(unitWord('entries', 0)).toBe('entries');
    expect(copiedNumber(1_536, 'bytes', 'en-US')).toBe('1,536 B');
  });
});

describe('percent changes', () => {
  it.each([
    [0, '±0%'],
    [50, '+50%'],
    [-25, '-25%'],
    [12.345, '+12.3%'],
    // Small differences do not disappear.
    [0.04, '+0.04%'],
    [-0.004, '-0.004%'],
    [0.0004, '+<0.001%'],
  ])('%d reads %s', (pct, text) => {
    expect(formatChange(pct)).toBe(text);
  });

  it('has nothing to say about an unknown change', () => {
    expect(formatChange(null)).toBeNull();
    expect(formatChange(Number.NaN)).toBeNull();
  });

  it('rounds plain decimals', () => {
    expect(formatDecimal(72.449)).toBe('72.4');
    expect(formatDecimal(0.054, 2)).toBe('0.05');
  });
});

describe('the reader\'s choice', () => {
  const memory = () => {
    const items = new Map<string, string>();
    return { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), items };
  };

  it('defaults to compact numbers and bytes', () => {
    expect(loadNumberSettings(memory())).toEqual({ compact: true, kib: false });
    expect(loadNumberSettings(null)).toEqual({ compact: true, kib: false });
  });

  it('is kept in this browser', () => {
    const storage = memory();
    saveNumberSettings({ compact: false, kib: true, locale: 'xx' }, storage);
    expect(JSON.parse(storage.items.get(NUMBER_SETTINGS_KEY)!)).toEqual({ compact: false, kib: true });
    expect(loadNumberSettings(storage)).toEqual({ compact: false, kib: true });
  });

  it('ignores damaged values and blocked storage', () => {
    const storage = memory();
    storage.setItem(NUMBER_SETTINGS_KEY, '{nope');
    expect(loadNumberSettings(storage)).toEqual({ compact: true, kib: false });
    storage.setItem(NUMBER_SETTINGS_KEY, JSON.stringify({ compact: 'yes', kib: 1 }));
    expect(loadNumberSettings(storage)).toEqual({ compact: true, kib: false });
    const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
    expect(loadNumberSettings(blocked)).toEqual({ compact: true, kib: false });
    expect(() => saveNumberSettings({ compact: true, kib: true }, blocked)).not.toThrow();
  });
});
