import { describe, it, expect } from 'vitest';
import type { Snapshot, SnapshotFunction } from './api';
import { compareSnapshots, escapeName, releaseSummary, sourceText } from './releaseSummary';

function fn(name: string, cpu: number, overrides: Partial<SnapshotFunction> = {}): SnapshotFunction {
  return { name, fixture_id: `${name}_fx`, cpu_instructions: cpu, memory_bytes: null, read_bytes: 100, write_bytes: 50, pct_of_network_cap: 0, ...overrides };
}

function snap(commit: string, date: string, functions: SnapshotFunction[], network = 'testnet'): Snapshot {
  return { schema_version: '1.0', network, generated_at: `${date}T12:00:00Z`, commit_sha: `${commit}0000000000`, functions };
}

const URL_SOURCE = 'https://example.test/history.json';

describe('compareSnapshots', () => {
  it('lists the largest rises and falls per metric, largest first, up to three each way', () => {
    const from = snap('aaa1111', '2026-11-01', [fn('a', 100), fn('b', 100), fn('c', 100), fn('d', 100), fn('e', 100), fn('f', 100)]);
    const to = snap('bbb2222', '2026-12-01', [fn('a', 110), fn('b', 150), fn('c', 130), fn('d', 200), fn('e', 90), fn('f', 100)]);
    const cpu = compareSnapshots(from, to).metrics[0];
    expect(cpu.metric).toBe('cpu_instructions');
    expect(cpu.rises.map(c => c.name)).toEqual(['d', 'b', 'c']);
    expect(cpu.falls.map(c => c.name)).toEqual(['e']);
    expect(cpu.compared).toBe(6);
    expect(cpu.rises[0]).toEqual({ name: 'd', before: 100, after: 200, pct: 100 });
  });

  it('finds added and removed functions, and never compares them', () => {
    const c = compareSnapshots(
      snap('aaa1111', '2026-11-01', [fn('keep', 10), fn('old', 10)]),
      snap('bbb2222', '2026-12-01', [fn('keep', 10), fn('new', 99)]),
    );
    expect(c.added).toEqual(['new']);
    expect(c.removed).toEqual(['old']);
    expect(c.metrics[0].compared).toBe(1);
    expect(c.metrics[0].rises).toEqual([]);
  });

  it('leaves out a value that is unknown at either end, and says which', () => {
    const c = compareSnapshots(
      snap('aaa1111', '2026-11-01', [fn('a', 10, { read_entries: null }), fn('b', 10, { read_entries: 3 })]),
      snap('bbb2222', '2026-12-01', [fn('a', 10, { read_entries: 4 }), fn('b', 10, { read_entries: 5 })]),
    );
    const entries = c.metrics.find(m => m.metric === 'read_entries')!;
    expect(entries.notReported).toEqual(['a']);
    expect(entries.compared).toBe(1);
    expect(entries.rises.map(r => r.name)).toEqual(['b']);
  });

  it('does not compare a name repeated in either snapshot', () => {
    const c = compareSnapshots(
      snap('aaa1111', '2026-11-01', [fn('dup', 10), fn('dup', 20)]),
      snap('bbb2222', '2026-12-01', [fn('dup', 99)]),
    );
    expect(c.repeated).toEqual(['dup']);
    expect(c.metrics.every(m => m.compared === 0 && m.rises.length === 0)).toBe(true);
  });

  it('puts a rise from 0 first and gives it no percentage', () => {
    const cpu = compareSnapshots(
      snap('aaa1111', '2026-11-01', [fn('zero', 0), fn('big', 100)]),
      snap('bbb2222', '2026-12-01', [fn('zero', 5), fn('big', 1000)]),
    ).metrics[0];
    expect(cpu.rises.map(r => [r.name, r.pct])).toEqual([['zero', null], ['big', 900]]);
  });
});

