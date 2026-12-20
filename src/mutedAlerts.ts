// Trend alerts muted on this page, kept only in this browser's localStorage, per data source.
// A source whose address looks like it carries a token is never written to storage.
import { isSafeToStore } from './recentSources';
import type { Trend } from './trends';

export const MUTED_ALERTS_KEY = 'budgetgate.mutedAlerts.v1';
// The source key the page uses for its built-in sample data.
export const SAMPLE_SOURCE = 'sample-data';

// 'until-change': back as soon as the alert's value differs from the muted one.
// 'always': back only when the value gets worse.
export type MuteMode = 'until-change' | 'always';

export interface Mute {
  mode: MuteMode;
  // The alert's value when it was muted (see alertValue).
  value: number;
}

// By alert id (see alertId).
export type Mutes = Record<string, Mute>;

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function browserStorage(): StorageLike | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

// One id per alert: kind, metric and function. The name comes last, so it may contain ':'.
export function alertId(trend: Trend): string {
  return trend.kind === 'cap' ? `cap::${trend.name}` : `creep:${trend.metric}:${trend.name}`;
}

// What the alert measures now: the latest share of the network cap, or the latest value of
// the metric that crept up. For both, a higher value is worse.
export function alertValue(trend: Trend): number {
  return trend.kind === 'cap' ? trend.recent[trend.recent.length - 1] : trend.values[trend.values.length - 1];
}

// Whether a stored mute still hides the alert. 'expired' means the alert is back.
export function muteStatus(trend: Trend, mute: Mute | undefined): 'none' | 'muted' | 'expired' {
  if (!mute) return 'none';
  const value = alertValue(trend);
  if (value > mute.value) return 'expired';
  if (mute.mode === 'until-change' && value !== mute.value) return 'expired';
  return 'muted';
}

// The sample data, or a URL that may be stored (no credentials or token-like query).
export function canStoreMutes(source: string): boolean {
  return source === SAMPLE_SOURCE || isSafeToStore(source);
}

function isMute(value: unknown): value is Mute {
  if (typeof value !== 'object' || value === null) return false;
  const { mode, value: n } = value as Record<string, unknown>;
  return (mode === 'until-change' || mode === 'always') && typeof n === 'number' && Number.isFinite(n);
}

function readAll(storage: StorageLike): Record<string, Mutes> {
  try {
    const raw = storage.getItem(MUTED_ALERTS_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    const all: Record<string, Mutes> = {};
    for (const [source, mutes] of Object.entries(parsed)) {
      if (!canStoreMutes(source) || typeof mutes !== 'object' || mutes === null || Array.isArray(mutes)) continue;
      const valid: Mutes = {};
      for (const [id, mute] of Object.entries(mutes)) if (isMute(mute)) valid[id] = { mode: mute.mode, value: mute.value };
      if (Object.keys(valid).length > 0) all[source] = valid;
    }
    return all;
  } catch {
    return {};
  }
}

export function loadMutes(source: string, storage: StorageLike | null = browserStorage()): Mutes {
  if (!storage || !canStoreMutes(source)) return {};
  return readAll(storage)[source] ?? {};
}

// Replaces one source's mutes and leaves the other sources' alone.
export function saveMutes(source: string, mutes: Mutes, storage: StorageLike | null = browserStorage()): void {
  if (!storage || !canStoreMutes(source)) return;
  try {
    const all = readAll(storage);
    if (Object.keys(mutes).length === 0) delete all[source];
    else all[source] = mutes;
    if (Object.keys(all).length === 0) storage.removeItem(MUTED_ALERTS_KEY);
    else storage.setItem(MUTED_ALERTS_KEY, JSON.stringify(all));
  } catch {
    // Storage can be blocked or full; the mute still holds for this visit.
  }
}
