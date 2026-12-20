import type { Snapshot, SnapshotFunction } from './api';

export type MetricKey = 'cpu_instructions' | 'read_bytes' | 'write_bytes' | 'read_entries' | 'write_entries';

export const METRIC_KEYS: MetricKey[] = ['cpu_instructions', 'read_bytes', 'write_bytes', 'read_entries', 'write_entries'];

export const METRIC_LABELS: Record<MetricKey, string> = {
  cpu_instructions: 'CPU instructions',
  read_bytes: 'Read bytes',
  write_bytes: 'Write bytes',
  read_entries: 'All entries',
  write_entries: 'Read-write entries',
};

export type ChartPoint = { commit: string } & Record<MetricKey, number | null>;

// Sensible ordering for case-sensitive function names: alphabetical and numeric-aware
// (fn2 before fn10), ignoring case first and using the exact spelling to break ties,
// so names that differ only by case stay distinct and in a stable order.
export function compareFunctionNames(a: string, b: string): number {
  const folded = a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
  if (folded !== 0) return folded;
  return a < b ? -1 : a > b ? 1 : 0;
}

function valueOf(fn: SnapshotFunction, key: MetricKey): number | null {
  const value = fn[key];
  return typeof value === 'number' ? value : null;
}

// The snapshot's entry for a function, if it has exactly one. Core before v0.2.3 did not reject
// a fixture that repeated a name, so older snapshots can hold two entries for one name; neither
// is that function's measurement, so the function counts as unmeasured there.
export function uniqueFunction(snapshot: Snapshot, name: string): SnapshotFunction | undefined {
  const matches = snapshot.functions.filter(f => f.name === name);
  return matches.length === 1 ? matches[0] : undefined;
}

function isRepeated(snapshot: Snapshot, name: string): boolean {
  return snapshot.functions.filter(f => f.name === name).length > 1;
}

// A metric's value for one snapshot: the selected function's value, or the sum
// over all functions when selectedFunction is 'all'. null means unknown: the
// function is missing from the snapshot or repeated in it, or a value was not
// reported. A sum is never taken over a partial set of values; repeated entries
// are each a real measurement, so the sum includes them.
export function metricValue(snapshot: Snapshot, selectedFunction: string, key: MetricKey): number | null {
  if (selectedFunction !== 'all') {
    const fn = uniqueFunction(snapshot, selectedFunction);
    return fn ? valueOf(fn, key) : null;
  }
  if (snapshot.functions.length === 0) return null;
  let total = 0;
  for (const fn of snapshot.functions) {
    const value = valueOf(fn, key);
    if (value === null) return null;
    total += value;
  }
  return total;
}

export function toChartPoints(snapshots: Snapshot[], selectedFunction: string): ChartPoint[] {
  return snapshots.map(snapshot => {
    const point: ChartPoint = {
      commit: snapshot.commit_sha.substring(0, 7),
      cpu_instructions: null,
      read_bytes: null,
      write_bytes: null,
      read_entries: null,
      write_entries: null,
    };
    for (const key of METRIC_KEYS) {
      point[key] = metricValue(snapshot, selectedFunction, key);
    }
    return point;
  });
}

// One function's measurement in one snapshot, for the drill-down tables.
export interface FunctionRow {
  commit: string;
  generatedAt: string;
  // false when the snapshot does not contain the function exactly once; values are then all null.
  present: boolean;
  // true when the snapshot contains more than one entry with the function's name.
  repeated: boolean;
  values: Record<MetricKey, number | null>;
  // Percent change of each metric since the function's previous measurement; null when there
  // is none, either value is unknown, or the previous value was 0.
  changePct: Record<MetricKey, number | null>;
  // core's pct_of_network_cap; null when the snapshot predates core reading network caps (0).
  pctOfNetworkCap: number | null;
}

function emptyMetrics(): Record<MetricKey, number | null> {
  return { cpu_instructions: null, read_bytes: null, write_bytes: null, read_entries: null, write_entries: null };
}