describe('releaseSummary', () => {
  it('is a short Markdown text with the network, the simulated note and every part', () => {
    const from = snap('aaa1111', '2026-11-01', [fn('transfer', 1000), fn('mint', 2000), fn('old_fn', 5)]);
    const to = snap('bbb2222', '2026-12-01', [fn('transfer', 1250), fn('mint', 1500), fn('new_fn', 7)]);
    expect(releaseSummary(compareSnapshots(from, to), URL_SOURCE).split('\n')).toEqual([
      '**Contract cost from aaa1111 (2026-11-01) to bbb2222 (2026-12-01)**',
      '',
      'Network: testnet. Values come from Budget Gate, which simulates each call with the Soroban RPC method `simulateTransaction`; they are not fees paid on chain. Largest changes per metric, up to 3 each way, as a percentage of the start value. Source: `https://example.test/history.json`.',
      '',
      '- **CPU instructions:** dearer: transfer +25% (1,000 → 1,250). cheaper: mint −25% (2,000 → 1,500).',
      '- **Read bytes:** no change in the 2 functions compared.',
      '- **Write bytes:** no change in the 2 functions compared.',
      '- **All footprint entries:** not reported for any function in both snapshots, so nothing is compared. Not compared, not reported at one end: transfer, mint.',
      '- **Read-write footprint entries:** not reported for any function in both snapshots, so nothing is compared. Not compared, not reported at one end: transfer, mint.',
      '- **Added:** new\\_fn.',
      '- **Removed:** old\\_fn.',
    ]);
  });

  it('never writes an unknown value as 0', () => {
    const text = releaseSummary(compareSnapshots(
      snap('aaa1111', '2026-11-01', [fn('a', 10, { write_entries: null })]),
      snap('bbb2222', '2026-12-01', [fn('a', 10, { write_entries: 2 })]),
    ), URL_SOURCE);
    expect(text).not.toMatch(/\b0 →|→ 0\b/);
    expect(text).toContain('Not compared, not reported at one end: a.');
  });

  it('names repeated functions without claiming anything about them', () => {
    const text = releaseSummary(compareSnapshots(
      snap('aaa1111', '2026-11-01', [fn('dup', 10), fn('dup', 20), fn('x', 1)]),
      snap('bbb2222', '2026-12-01', [fn('dup', 99), fn('x', 2)]),
    ), URL_SOURCE);
    expect(text).toContain("- **Not compared:** dup: the name is repeated in one of the two snapshots, so neither entry is that function's measurement.");
    expect(text).not.toMatch(/dup [+−]/);
  });

  it('compares nothing across networks', () => {
    const text = releaseSummary(compareSnapshots(
      snap('aaa1111', '2026-11-01', [fn('a', 10)], 'testnet'),
      snap('bbb2222', '2026-12-01', [fn('a', 99)], 'mainnet'),
    ), URL_SOURCE);
    expect(text).toContain('The start was measured on testnet and the end on mainnet. Costs from different networks are not compared, so this summary lists no changes.');
    expect(text).toContain('simulateTransaction');
    expect(text).not.toContain('dearer');
  });

  it('says plainly when nothing changed or nothing was added', () => {
    const text = releaseSummary(compareSnapshots(snap('aaa1111', '2026-11-01', [fn('a', 10)]), snap('bbb2222', '2026-12-01', [fn('a', 10)])), URL_SOURCE);
    expect(text).toContain('- **CPU instructions:** no change in the 1 function compared.');
    expect(text).toContain('- **Added:** none.');
    expect(text).toContain('- **Removed:** none.');
  });

  it('marks a rise from 0 without a percentage', () => {
    const text = releaseSummary(compareSnapshots(snap('aaa1111', '2026-11-01', [fn('a', 0)]), snap('bbb2222', '2026-12-01', [fn('a', 40)])), URL_SOURCE);
    expect(text).toContain('dearer: a from 0 (0 → 40)');
  });

  it('copes with a missing commit, date and network', () => {
    const blank: Snapshot = { schema_version: '1.0', network: '', generated_at: '', commit_sha: '', functions: [fn('a', 1)] };
    const text = releaseSummary(compareSnapshots(blank, { ...blank, functions: [fn('a', 2)] }), URL_SOURCE);
    expect(text.split('\n')[0]).toBe('**Contract cost from an unrecorded commit (an unrecorded date) to an unrecorded commit (an unrecorded date)**');
    expect(text).toContain('Network: not recorded.');
  });
});

describe('escaping and the source', () => {
  it('escapes function names so they cannot start formatting or a link', () => {
    expect(escapeName('a_b*c[d](e)<f>|g~h&i#j`k\\')).toBe('a\\_b\\*c\\[d\\](e)\\<f\\>\\|g\\~h\\&i\\#j\\`k\\\\');
    expect(escapeName('two\nlines')).toBe('two lines');
  });

  it('never writes a token or credentials', () => {
    expect(sourceText('https://u:secret@example.test/h.json?token=ghp_abcdefgh')).toBe('`https://example.test/h.json` (credentials and query removed)');
    expect(sourceText('sample-data')).toBe('the built-in sample data (example numbers, not measurements)');
    expect(sourceText('not a url ?token=ghp_x')).toBe('a data source that is not shown');
  });
});
