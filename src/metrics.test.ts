import { describe, it, expect } from 'vitest';
import type { Snapshot, SnapshotFunction } from './api';
import { detectRegressions, functionHistory, functionSummaries, metricValue, summarizeNetworks, toChartPoints } from './metrics';
import type { FunctionRow, MetricKey } from './metrics';

function fn(name: string, overrides: Partial<SnapshotFunction> = {}): SnapshotFunction {
  return {
    name,
    fixture_id: `${name}_fixture`,
    cpu_instructions: 100,
    memory_bytes: null,
    read_bytes: 40,
    write_bytes: 20,
    read_entries: 3,
    write_entries: 1,
    pct_of_network_cap: 0,
    ...overrides,
  };
}

function snapshot(functions: SnapshotFunction[]): Snapshot {
  return {
    schema_version: '2.0',
    network: 'testnet',
    generated_at: '2026-10-27T12:00:00Z',
    commit_sha: 'abcdef0123',
    functions,
  };
}

describe('metricValue', () => {
  const cases: { name: string; snap: Snapshot; selected: string; key: MetricKey; want: number | null }[] = [
    { name: 'sums all functions', snap: snapshot([fn('mint'), fn('burn', { cpu_instructions: 250 })]), selected: 'all', key: 'cpu_instructions', want: 350 },
    { name: 'sums entry counts', snap: snapshot([fn('mint'), fn('burn', { read_entries: 6 })]), selected: 'all', key: 'read_entries', want: 9 },
    { name: 'returns the selected function', snap: snapshot([fn('mint'), fn('burn', { write_bytes: 380 })]), selected: 'burn', key: 'write_bytes', want: 380 },
    { name: 'is null when the selected function is missing', snap: snapshot([fn('mint')]), selected: 'burn', key: 'cpu_instructions', want: null },
    { name: 'is null for a snapshot with no functions', snap: snapshot([]), selected: 'all', key: 'cpu_instructions', want: null },
    { name: 'is null when an entry count is null', snap: snapshot([fn('mint', { write_entries: null })]), selected: 'mint', key: 'write_entries', want: null },
    { name: 'is null when an entry count is absent (schema 1.0)', snap: snapshot([fn('mint', { read_entries: undefined })]), selected: 'mint', key: 'read_entries', want: null },
    { name: 'does not sum a partial set', snap: snapshot([fn('mint'), fn('burn', { read_entries: null })]), selected: 'all', key: 'read_entries', want: null },
    { name: 'keeps a real zero', snap: snapshot([fn('mint', { write_bytes: 0 })]), selected: 'mint', key: 'write_bytes', want: 0 },
    { name: 'is null when the selected name is repeated', snap: snapshot([fn('mint'), fn('mint', { cpu_instructions: 900 })]), selected: 'mint', key: 'cpu_instructions', want: null },
    { name: 'sums repeated entries into the total', snap: snapshot([fn('mint'), fn('mint', { cpu_instructions: 900 })]), selected: 'all', key: 'cpu_instructions', want: 1000 },
  ];

  it.each(cases)('$name', ({ snap, selected, key, want }) => {
    expect(metricValue(snap, selected, key)).toBe(want);
  });
});

describe('toChartPoints', () => {
  it('builds one point per snapshot with a short commit label', () => {
    const points = toChartPoints([snapshot([fn('mint')])], 'all');
    expect(points).toEqual([
      { commit: 'abcdef0', cpu_instructions: 100, read_bytes: 40, write_bytes: 20, read_entries: 3, write_entries: 1 },
    ]);
  });
});

function snapshotAt(commit: string, functions: SnapshotFunction[]): Snapshot {
  return { ...snapshot(functions), commit_sha: commit };
}