// The function's row for every snapshot, oldest first. Changes are taken against the last
// snapshot that contained the function, so a gap in the history does not hide a jump.
export function functionHistory(snapshots: Snapshot[], name: string): FunctionRow[] {
  let previous: Record<MetricKey, number | null> | null = null;
  return snapshots.map(snapshot => {
    const fn = uniqueFunction(snapshot, name);
    const row: FunctionRow = {
      commit: snapshot.commit_sha.substring(0, 7),
      generatedAt: snapshot.generated_at,
      present: fn !== undefined,
      repeated: isRepeated(snapshot, name),
      values: emptyMetrics(),
      changePct: emptyMetrics(),
      pctOfNetworkCap: null,
    };
    if (!fn) return row;
    for (const key of METRIC_KEYS) {
      const value = valueOf(fn, key);
      const before = previous ? previous[key] : null;
      row.values[key] = value;
      row.changePct[key] = value !== null && before !== null && before !== 0 ? ((value - before) / before) * 100 : null;
    }
    row.pctOfNetworkCap = fn.pct_of_network_cap > 0 ? fn.pct_of_network_cap : null;
    previous = row.values;
    return row;
  });
}

// Percentage growth between two snapshots above which the regression card alerts (matches core's --max-delta-pct default).
const REGRESSION_MAX_DELTA_PCT = 10;

export interface RegressionSummary {
  hasRegression: boolean;
  affectedFunctions: number;
  affectedMetrics: MetricKey[];
  // Whether at least two snapshots exist to compare.
  comparable: boolean;
}

function isMetricRegression(before: number | null, now: number | null): boolean {
  if (before === null || now === null) return false;
  if (before > 0) {
    return ((now - before) / before) * 100 > REGRESSION_MAX_DELTA_PCT;
  }
  return before === 0 && now > 0;
}

// Checks all five metrics between the last two snapshots using core's default rule:
// a rise above 10%, or any rise from 0. Missing, repeated, or null values are unknown
// and never count as a pass or a regression.
export function detectRegressions(snapshots: Snapshot[]): RegressionSummary {
  if (snapshots.length < 2) {
    return { hasRegression: false, affectedFunctions: 0, affectedMetrics: [], comparable: false };
  }
  const [previous, latest] = snapshots.slice(-2);
  let affectedFunctions = 0;
  const affectedMetricSet = new Set<MetricKey>();

  for (const { name } of latest.functions) {
    const nowFn = uniqueFunction(latest, name);
    const beforeFn = uniqueFunction(previous, name);
    if (!nowFn || !beforeFn) continue;

    let fnRegressed = false;
    for (const key of METRIC_KEYS) {
      if (isMetricRegression(valueOf(beforeFn, key), valueOf(nowFn, key))) {
        fnRegressed = true;
        affectedMetricSet.add(key);
      }
    }
    if (fnRegressed) affectedFunctions += 1;
  }

  return {
    hasRegression: affectedFunctions > 0,
    affectedFunctions,
    affectedMetrics: METRIC_KEYS.filter(key => affectedMetricSet.has(key)),
    comparable: true,
  };
}

export interface NetworkSummary {
  network: string;
  count: number;
  lastGeneratedAt: string;
}

export function snapshotNetwork(snapshot: Snapshot): string {
  return snapshot.network || 'unknown';
}

// Summarizes distinct networks in a history, preserving order of first appearance,
// with each network's snapshot count and the timestamp of its latest snapshot.
export function summarizeNetworks(snapshots: Snapshot[]): NetworkSummary[] {
  const byNetwork = new Map<string, NetworkSummary>();
  for (const snapshot of snapshots) {
    const network = snapshotNetwork(snapshot);
    const existing = byNetwork.get(network);
    if (existing) {
      existing.count += 1;
      existing.lastGeneratedAt = snapshot.generated_at;
    } else {
      byNetwork.set(network, {
        network,
        count: 1,
        lastGeneratedAt: snapshot.generated_at,
      });
    }
  }
  return Array.from(byNetwork.values());
}

// One row per function in the history: its latest measurement, and whether the latest
// snapshot still contains it. Functions in the latest snapshot come first, in its order.
export interface FunctionSummary {
  name: string;
  latest: FunctionRow;
  inLatestSnapshot: boolean;
}

