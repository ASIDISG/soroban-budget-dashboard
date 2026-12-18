import { describe, it, expect } from 'vitest';
import { compareValues, compareWarnings, latestFunctions, pairFunctions, percentDifference, sourceLabel } from './compare';
import type { Snapshot, SnapshotFunction } from './api';

const fn = (name: string, cpu: number, extra: Partial<SnapshotFunction> = {}): SnapshotFunction => ({
  name, fixture_id: name, cpu_instructions: cpu, memory_bytes: null, read_bytes: 100, write_bytes: 50,
  read_entries: 2, write_entries: 1, pct_of_network_cap: 0.5, ...extra,
});
const snapshot = (commit: string, functions: SnapshotFunction[], extra: Partial<Snapshot> = {}): Snapshot => ({
  schema_version: '2.0', network: 'testnet', generated_at: '2026-12-01T00:00:00Z', commit_sha: commit, functions, ...extra,
});

describe('latestFunctions', () => {
  it('takes the functions of the latest snapshot only', () => {
    const project = latestFunctions({ snapshots: [snapshot('a', [fn('old', 1), fn('mint', 10)]), snapshot('b', [fn('mint', 20)])] });
    expect(project?.snapshot.commit_sha).toBe('b');
    expect([...project!.functions.keys()]).toEqual(['mint']);
    expect(project!.functions.get('mint')?.cpu_instructions).toBe(20);
  });

  it('keeps unknown values unknown, never 0', () => {
    const project = latestFunctions({ snapshots: [snapshot('a', [fn('mint', 10, { read_entries: null, write_entries: undefined })], { schema_version: '1.0' })] });
    expect(project!.functions.get('mint')).toMatchObject({ read_entries: null, write_entries: null });
  });

  it('treats a repeated name as not measured', () => {
    const project = latestFunctions({ snapshots: [snapshot('a', [fn('mint', 10), fn('mint', 12)])] });
    expect(project!.functions.get('mint')?.cpu_instructions).toBeNull();
  });

  it('has nothing for an empty history', () => {
    expect(latestFunctions({ snapshots: [] })).toBeNull();
  });
});

describe('pairFunctions', () => {
  it('pairs functions with the same name', () => {
    expect(pairFunctions(['transfer', 'mint', 'burn'], ['mint', 'transfer', 'approve'], [])).toEqual({
      pairs: [{ a: 'mint', b: 'mint', how: 'name' }, { a: 'transfer', b: 'transfer', how: 'name' }],
      unpairedA: ['burn'],
      unpairedB: ['approve'],
    });
  });

  it('adds pairs made by hand', () => {
    const result = pairFunctions(['transfer_to_contract', 'balance_check'], ['deposit', 'relay'], [{ a: 'transfer_to_contract', b: 'deposit' }]);
    expect(result.pairs).toEqual([{ a: 'transfer_to_contract', b: 'deposit', how: 'hand' }]);
    expect(result.unpairedA).toEqual(['balance_check']);
    expect(result.unpairedB).toEqual(['relay']);
  });

  it('ignores hand pairs that no longer fit', () => {
    const result = pairFunctions(['a1', 'a2', 'mint'], ['b1', 'mint'], [
      { a: 'gone', b: 'b1' }, // A no longer has it
      { a: 'a1', b: 'b1' },
      { a: 'a2', b: 'b1' }, // b1 is already paired by hand
      { a: 'mint', b: 'b1' }, // mint is paired by name
    ]);
    expect(result.pairs).toEqual([{ a: 'mint', b: 'mint', how: 'name' }, { a: 'a1', b: 'b1', how: 'hand' }]);
    expect(result.unpairedA).toEqual(['a2']);
    expect(result.unpairedB).toEqual([]);
  });

  it('handles projects without functions in common', () => {
    expect(pairFunctions(['a'], ['b'], [])).toEqual({ pairs: [], unpairedA: ['a'], unpairedB: ['b'] });
  });
});

describe('percentDifference', () => {
  it.each([
    [100, 112, 12],
    [200, 150, -25],
    [100, 100, 0],
    [0, 0, 0],
  ])('%d -> %d is %d%%', (a, b, pct) => {
    expect(percentDifference(a, b)).toBeCloseTo(pct);
  });

  it('has no percentage of 0 or of unknown values', () => {
    expect(percentDifference(0, 5)).toBeNull();
    expect(percentDifference(null, 5)).toBeNull();
    expect(percentDifference(5, null)).toBeNull();
  });

  it('compares every metric', () => {
    const rows = compareValues(
      { cpu_instructions: 100, read_bytes: 0, write_bytes: 50, read_entries: null, write_entries: 1 },
      { cpu_instructions: 150, read_bytes: 144, write_bytes: 50, read_entries: 3, write_entries: 2 },
    );
    expect(rows.map(r => [r.key, r.difference])).toEqual([
      ['cpu_instructions', 50], ['read_bytes', null], ['write_bytes', 0], ['read_entries', null], ['write_entries', 100],
    ]);
    expect(compareValues(undefined, undefined).every(r => r.a === null && r.b === null && r.difference === null)).toBe(true);
  });
});

describe('compareWarnings', () => {
  it('warns about different networks and snapshot versions', () => {
    const warnings = compareWarnings(snapshot('a', []), snapshot('b', [], { network: 'mainnet', schema_version: '1.0' }));
    expect(warnings.map(w => w.kind)).toEqual(['network', 'schema']);
    expect(warnings[0].text).toMatch(/A was measured on testnet, B on mainnet/);
    expect(warnings[1].text).toMatch(/A is schema 2.0, B is schema 1.0/);
  });

  it('says nothing when both were measured alike', () => {
    expect(compareWarnings(snapshot('a', []), snapshot('b', []))).toEqual([]);
  });

  it('names an unnamed network', () => {
    expect(compareWarnings(snapshot('a', [], { network: '' }), snapshot('b', []))[0].text).toMatch(/A was measured on an unnamed network/);
  });
});

describe('sourceLabel', () => {
  it.each([
    ['', 'Sample data'],
    ['github://BudgetGate/budgetgate-action-test/budgetgate-history/history.json', 'BudgetGate/budgetgate-action-test'],
    ['https://raw.githubusercontent.com/BudgetGate/budgetgate-action-test/budgetgate-history/history.json', 'BudgetGate/budgetgate-action-test'],
    ['https://example.com/data/history.json', 'example.com/…/history.json'],
    ['https://example.com/', 'example.com'],
    ['not a url', 'not a url'],
  ])('%s reads %s', (source, label) => {
    expect(sourceLabel(source)).toBe(label);
  });
});
