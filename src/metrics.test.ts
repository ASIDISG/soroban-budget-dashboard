import { describe, it, expect } from 'vitest';
import type { Snapshot, SnapshotFunction } from './api';
import { functionChanges, functionHistory, functionSummaries, hasCpuRegression, metricValue, toChartPoints, topMovers } from './metrics';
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

describe('hasCpuRegression', () => {
  const cpu = (value: number, name = 'mint') => fn(name, { cpu_instructions: value });

  const cases: { name: string; snapshots: SnapshotFunction[][]; want: boolean }[] = [
    { name: 'no snapshots', snapshots: [], want: false },
    { name: 'one snapshot', snapshots: [[cpu(100)]], want: false },
    { name: 'a rise above 10%', snapshots: [[cpu(100)], [cpu(111)]], want: true },
    { name: 'a rise of exactly 10%', snapshots: [[cpu(100)], [cpu(110)]], want: false },
    { name: 'a fall', snapshots: [[cpu(100)], [cpu(50)]], want: false },
    { name: 'a rise in only one of two functions', snapshots: [[cpu(100), cpu(100, 'burn')], [cpu(100), cpu(200, 'burn')]], want: true },
    { name: 'a rise before the last two snapshots', snapshots: [[cpu(100)], [cpu(200)], [cpu(200)]], want: false },
    { name: 'a new function', snapshots: [[cpu(100)], [cpu(100), cpu(900, 'burn')]], want: false },
    { name: 'a name repeated in the latest snapshot', snapshots: [[cpu(100)], [cpu(100), cpu(900)]], want: false },
    { name: 'a name repeated in the previous snapshot', snapshots: [[cpu(100), cpu(100)], [cpu(900)]], want: false },
  ];
  it.each(cases)('$name → $want', ({ snapshots, want }) => {
    expect(hasCpuRegression(snapshots.map(functions => snapshot(functions)))).toBe(want);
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

describe('topMovers', () => {
  it('ranks rises and falls for the chosen metric and period, and counts excluded functions', () => {
    const snapshots: Snapshot[] = [
      snapshotAt('1111111', [
        fn('mint', { cpu_instructions: 100, read_bytes: 10 }),
        fn('burn', { cpu_instructions: 500, read_bytes: 50 }),
        fn('gone', { cpu_instructions: 300 }),
      ]),
      snapshotAt('2222222', [
        fn('mint', { cpu_instructions: 120, read_bytes: 30 }),
        fn('burn', { cpu_instructions: 450, read_bytes: 40 }),
        fn('added', { cpu_instructions: 900 }),
      ]),
      snapshotAt('3333333', [
        fn('mint', { cpu_instructions: 200, read_bytes: 25 }),
        fn('burn', { cpu_instructions: 400, read_bytes: 45 }),
        fn('added', { cpu_instructions: 900 }),
      ]),
    ];

    const lastCpu = topMovers(snapshots, 'cpu_instructions', 'last');
    expect(lastCpu.rises).toEqual([{ name: 'mint', before: 120, after: 200, delta: 80, pctChange: (80 / 120) * 100 }]);
    expect(lastCpu.falls).toEqual([{ name: 'burn', before: 450, after: 400, delta: -50, pctChange: (-50 / 450) * 100 }]);
    // 'added' had delta 0 (not in rises/falls), 'gone' is missing from latest so excluded
    expect(lastCpu.excludedCount).toBe(1);

    const allBytes = topMovers(snapshots, 'read_bytes', 'all');
    expect(allBytes.rises).toEqual([{ name: 'mint', before: 10, after: 25, delta: 15, pctChange: 150 }]);
    expect(allBytes.falls).toEqual([{ name: 'burn', before: 50, after: 45, delta: -5, pctChange: -10 }]);
    expect(allBytes.excludedCount).toBe(1);
  });

  it('respects the last10 window', () => {
    const snapshots: Snapshot[] = [];
    for (let i = 0; i < 12; i++) {
      snapshots.push(snapshotAt(`c${i.toString().padStart(6, '0')}`, [fn('mint', { cpu_instructions: 100 + i * 10 })]));
    }
    const res = topMovers(snapshots, 'cpu_instructions', 'last10');
    // last 10 snapshots are indices 2..11 (120 -> 210)
    expect(res.rises[0]).toMatchObject({ name: 'mint', before: 120, after: 210, delta: 90, pctChange: 75 });
  });

  it('excludes functions with no earlier value and handles zero baseline', () => {
    const snapshots: Snapshot[] = [
      snapshotAt('1111111', [fn('zero_base', { cpu_instructions: 0 })]),
      snapshotAt('2222222', [fn('zero_base', { cpu_instructions: 50 }), fn('brand_new', { cpu_instructions: 200 })]),
    ];
    const res = topMovers(snapshots, 'cpu_instructions', 'last');
    expect(res.rises).toEqual([{ name: 'zero_base', before: 0, after: 50, delta: 50, pctChange: null }]);
    expect(res.excludedCount).toBe(1);
  });
});

describe('functionChanges', () => {
  it('ignores functions in the first snapshot and omits commits with no changes', () => {
    const snapshots: Snapshot[] = [
      snapshotAt('1111111', [fn('mint'), fn('transfer')]),
      snapshotAt('2222222', [fn('mint'), fn('transfer')]),
    ];
    expect(functionChanges(snapshots)).toEqual([]);
    expect(functionChanges([snapshots[0]])).toEqual([]);
  });

  it('reports a function that left and came back twice', () => {
    const snapshots: Snapshot[] = [
      snapshotAt('1111111', [fn('mint'), fn('transfer')]),
      snapshotAt('2222222', [fn('mint')]),
      snapshotAt('3333333', [fn('mint'), fn('transfer')]),
    ];
    const events = functionChanges(snapshots);
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ commit: '2222222', added: [], removed: ['transfer'], renames: [] });
    expect(events[1]).toMatchObject({ commit: '3333333', added: ['transfer'], removed: [], renames: [] });
  });

  it('suggests a possible rename when one removed and one added function share fixture_id', () => {
    const snapshots: Snapshot[] = [
      snapshotAt('1111111', [fn('old_mint', { fixture_id: 'fix_1' }), fn('keep', { fixture_id: 'fix_k' })]),
      snapshotAt('2222222', [fn('new_mint', { fixture_id: 'fix_1' }), fn('keep', { fixture_id: 'fix_k' })]),
    ];
    const events = functionChanges(snapshots);
    expect(events).toHaveLength(1);
    expect(events[0].renames).toEqual([{ from: 'old_mint', to: 'new_mint', fixtureId: 'fix_1' }]);
  });
});