export function functionSummaries(snapshots: Snapshot[]): FunctionSummary[] {
  if (snapshots.length === 0) return [];
  const names: string[] = [];
  for (const snapshot of [...snapshots].reverse()) {
    for (const fn of snapshot.functions) {
      if (!names.includes(fn.name)) names.push(fn.name);
    }
  }
  const latestNames = new Set(snapshots[snapshots.length - 1].functions.map(f => f.name));
  return names.map(name => {
    // A function whose name was repeated in every snapshot that has it shows its latest repeated row.
    const rows = functionHistory(snapshots, name).filter(r => r.present || r.repeated);
    const measured = rows.filter(r => r.present);
    const latest = measured.length > 0 ? measured[measured.length - 1] : rows[rows.length - 1];
    return { name, latest, inLatestSnapshot: latestNames.has(name) };
  });
}

export type MoverPeriod = 'last' | 'last10' | 'all';

export interface FunctionMover {
  name: string;
  before: number;
  after: number;
  delta: number;
  pctChange: number | null;
}

export interface TopMoversResult {
  rises: FunctionMover[];
  falls: FunctionMover[];
  excludedCount: number;
}

/**
 * Computes the largest rises and falls for a metric over the chosen period.
 * Functions without a comparable earlier value (or missing from the latest snapshot)
 * are excluded and counted in `excludedCount`.
 */
export function topMovers(
  snapshots: Snapshot[],
  metric: MetricKey,
  period: MoverPeriod,
  limit = 5
): TopMoversResult {
  const allNames = new Set<string>();
  for (const s of snapshots) {
    for (const f of s.functions) allNames.add(f.name);
  }
  if (snapshots.length < 2) {
    return { rises: [], falls: [], excludedCount: allNames.size };
  }

  const window = period === 'last' ? snapshots.slice(-2) : period === 'last10' ? snapshots.slice(-10) : snapshots;
  const latest = window[window.length - 1];
  const earlier = window.slice(0, -1);

  const comparables: FunctionMover[] = [];
  let excludedCount = 0;

  for (const name of allNames) {
    const afterFn = uniqueFunction(latest, name);
    const after = afterFn ? valueOf(afterFn, metric) : null;
    if (after === null) {
      excludedCount++;
      continue;
    }

    let before: number | null = null;
    for (const s of earlier) {
      const fn = uniqueFunction(s, name);
      const val = fn ? valueOf(fn, metric) : null;
      if (val !== null) {
        before = val;
        break;
      }
    }

    if (before === null) {
      excludedCount++;
      continue;
    }

    const delta = after - before;
    const pctChange = before !== 0 ? (delta / before) * 100 : null;
    comparables.push({ name, before, after, delta, pctChange });
  }

  const rises = comparables
    .filter(m => m.delta > 0)
    .sort((a, b) => b.delta - a.delta || a.name.localeCompare(b.name))
    .slice(0, limit);

  const falls = comparables
    .filter(m => m.delta < 0)
    .sort((a, b) => a.delta - b.delta || a.name.localeCompare(b.name))
    .slice(0, limit);

  return { rises, falls, excludedCount };
}

export interface PossibleRename {
  from: string;
  to: string;
  fixtureId: string;
}

export interface FunctionChangeEvent {
  commit: string;
  generatedAt: string;
  added: string[];
  removed: string[];
  renames: PossibleRename[];
}

function uniqueNamesWithFixture(snapshot: Snapshot): Map<string, string> {
  const map = new Map<string, string>();
  for (const fn of snapshot.functions) {
    if (!map.has(fn.name)) map.set(fn.name, fn.fixture_id);
  }
  return map;
}

function groupByFixture(names: string[], fixtureOf: Map<string, string>): Map<string, string[]> {
  const grouped = new Map<string, string[]>();
  for (const name of names) {
    const fixtureId = fixtureOf.get(name) ?? '';
    if (!fixtureId) continue;
    const list = grouped.get(fixtureId) ?? [];
    list.push(name);
    grouped.set(fixtureId, list);
  }
  return grouped;
}

/**
 * Lists each commit (after the first snapshot) where the set of functions changed,
 * including possible renames when one removed and one added function share a fixture_id.
 */
