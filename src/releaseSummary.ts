// A short Markdown text for release notes: what got cheaper and what got dearer between two
// snapshots the user picks. The history does not know about releases, so both ends are chosen.
import type { Snapshot, SnapshotFunction } from './api';
import { METRIC_KEYS, uniqueFunction } from './metrics';
import type { MetricKey } from './metrics';
import { isSafeToStore } from './recentSources';

export const METRIC_NAMES: Record<MetricKey, string> = {
  cpu_instructions: 'CPU instructions',
  read_bytes: 'Read bytes',
  write_bytes: 'Write bytes',
  read_entries: 'All footprint entries',
  write_entries: 'Read-write footprint entries',
};

// Largest rises and largest falls listed per metric.
export const LISTED_PER_DIRECTION = 3;

const integer = new Intl.NumberFormat('en-US');

export interface MetricChange {
  name: string;
  before: number;
  after: number;
  // null when before is 0.
  pct: number | null;
}

export interface MetricSummary {
  metric: MetricKey;
  rises: MetricChange[];
  falls: MetricChange[];
  // Functions in both snapshots whose value for this metric is known at both ends.
  compared: number;
  // Functions in both snapshots whose value is unknown at one end or both.
  notReported: string[];
}

export interface ReleaseComparison {
  from: Snapshot;
  to: Snapshot;
  // Both snapshots are from the same network; otherwise nothing is compared.
  sameNetwork: boolean;
  metrics: MetricSummary[];
  added: string[];
  removed: string[];
  // In both snapshots by name, but repeated in at least one, so neither entry is its measurement.
  repeated: string[];
}

function valueOf(fn: SnapshotFunction, key: MetricKey): number | null {
  const value = fn[key];
  return typeof value === 'number' ? value : null;
}

const names = (s: Snapshot) => [...new Set(s.functions.map(f => f.name))];

// Larger relative change first; a rise from 0 has no percentage and comes before the others;
// equal changes go by size, then by name, so the order is stable.
function byMagnitude(a: MetricChange, b: MetricChange): number {
  const rel = (c: MetricChange) => (c.pct === null ? Infinity : Math.abs(c.pct));
  return rel(b) - rel(a) || Math.abs(b.after - b.before) - Math.abs(a.after - a.before) || a.name.localeCompare(b.name);
}

export function compareSnapshots(from: Snapshot, to: Snapshot): ReleaseComparison {
  const before = names(from);
  const after = names(to);
  const added = after.filter(n => !before.includes(n));
  const removed = before.filter(n => !after.includes(n));
  const shared = after.filter(n => before.includes(n));
  const repeated = shared.filter(n => !uniqueFunction(from, n) || !uniqueFunction(to, n));
  const sameNetwork = from.network === to.network;

  const metrics = METRIC_KEYS.map(metric => {
    const changes: MetricChange[] = [];
    const notReported: string[] = [];
    let compared = 0;
    for (const name of shared) {
      const a = uniqueFunction(from, name);
      const b = uniqueFunction(to, name);
      if (!a || !b) continue;
      const x = valueOf(a, metric);
      const y = valueOf(b, metric);
      if (x === null || y === null) {
        notReported.push(name);
        continue;
      }
      compared += 1;
      if (x !== y) changes.push({ name, before: x, after: y, pct: x === 0 ? null : ((y - x) / x) * 100 });
    }
    return {
      metric,
      rises: changes.filter(c => c.after > c.before).sort(byMagnitude).slice(0, LISTED_PER_DIRECTION),
      falls: changes.filter(c => c.after < c.before).sort(byMagnitude).slice(0, LISTED_PER_DIRECTION),
      compared,
      notReported,
    };
  });
  return { from, to, sameNetwork, metrics, added, removed, repeated };
}

