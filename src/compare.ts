// Comparing two projects: the latest measurement of each function in two histories, functions
// paired by name or by hand, and warnings when the two were measured under different conditions.
import type { Snapshot, SnapshotHistory } from './api';
import { compareFunctionNames, functionSummaries, METRIC_KEYS } from './metrics';
import type { MetricKey } from './metrics';

export type MetricValues = Record<MetricKey, number | null>;

export interface ProjectFunctions {
  // The latest snapshot the values come from.
  snapshot: Snapshot;
  // Each function in the latest snapshot, by name. Values are null when unknown, including a
  // name that appears more than once in that snapshot (not a measurement of one function).
  functions: Map<string, MetricValues>;
}

// The functions of a history's latest snapshot, with their values.
export function latestFunctions(history: SnapshotHistory): ProjectFunctions | null {
  const snapshot = history.snapshots.at(-1);
  if (!snapshot) return null;
  const functions = new Map<string, MetricValues>();
  for (const summary of functionSummaries(history.snapshots)) {
    if (summary.inLatestSnapshot) functions.set(summary.name, summary.latest.values);
  }
  return { snapshot, functions };
}

export interface ManualPair {
  a: string;
  b: string;
}

export interface FunctionPair {
  a: string;
  b: string;
  how: 'name' | 'hand';
}

export interface Pairing {
  pairs: FunctionPair[];
  // Functions of each project left without a partner, sorted.
  unpairedA: string[];
  unpairedB: string[];
}

// Functions with the same name are paired; the rest can be paired by hand. A hand pair whose
// functions are no longer both there (another source was loaded), or that reuses a function
// already paired by hand, is ignored. Hand pairs come after name pairs, in the order made.
export function pairFunctions(namesA: string[], namesB: string[], manual: ManualPair[]): Pairing {
  const inA = new Set(namesA);
  const inB = new Set(namesB);
  const usedA = new Set<string>();
  const usedB = new Set<string>();
  const handPairs: FunctionPair[] = [];
  for (const { a, b } of manual) {
    if (!inA.has(a) || !inB.has(b) || usedA.has(a) || usedB.has(b)) continue;
    // A function with a namesake on the other side is already paired by name.
    if (inB.has(a) || inA.has(b)) continue;
    usedA.add(a);
    usedB.add(b);
    handPairs.push({ a, b, how: 'hand' });
  }
  const namePairs = [...inA]
    .filter(name => inB.has(name))
    .sort(compareFunctionNames)
    .map(name => ({ a: name, b: name, how: 'name' as const }));
  for (const pair of namePairs) {
    usedA.add(pair.a);
    usedB.add(pair.b);
  }
  return {
    pairs: [...namePairs, ...handPairs],
    unpairedA: [...inA].filter(name => !usedA.has(name)).sort(compareFunctionNames),
    unpairedB: [...inB].filter(name => !usedB.has(name)).sort(compareFunctionNames),
  };
}

// How much more (positive) or less (negative) project B uses than project A, in percent. null
// when either value is unknown, or A is 0 and B is not (no percentage of nothing).
export function percentDifference(a: number | null, b: number | null): number | null {
  if (a === null || b === null) return null;
  if (a === 0) return b === 0 ? 0 : null;
  return ((b - a) / a) * 100;
}

export interface ComparedMetric {
  key: MetricKey;
  a: number | null;
  b: number | null;
  difference: number | null;
}

export function compareValues(a: MetricValues | undefined, b: MetricValues | undefined): ComparedMetric[] {
  return METRIC_KEYS.map(key => {
    const va = a?.[key] ?? null;
    const vb = b?.[key] ?? null;
    return { key, a: va, b: vb, difference: percentDifference(va, vb) };
  });
}

export interface CompareWarning {
  kind: 'network' | 'schema';
  text: string;
}

// Differences in how the two latest snapshots were measured, which make the numbers hard to
// compare. Snapshots do not record the protocol version, so that cannot be checked here.
export function compareWarnings(a: Snapshot, b: Snapshot): CompareWarning[] {
  const warnings: CompareWarning[] = [];
  if (a.network !== b.network) {
    warnings.push({
      kind: 'network',
      text: `Different networks: A was measured on ${a.network || 'an unnamed network'}, B on ${b.network || 'an unnamed network'}. Networks can run different protocol versions and limits, so the same call can cost a different amount.`,
    });
  }
  if (a.schema_version !== b.schema_version) {
    warnings.push({
      kind: 'schema',
      text: `Different snapshot versions: A is schema ${a.schema_version}, B is schema ${b.schema_version}. Values one version does not record show as not reported.`,
    });
  }
  return warnings;
}

// A short name for a data source: owner/repo for GitHub sources, otherwise host and file.
export function sourceLabel(source: string): string {
  if (!source) return 'Sample data';
  const github = /^github:\/\/([^/]+)\/([^/]+)/.exec(source);
  if (github) return `${github[1]}/${github[2]}`;
  try {
    const url = new URL(source);
    if (url.hostname === 'raw.githubusercontent.com') {
      const [owner, repo] = url.pathname.split('/').filter(Boolean);
      if (owner && repo) return `${owner}/${repo}`;
    }
    const file = url.pathname.split('/').filter(Boolean).at(-1);
    return file ? `${url.hostname}/…/${file}` : url.hostname;
  } catch {
    return source;
  }
}