export function functionChanges(snapshots: Snapshot[]): FunctionChangeEvent[] {
  if (snapshots.length < 2) return [];

  const events: FunctionChangeEvent[] = [];
  for (let i = 1; i < snapshots.length; i++) {
    const prev = snapshots[i - 1];
    const curr = snapshots[i];
    const prevMap = uniqueNamesWithFixture(prev);
    const currMap = uniqueNamesWithFixture(curr);

    const added = Array.from(currMap.keys()).filter(name => !prevMap.has(name));
    const removed = Array.from(prevMap.keys()).filter(name => !currMap.has(name));

    if (added.length === 0 && removed.length === 0) continue;

    const removedByFixture = groupByFixture(removed, prevMap);
    const addedByFixture = groupByFixture(added, currMap);
    const renames: PossibleRename[] = [];

    for (const [fixtureId, removedNames] of removedByFixture) {
      const addedNames = addedByFixture.get(fixtureId);
      if (removedNames.length === 1 && addedNames && addedNames.length === 1) {
        renames.push({ from: removedNames[0], to: addedNames[0], fixtureId });
      }
    }

    events.push({
      commit: curr.commit_sha.substring(0, 7),
      generatedAt: curr.generated_at,
      added,
      removed,
      renames,
    });
  }

  return events;
}

// Separators a project may use between a contract name and a function name. A snapshot
// has no contract field, so grouping by the text before the first separator is only an
// inference from the name and must stay a display choice.
export type FunctionGroupSeparator = '_' | '.' | '/' | '::';

export interface LargestFunctionChange {
  functionName: string;
  metric: MetricKey;
  changePct: number;
}

export interface FunctionGroup {
  name: string;
  summaries: FunctionSummary[];
  // The largest known percentage change in the group, by absolute value; null when no
  // function in the group has a known change. Unknown changes never count as 0.
  largestChange: LargestFunctionChange | null;
}

export interface GroupedFunctionSummaries {
  groups: FunctionGroup[];
  ungrouped: FunctionSummary[];
}

export function groupFunctionSummaries(
  summaries: FunctionSummary[],
  separator: FunctionGroupSeparator,
): GroupedFunctionSummaries {
  const byGroup = new Map<string, FunctionSummary[]>();
  const ungrouped: FunctionSummary[] = [];

  for (const summary of summaries) {
    const index = summary.name.indexOf(separator);
    if (index <= 0 || index + separator.length >= summary.name.length) {
      ungrouped.push(summary);
      continue;
    }
    const groupName = summary.name.slice(0, index);
    const group = byGroup.get(groupName);
    if (group) group.push(summary);
    else byGroup.set(groupName, [summary]);
  }

  const byFunctionName = (a: FunctionSummary, b: FunctionSummary) => compareFunctionNames(a.name, b.name);
  const groups = [...byGroup.entries()]
    .sort(([a], [b]) => compareFunctionNames(a, b))
    .map(([name, groupSummaries]) => {
      const sorted = [...groupSummaries].sort(byFunctionName);
      let largestChange: LargestFunctionChange | null = null;
      for (const summary of sorted) {
        for (const metric of METRIC_KEYS) {
          const changePct = summary.latest.changePct[metric];
          if (changePct === null) continue;
          if (!largestChange || Math.abs(changePct) > Math.abs(largestChange.changePct)) {
            largestChange = { functionName: summary.name, metric, changePct };
          }
        }
      }
      return { name, summaries: sorted, largestChange };
    });

  return { groups, ungrouped: [...ungrouped].sort(byFunctionName) };
}

// Chart rows keyed by series: `commit` is the x-axis label, every other key one series.
export type SeriesRow = { commit: string; [series: string]: string | number | null };

// The most functions one comparison draws; more lines than this stop being readable.
export const MAX_COMPARED = 5;

// Series keys carry a prefix so a function called `commit` cannot overwrite the x-axis label.
export function functionKey(name: string): string {
  return `fn:${name}`;
}

// One row per snapshot with the metric for each named function, as metricValue gives it for that
// function alone, so a gap in one function's history stays a gap.
export function comparisonRows(snapshots: Snapshot[], names: string[], key: MetricKey): SeriesRow[] {
  return snapshots.map(snapshot => {
    const row: SeriesRow = { commit: snapshot.commit_sha.substring(0, 7) };
    for (const name of names) row[functionKey(name)] = metricValue(snapshot, name, key);
    return row;
  });
}

// The largest functions a stack names on its own; the rest are grouped as 'other'.
export const STACK_NAMED = 5;
export const OTHER_KEY = 'other';

export interface StackPart {
  key: string;
  label: string;
  // The functions the part adds up: one, or several for 'other'.
  members: string[];
}

export interface StackedSeries {
  parts: StackPart[];
  rows: SeriesRow[];
  // The functions that are grouped as 'other' unless the group is opened; empty when none are.
  grouped: string[];
}

