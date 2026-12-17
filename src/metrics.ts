import type { Snapshot, SnapshotFunction } from './api';

export type MetricKey = 'cpu_instructions' | 'read_bytes' | 'write_bytes' | 'read_entries' | 'write_entries';

export const METRIC_KEYS: MetricKey[] = ['cpu_instructions', 'read_bytes', 'write_bytes', 'read_entries', 'write_entries'];

export type ChartPoint = { commit: string } & Record<MetricKey, number | null>;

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

// CPU growth between two snapshots above which the regression card alerts.
const REGRESSION_FACTOR = 1.1;

// Whether any function's CPU grew by more than 10% between the last two snapshots. A function
// that is missing from or repeated in either one has no measurement to compare.
export function hasCpuRegression(snapshots: Snapshot[]): boolean {
  if (snapshots.length < 2) return false;
  const [previous, latest] = snapshots.slice(-2);
  return latest.functions.some(({ name }) => {
    const now = uniqueFunction(latest, name);
    const before = uniqueFunction(previous, name);
    return now !== undefined && before !== undefined && now.cpu_instructions > before.cpu_instructions * REGRESSION_FACTOR;
  });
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