describe('functionHistory', () => {
  it('gives one row per snapshot with values and changes since the previous measurement', () => {
    const rows = functionHistory([
      snapshotAt('aaaaaaa111', [fn('bump', { cpu_instructions: 291573, write_bytes: 80, read_entries: 3, write_entries: 1, pct_of_network_cap: 0.75 })]),
      snapshotAt('bbbbbbb222', [fn('bump', { cpu_instructions: 449005, write_bytes: 380, read_entries: 6, write_entries: 4, pct_of_network_cap: 1.5 })]),
    ], 'bump');

    expect(rows.map(r => r.commit)).toEqual(['aaaaaaa', 'bbbbbbb']);
    expect(rows[0].changePct.cpu_instructions).toBeNull();
    expect(rows[1].values.cpu_instructions).toBe(449005);
    expect(rows[1].changePct.cpu_instructions).toBeCloseTo(53.99, 2);
    expect(rows[1].changePct.write_bytes).toBe(375);
    expect(rows[1].changePct.read_entries).toBe(100);
    expect(rows[1].changePct.read_bytes).toBe(0);
    expect(rows[1].pctOfNetworkCap).toBe(1.5);
  });

  const cases: { name: string; snaps: Snapshot[]; want: Partial<FunctionRow>[] }[] = [
    {
      name: 'marks snapshots without the function and compares across the gap',
      snaps: [snapshot([fn('mint', { cpu_instructions: 100 })]), snapshot([fn('burn')]), snapshot([fn('mint', { cpu_instructions: 150 })])],
      want: [{ present: true, repeated: false }, { present: false, repeated: false, pctOfNetworkCap: null }, { present: true, repeated: false }],
    },
    {
      name: 'marks a repeated name as repeated, not measured, and compares across it',
      snaps: [snapshot([fn('mint', { cpu_instructions: 100 })]), snapshot([fn('mint'), fn('mint', { cpu_instructions: 900 })]), snapshot([fn('mint', { cpu_instructions: 150 })])],
      want: [
        { present: true, repeated: false },
        { present: false, repeated: true, values: { cpu_instructions: null, read_bytes: null, write_bytes: null, read_entries: null, write_entries: null } },
        { present: true, repeated: false, changePct: { cpu_instructions: 50, read_bytes: 0, write_bytes: 0, read_entries: 0, write_entries: 0 } },
      ],
    },
    {
      name: 'treats a pct_of_network_cap of 0 as not recorded',
      snaps: [snapshot([fn('mint', { pct_of_network_cap: 0 })])],
      want: [{ present: true, pctOfNetworkCap: null }],
    },
  ];

  it.each(cases)('$name', ({ snaps, want }) => {
    const rows = functionHistory(snaps, 'mint');
    expect(rows).toHaveLength(want.length);
    rows.forEach((row, i) => expect(row).toMatchObject(want[i]));
  });

  it('compares across a gap to the last snapshot that had the function', () => {
    const rows = functionHistory([
      snapshot([fn('mint', { cpu_instructions: 100 })]),
      snapshot([]),
      snapshot([fn('mint', { cpu_instructions: 150 })]),
    ], 'mint');
    expect(rows[1].values.cpu_instructions).toBeNull();
    expect(rows[2].changePct.cpu_instructions).toBe(50);
  });

  it('has no change from 0 and none for an unknown value', () => {
    const rows = functionHistory([
      snapshot([fn('mint', { write_bytes: 0, read_entries: undefined })]),
      snapshot([fn('mint', { write_bytes: 80, read_entries: 3 })]),
    ], 'mint');
    expect(rows[1].changePct.write_bytes).toBeNull();
    expect(rows[1].changePct.read_entries).toBeNull();
  });
});

describe('detectRegressions', () => {
  const cpu = (value: number, name = 'mint') => fn(name, { cpu_instructions: value });

  const cases: { name: string; snapshots: SnapshotFunction[][]; want: { hasRegression: boolean; affectedFunctions: number; affectedMetrics: MetricKey[]; comparable: boolean } }[] = [
    { name: 'no snapshots', snapshots: [], want: { hasRegression: false, affectedFunctions: 0, affectedMetrics: [], comparable: false } },
    { name: 'one snapshot', snapshots: [[cpu(100)]], want: { hasRegression: false, affectedFunctions: 0, affectedMetrics: [], comparable: false } },
    { name: 'a CPU rise above 10%', snapshots: [[cpu(100)], [cpu(111)]], want: { hasRegression: true, affectedFunctions: 1, affectedMetrics: ['cpu_instructions'], comparable: true } },
    { name: 'a rise of exactly 10%', snapshots: [[cpu(100)], [cpu(110)]], want: { hasRegression: false, affectedFunctions: 0, affectedMetrics: [], comparable: true } },
    { name: 'a fall', snapshots: [[cpu(100)], [cpu(50)]], want: { hasRegression: false, affectedFunctions: 0, affectedMetrics: [], comparable: true } },
    { name: 'a write_bytes rise above 10%', snapshots: [[fn('mint', { write_bytes: 100 })], [fn('mint', { write_bytes: 300 })]], want: { hasRegression: true, affectedFunctions: 1, affectedMetrics: ['write_bytes'], comparable: true } },
    { name: 'a read_bytes rise above 10%', snapshots: [[fn('mint', { read_bytes: 100 })], [fn('mint', { read_bytes: 115 })]], want: { hasRegression: true, affectedFunctions: 1, affectedMetrics: ['read_bytes'], comparable: true } },
    { name: 'a read_entries rise above 10%', snapshots: [[fn('mint', { read_entries: 10 })], [fn('mint', { read_entries: 12 })]], want: { hasRegression: true, affectedFunctions: 1, affectedMetrics: ['read_entries'], comparable: true } },
    { name: 'a write_entries rise from zero', snapshots: [[fn('mint', { write_entries: 0 })], [fn('mint', { write_entries: 1 })]], want: { hasRegression: true, affectedFunctions: 1, affectedMetrics: ['write_entries'], comparable: true } },
    { name: 'zero staying zero is not a regression', snapshots: [[fn('mint', { write_bytes: 0 })], [fn('mint', { write_bytes: 0 })]], want: { hasRegression: false, affectedFunctions: 0, affectedMetrics: [], comparable: true } },
    { name: 'unknown entry counts are never a regression', snapshots: [[fn('mint', { read_entries: undefined, write_entries: null })], [fn('mint', { read_entries: 5, write_entries: 5 })]], want: { hasRegression: false, affectedFunctions: 0, affectedMetrics: [], comparable: true } },
    {
      name: 'counts distinct affected functions and lists all affected metrics',
      snapshots: [
        [fn('mint', { cpu_instructions: 100, write_bytes: 100 }), fn('burn', { read_bytes: 100 })],
        [fn('mint', { cpu_instructions: 200, write_bytes: 200 }), fn('burn', { read_bytes: 200 })],
      ],
      want: { hasRegression: true, affectedFunctions: 2, affectedMetrics: ['cpu_instructions', 'read_bytes', 'write_bytes'], comparable: true },
    },
    { name: 'a rise before the last two snapshots', snapshots: [[cpu(100)], [cpu(200)], [cpu(200)]], want: { hasRegression: false, affectedFunctions: 0, affectedMetrics: [], comparable: true } },
    { name: 'a new function', snapshots: [[cpu(100)], [cpu(100), cpu(900, 'burn')]], want: { hasRegression: false, affectedFunctions: 0, affectedMetrics: [], comparable: true } },
    { name: 'a name repeated in the latest snapshot', snapshots: [[cpu(100)], [cpu(100), cpu(900)]], want: { hasRegression: false, affectedFunctions: 0, affectedMetrics: [], comparable: true } },
    { name: 'a name repeated in the previous snapshot', snapshots: [[cpu(100), cpu(100)], [cpu(900)]], want: { hasRegression: false, affectedFunctions: 0, affectedMetrics: [], comparable: true } },
  ];
  it.each(cases)('$name', ({ snapshots, want }) => {
    expect(detectRegressions(snapshots.map(functions => snapshot(functions)))).toEqual(want);
  });
});

