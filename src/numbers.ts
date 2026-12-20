// Every number on the page goes through this module, so a value reads the same in the charts,
// tables, alerts and lists. Numbers can be compact (38.2M) or exact (38,214,556), bytes can be
// shown in KiB, and when two values side by side would look the same, more digits are shown.
import type { MetricKey } from './metrics';

export type Unit = 'instructions' | 'bytes' | 'entries';

export const METRIC_UNITS: Record<MetricKey, Unit> = {
  cpu_instructions: 'instructions',
  read_bytes: 'bytes',
  write_bytes: 'bytes',
  read_entries: 'entries',
  write_entries: 'entries',
};

export interface NumberSettings {
  // 38.2M instead of 38,214,556.
  compact: boolean;
  // Bytes in KiB (1 KiB = 1,024 bytes) instead of bytes.
  kib: boolean;
  // Left out on the page, so the browser's language is used; tests set it.
  locale?: string;
}

export const DEFAULT_NUMBER_SETTINGS: NumberSettings = { compact: true, kib: false };
export const NUMBER_SETTINGS_KEY = 'budgetgate.numberDisplay.v1';
export const KIB = 1024;

// The most digits added to tell two values apart before falling back to the exact number.
const MAX_DIGITS = 4;

const UNIT_WORDS: Record<Unit, [string, string]> = {
  instructions: ['instruction', 'instructions'],
  bytes: ['byte', 'bytes'],
  entries: ['entry', 'entries'],
};

export function unitWord(unit: Unit, value: number): string {
  return UNIT_WORDS[unit][Math.abs(value) === 1 ? 0 : 1];
}

const full = (value: number, locale?: string) => new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(value);

// The whole value with its unit, for screen readers and tooltips: "38,214,556 instructions".
export function exactNumber(value: number, unit: Unit, locale?: string): string {
  return `${full(value, locale)} ${unitWord(unit, value)}`;
}

// The whole value as it is copied: the number, with "B" for bytes.
export function copiedNumber(value: number, unit: Unit, locale?: string): string {
  return unit === 'bytes' ? `${full(value, locale)} B` : full(value, locale);
}

// The value as shown, with `digits` digits after the point in compact numbers and KiB. Bytes
// always carry their unit; instructions and entries are named by their column or axis.
export function shortNumber(value: number, unit: Unit, settings: NumberSettings, digits = 1): string {
  if (unit === 'bytes' && settings.kib) {
    const kib = value / KIB;
    let text = new Intl.NumberFormat(settings.locale, { maximumFractionDigits: digits + 1 }).format(kib);
    // A few bytes would round to 0 KiB: show enough digits to keep it.
    if (value !== 0 && Number(kib.toFixed(digits + 1)) === 0) {
      text = new Intl.NumberFormat(settings.locale, { maximumSignificantDigits: 2 }).format(kib);
    }
    return `${text} KiB`;
  }
  // Bytes are shortened by showing them in KiB, not as "204.8K B".
  if (unit === 'bytes') return `${full(value, settings.locale)} B`;
  return settings.compact
    ? new Intl.NumberFormat(settings.locale, { notation: 'compact', maximumFractionDigits: digits }).format(value)
    : full(value, settings.locale);
}

// How many digits a set of values shown together needs so that different values never look
// the same; null when even the most digits are not enough, so the exact numbers should be shown.
export function digitsToTellApart(values: (number | null | undefined)[], unit: Unit, settings: NumberSettings): number | null {
  const distinct = [...new Set(values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v)))];
  for (let digits = 1; digits <= MAX_DIGITS; digits++) {
    const texts = new Set(distinct.map(v => shortNumber(v, unit, settings, digits)));
    if (texts.size === distinct.length) return digits;
  }
  return null;
}

export interface ShownNumber {
  text: string;
  exact: string;
  copied: string;
}

// A formatter for values shown side by side (a table column, an alert's values), so that
// different values always look different.
export function numberFormatter(values: (number | null | undefined)[], unit: Unit, settings: NumberSettings): (value: number) => ShownNumber {
  const digits = digitsToTellApart(values, unit, settings);
  const shown = digits === null ? { ...settings, compact: false, kib: false } : settings;
  return value => ({
    text: shortNumber(value, unit, shown, digits ?? 1),
    exact: exactNumber(value, unit, settings.locale),
    copied: copiedNumber(value, unit, settings.locale),
  });
}

const signOf = (n: number) => (n > 0 ? '+' : n < 0 ? '-' : '');

// A percent change: one decimal, more when a real change would round to 0, so a small
// difference never reads as "±0%".
export function formatChange(pct: number | null): string | null {
  if (pct === null || !Number.isFinite(pct)) return null;
  if (pct === 0) return '±0%';
  for (let digits = 1; digits <= 3; digits++) {
    const factor = 10 ** digits;
    const rounded = Math.round(Math.abs(pct) * factor) / factor;
    if (rounded !== 0) return `${signOf(pct)}${rounded}%`;
  }
  return `${signOf(pct)}<0.001%`;
}

// A plain decimal, such as a share of the network cap or a slope in points.
export function formatDecimal(value: number, digits = 1): string {
  return String(Math.round(value * 10 ** digits) / 10 ** digits);
}

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function browserStorage(): StorageLike | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function loadNumberSettings(storage: StorageLike | null = browserStorage()): NumberSettings {
  try {
    const saved: unknown = JSON.parse(storage?.getItem(NUMBER_SETTINGS_KEY) ?? 'null');
    if (saved && typeof saved === 'object') {
      const { compact, kib } = saved as Record<string, unknown>;
      return {
        compact: typeof compact === 'boolean' ? compact : DEFAULT_NUMBER_SETTINGS.compact,
        kib: typeof kib === 'boolean' ? kib : DEFAULT_NUMBER_SETTINGS.kib,
      };
    }
  } catch {
    // Unreadable storage or a damaged value: use the default.
  }
  return { ...DEFAULT_NUMBER_SETTINGS };
}

export function saveNumberSettings(settings: NumberSettings, storage: StorageLike | null = browserStorage()): void {
  try {
    storage?.setItem(NUMBER_SETTINGS_KEY, JSON.stringify({ compact: settings.compact, kib: settings.kib }));
  } catch {
    // Storage full or blocked: the choice lasts until the page is closed.
  }
}