// A function name inside Markdown text: escaped so it cannot start formatting or a link.
export function escapeName(name: string): string {
  return name.replace(/\r\n|\r|\n/g, ' ').replace(/[\\`*_[\]<>|~&#]/g, '\\$&');
}

const commitOf = (s: Snapshot) => (s.commit_sha ? s.commit_sha.substring(0, 7) : 'an unrecorded commit');
const dateOf = (s: Snapshot) => (s.generated_at ? s.generated_at.substring(0, 10) : 'an unrecorded date');
const list = (items: string[]) => items.map(escapeName).join(', ');

function pctText(c: MetricChange): string {
  if (c.pct === null) return 'from 0';
  const rounded = Math.round(c.pct * 10) / 10;
  return `${rounded > 0 ? '+' : rounded < 0 ? '−' : '±'}${Math.abs(rounded)}%`;
}

const changeText = (c: MetricChange) => `${escapeName(c.name)} ${pctText(c)} (${integer.format(c.before)} → ${integer.format(c.after)})`;

// The data source as it may be written down: without credentials or a token-like query.
export function sourceText(source: string): string {
  if (source === '' || source === 'sample-data') return 'the built-in sample data (example numbers, not measurements)';
  if (isSafeToStore(source)) return `\`${source.replace(/`/g, '')}\``;
  try {
    const url = new URL(source);
    url.username = '';
    url.password = '';
    url.search = '';
    url.hash = '';
    return `\`${url.toString().replace(/`/g, '')}\` (credentials and query removed)`;
  } catch {
    return 'a data source that is not shown';
  }
}

function metricLine(m: MetricSummary): string {
  const label = `**${METRIC_NAMES[m.metric]}:**`;
  const unknown = m.notReported.length > 0 ? ` Not compared, not reported at one end: ${list(m.notReported)}.` : '';
  if (m.compared === 0) return `- ${label} not reported for any function in both snapshots, so nothing is compared.${unknown}`;
  if (m.rises.length === 0 && m.falls.length === 0) {
    return `- ${label} no change in the ${m.compared} function${m.compared === 1 ? '' : 's'} compared.${unknown}`;
  }
  const parts = [
    m.rises.length > 0 ? `dearer: ${m.rises.map(changeText).join('; ')}` : 'nothing dearer',
    m.falls.length > 0 ? `cheaper: ${m.falls.map(changeText).join('; ')}` : 'nothing cheaper',
  ];
  return `- ${label} ${parts.join('. ')}.${unknown}`;
}

// The release-notes text. It names the network and says the values are simulated, and it
// says nothing about a function that cannot be compared beyond naming it.
export function releaseSummary(comparison: ReleaseComparison, source: string): string {
  const { from, to } = comparison;
  const title = `**Contract cost from ${escapeName(commitOf(from))} (${dateOf(from)}) to ${escapeName(commitOf(to))} (${dateOf(to)})**`;
  const simulated = 'Values come from Budget Gate, which simulates each call with the Soroban RPC method `simulateTransaction`; they are not fees paid on chain.';

  if (!comparison.sameNetwork) {
    return [
      title,
      '',
      `The start was measured on ${escapeName(from.network || 'an unrecorded network')} and the end on ${escapeName(to.network || 'an unrecorded network')}. Costs from different networks are not compared, so this summary lists no changes.`,
      '',
      `${simulated} Source: ${sourceText(source)}.`,
    ].join('\n');
  }

  const lines = [
    title,
    '',
    `Network: ${escapeName(from.network || 'not recorded')}. ${simulated} Largest changes per metric, up to ${LISTED_PER_DIRECTION} each way, as a percentage of the start value. Source: ${sourceText(source)}.`,
    '',
    ...comparison.metrics.map(metricLine),
    `- **Added:** ${comparison.added.length > 0 ? list(comparison.added) : 'none'}.`,
    `- **Removed:** ${comparison.removed.length > 0 ? list(comparison.removed) : 'none'}.`,
  ];
  if (comparison.repeated.length > 0) {
    lines.push(`- **Not compared:** ${list(comparison.repeated)}: the name is repeated in one of the two snapshots, so neither entry is that function's measurement.`);
  }
  return lines.join('\n');
}