describe('summarizeNetworks', () => {
  it('groups snapshots by network with counts and latest timestamps', () => {
    const snaps: Snapshot[] = [
      { ...snapshot([fn('mint')]), network: 'testnet', generated_at: '2026-08-01T10:00:00Z' },
      { ...snapshot([fn('mint')]), network: 'mainnet', generated_at: '2026-08-02T10:00:00Z' },
      { ...snapshot([fn('mint')]), network: 'testnet', generated_at: '2026-08-03T10:00:00Z' },
    ];
    expect(summarizeNetworks(snaps)).toEqual([
      { network: 'testnet', count: 2, lastGeneratedAt: '2026-08-03T10:00:00Z' },
      { network: 'mainnet', count: 1, lastGeneratedAt: '2026-08-02T10:00:00Z' },
    ]);
  });
});

describe('functionSummaries', () => {
  it('lists latest-snapshot functions first, then removed ones with their last measurement', () => {
    const summaries = functionSummaries([
      snapshotAt('aaaaaaa111', [fn('mint'), fn('old', { cpu_instructions: 70 })]),
      snapshotAt('bbbbbbb222', [fn('burn'), fn('mint', { cpu_instructions: 120 })]),
    ]);
    expect(summaries.map(s => [s.name, s.inLatestSnapshot, s.latest.commit, s.latest.values.cpu_instructions])).toEqual([
      ['burn', true, 'bbbbbbb', 100],
      ['mint', true, 'bbbbbbb', 120],
      ['old', false, 'aaaaaaa', 70],
    ]);
    expect(summaries[1].latest.changePct.cpu_instructions).toBe(20);
  });

  it('is empty for an empty history', () => {
    expect(functionSummaries([])).toEqual([]);
  });

  it('keeps the last single measurement when a later snapshot repeats the name', () => {
    const summaries = functionSummaries([
      snapshotAt('aaaaaaa111', [fn('mint', { cpu_instructions: 120 })]),
      snapshotAt('bbbbbbb222', [fn('mint'), fn('mint', { cpu_instructions: 900 })]),
    ]);
    expect(summaries).toHaveLength(1);
    expect(summaries[0]).toMatchObject({ name: 'mint', inLatestSnapshot: true, latest: { commit: 'aaaaaaa', present: true } });
    expect(summaries[0].latest.values.cpu_instructions).toBe(120);
  });

  it('shows the repeated row when the name was never measured alone', () => {
    const [summary] = functionSummaries([snapshotAt('aaaaaaa111', [fn('mint'), fn('mint', { cpu_instructions: 900 })])]);
    expect(summary.latest).toMatchObject({ commit: 'aaaaaaa', present: false, repeated: true });
  });
});