// Each function's part of metricValue(snapshot, 'all', key). A snapshot whose total is unknown is a
// gap for every part, so the stack never shows a partial total; a function absent from a snapshot
// has no part there. Parts are ordered by their sum over the history, largest first, so the order is
// the same at every commit. Grouping one function alone as 'other' would hide it for nothing.
export function stackedSeries(snapshots: Snapshot[], key: MetricKey, openOther: boolean): StackedSeries {
  const sums = new Map<string, number>();
  const known = snapshots.map(snapshot => metricValue(snapshot, 'all', key) !== null);
  snapshots.forEach((snapshot, i) => {
    if (!known[i]) return;
    // A known total means every value in the snapshot is a number.
    for (const fn of snapshot.functions) sums.set(fn.name, (sums.get(fn.name) ?? 0) + (valueOf(fn, key) ?? 0));
  });
  const ranked = [...sums.keys()].sort((a, b) => (sums.get(b) ?? 0) - (sums.get(a) ?? 0) || a.localeCompare(b));
  const grouped = ranked.length > STACK_NAMED + 1 ? ranked.slice(STACK_NAMED) : [];
  const named = openOther || grouped.length === 0 ? ranked : ranked.slice(0, STACK_NAMED);

  const parts: StackPart[] = named.map(name => ({ key: functionKey(name), label: name, members: [name] }));
  if (!openOther && grouped.length > 0) parts.push({ key: OTHER_KEY, label: `other (${grouped.length})`, members: grouped });

  const rows = snapshots.map((snapshot, i) => {
    const row: SeriesRow = { commit: snapshot.commit_sha.substring(0, 7) };
    for (const part of parts) {
      // Repeated names are each in the total, so their part adds every entry with the name.
      const entries = known[i] ? snapshot.functions.filter(fn => part.members.includes(fn.name)) : [];
      row[part.key] = entries.length > 0 ? entries.reduce((total, fn) => total + (valueOf(fn, key) ?? 0), 0) : null;
    }
    return row;
  });
  return { parts, rows, grouped };
}

// Where a series' percentage change is measured from in the relative view.
export type RelativeBase =
  // The first known, non-zero value. shifted: it is not in the first point given.
  | { status: 'ok'; commit: string; shifted: boolean }
  // Known values, but every one is 0, so a change cannot be expressed as a percentage.
  | { status: 'zero' }
  // No known value at all.
  | { status: 'unreported' };

// Each series in keys as percent change since its first known, non-zero value in points. Points
// before that value, and unknown values, stay null: an unknown value never becomes 0%.
export function toRelativePoints(points: SeriesRow[], keys: readonly string[]): { points: SeriesRow[]; bases: Record<string, RelativeBase> } {
  const relative = points.map(point => ({ ...point }));
  const bases: Record<string, RelativeBase> = {};
  for (const key of keys) {
    const index = points.findIndex(point => typeof point[key] === 'number' && point[key] !== 0);
    if (index === -1) {
      bases[key] = { status: points.some(point => typeof point[key] === 'number') ? 'zero' : 'unreported' };
      relative.forEach(point => { point[key] = null; });
      continue;
    }
    const base = points[index][key] as number;
    bases[key] = { status: 'ok', commit: points[index].commit, shifted: index > 0 };
    relative.forEach((point, i) => {
      const value = points[i][key];
      point[key] = i < index || typeof value !== 'number' ? null : ((value - base) / base) * 100;
    });
  }
  return { points: relative, bases };
}

// Everything recorded for one snapshot, for the details panel: its metadata and each function's
// row, with changes against the function's previous measurement as in functionHistory.
export interface SnapshotDetail {
  commit: string;
  generatedAt: string;
  network: string;
  schemaVersion: string;
  functions: { name: string; row: FunctionRow }[];
}

export function snapshotDetail(snapshots: Snapshot[], index: number): SnapshotDetail | null {
  const snapshot = snapshots[index];
  if (!snapshot) return null;
  const names = [...new Set(snapshot.functions.map(f => f.name))];
  return {
    commit: snapshot.commit_sha,
    generatedAt: snapshot.generated_at,
    network: snapshot.network,
    schemaVersion: snapshot.schema_version,
    functions: names.map(name => ({ name, row: functionHistory(snapshots, name)[index] })),
  };
}
