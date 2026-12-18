import { describe, it, expect } from 'vitest';
import type { Snapshot, SnapshotFunction } from './api';
import { functionHistory, functionSummaries } from './metrics';
import {
  csvField, describeSource, escapeMarkdownCell, functionsTable, historySummary, historyTable, provenance,
  toCsv, toMarkdown, toPlainText,
} from './tableExport';
import type { ExportContext, ExportTable } from './tableExport';

function fn(name: string, cpu: number, overrides: Partial<SnapshotFunction> = {}): SnapshotFunction {
  return { name, fixture_id: `${name}_fx`, cpu_instructions: cpu, memory_bytes: null, read_bytes: 10, write_bytes: 5, pct_of_network_cap: 0, ...overrides };
}

function snap(commit: string, functions: SnapshotFunction[], schema = '1.0'): Snapshot {
  return { schema_version: schema, network: 'testnet', generated_at: '2026-12-01T12:00:00Z', commit_sha: `${commit}000000`, functions };
}

const ctx: ExportContext = { source: 'https://example.test/history.json', commit: 'c2', generatedAt: '2026-12-01T12:00:00Z', network: 'testnet' };

// Splits a GitHub table row into cells, honouring escaped pipes.
const cellsOf = (line: string) => line.slice(2, -2).split(/(?<!\\) \| /);

describe('describeSource and provenance', () => {
  it('shows a safe URL as it is and the sample data as examples', () => {
    expect(describeSource('https://example.test/history.json')).toBe('https://example.test/history.json');
    expect(describeSource('sample-data')).toBe('built-in sample data (example numbers, not measurements)');
  });

  it('never shows a token or credentials', () => {
    const shown = describeSource('https://user:secret@example.test/h.json?token=ghp_abcdefgh#x');
    expect(shown).toBe('https://example.test/h.json (credentials and query removed)');
    expect(shown).not.toContain('secret');
    expect(shown).not.toContain('ghp_');
    expect(describeSource('not a url ?token=ghp_x')).toBe('a data source that is not shown');
  });

  it('names the source, network, commit and date', () => {
    expect(provenance(ctx)).toBe('Source: https://example.test/history.json, testnet, latest commit c2, generated 2026-12-01T12:00:00Z.');
    expect(provenance({ ...ctx, commit: '', generatedAt: '', network: '' }))
      .toBe('Source: https://example.test/history.json, network not recorded, latest commit not recorded, generated at an unrecorded time.');
  });
});

describe('Markdown', () => {
  const history = [snap('c1', [fn('mint', 1000), fn('burn', 500)]), snap('c2', [fn('mint', 1100, { pct_of_network_cap: 4 })])];

  it('is a valid GitHub table under a source line, in the page order', () => {
    const md = toMarkdown(functionsTable(functionSummaries(history), 'All functions'), ctx);
    const lines = md.split('\n');
    expect(lines[0]).toBe('**All functions**');
    expect(lines[2]).toBe('Source: `https://example.test/history.json`, testnet, latest commit c2, generated 2026-12-01T12:00:00Z.');
    expect(lines[4]).toBe('| Function | Measured at | CPU instructions | Read bytes | Write bytes | All entries | Read-write entries | Of network cap |');
    expect(lines[5]).toBe('| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |');
    expect(lines[6]).toBe('| mint | c200000 | 1,100 +10% | 10 ±0% | 5 ±0% | not reported | not reported | 4% |');
    expect(lines[7]).toBe('| burn | c100000 (not in latest snapshot) | 500 | 10 | 5 | not reported | not reported | not recorded |');
    for (const line of lines.slice(4)) expect(cellsOf(line)).toHaveLength(8);
  });

  it('shows the source URL as code, so its characters stay as they are', () => {
    expect(provenance({ ...ctx, source: 'https://raw.example.test/my_repo/history.json' }, true))
      .toBe('Source: `https://raw.example.test/my_repo/history.json`, testnet, latest commit c2, generated 2026-12-01T12:00:00Z.');
    expect(provenance({ ...ctx, source: 'https://example.test/a`b.json' }, true)).toContain('`` https://example.test/a`b.json ``');
    expect(provenance({ ...ctx, source: 'sample-data' }, true)).toContain('Source: built-in sample data');
  });

  it('escapes names so they cannot break the table or start formatting', () => {
    expect(escapeMarkdownCell('a|b')).toBe('a\\|b');
    expect(escapeMarkdownCell('*_`[x](y)<img>~&\\')).toBe('\\*\\_\\`\\[x\\](y)\\<img\\>\\~\\&\\\\');
    expect(escapeMarkdownCell('two\nlines\r\nhere')).toBe('two lines here');

    const odd = [snap('c1', [fn('swap|fee', 1), fn('a\nb', 2), fn('__init__', 3)])];
    const md = toMarkdown(functionsTable(functionSummaries(odd), 'All functions'), ctx);
    const rows = md.split('\n').slice(6);
    expect(rows).toHaveLength(3);
    for (const row of rows) expect(cellsOf(row)).toHaveLength(8);
    expect(rows[0].startsWith('| swap\\|fee |')).toBe(true);
    expect(rows[2].startsWith('| \\_\\_init\\_\\_ |')).toBe(true);
  });

  it('keeps unknown values recognisable, never 0', () => {
    const repeated = [snap('c1', [fn('mint', 1000), fn('mint', 2000)])];
    const md = toMarkdown(functionsTable(functionSummaries(repeated), 'All functions'), ctx);
    expect(md).toContain('Name repeated in this snapshot, not measured');
    expect(md.split('\n')[6]).not.toMatch(/\| 0 /);
  });

  it('leaves out rows past the comment limit and says how many', () => {
    const many = [snap('c1', Array.from({ length: 300 }, (_, i) => fn(`function_number_${i}`, 1000 + i)))];
    const table = functionsTable(functionSummaries(many), 'All functions');
    const md = toMarkdown(table, ctx, 5000);
    expect(md.length).toBeLessThanOrEqual(5000);
    const kept = md.split('\n').filter(l => l.startsWith('| function')).length;
    expect(kept).toBeGreaterThan(0);
    expect(md.endsWith(`_${300 - kept} of 300 rows left out to fit in a GitHub comment (5,000 characters). Copy as CSV for the whole table._`)).toBe(true);
    // One more row would not have fitted.
    expect(toMarkdown({ ...table, rows: table.rows.slice(0, kept + 1) }, ctx, 5000).length).toBeGreaterThan(5000 - 200);
    expect(toMarkdown(table, ctx)).not.toContain('left out');
  });
});

describe('CSV', () => {
  it('quotes where needed and splits each metric into its number and change', () => {
    const history = [snap('c1', [fn('mint', 1000)]), snap('c2', [fn('mint', 1100)])];
    const csv = toCsv(functionsTable(functionSummaries(history), 'All functions')).split('\r\n');
    expect(csv[0]).toBe('Function,Measured at,CPU instructions,CPU instructions change,Read bytes,Read bytes change,Write bytes,Write bytes change,All entries,All entries change,Read-write entries,Read-write entries change,Of network cap');
    expect(csv[1]).toBe('mint,c200000,1100,+10%,10,±0%,5,±0%,not reported,,not reported,,not recorded');
  });

  it('cannot be read as a formula by a spreadsheet', () => {
    expect(csvField('=HYPERLINK("http://x","y")')).toBe('"\'=HYPERLINK(""http://x"",""y"")"');
    expect(csvField('+cmd')).toBe("'+cmd");
    expect(csvField('-2+3')).toBe("'-2+3");
    expect(csvField('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvField('\tx')).toBe("'\tx");
    // Plain signed numbers stay numbers.
    expect(csvField('-12')).toBe('-12');
    expect(csvField('+4.2%')).toBe('+4.2%');
    expect(csvField('a,b')).toBe('"a,b"');
    expect(csvField(' padded')).toBe('" padded"');
  });

  it('protects function names too', () => {
    const csv = toCsv(functionsTable(functionSummaries([snap('c1', [fn('=1+1', 5)])]), 'All functions'));
    expect(csv.split('\r\n')[1].startsWith("'=1+1,")).toBe(true);
  });
});

describe('plain text', () => {
  it('lines up columns under the source line', () => {
    const table: ExportTable = {
      title: 'T',
      columns: [{ label: 'Function' }, { label: 'CPU' }],
      rows: [[{ text: 'a' }, { text: '1,000' }], [{ text: 'longer' }, { text: '5' }]],
    };
    expect(toPlainText(table, ctx).split('\n')).toEqual([
      'T',
      provenance(ctx),
      '',
      'Function    CPU',
      '--------  -----',
      'a         1,000',
      'longer        5',
    ]);
  });
});

describe('a single function\'s history', () => {
  it('starts with a one-sentence summary, newest row first', () => {
    const history = [snap('c1', [fn('mint', 1000)]), snap('c2', [fn('burn', 1)]), snap('c3', [fn('mint', 1250)])];
    const table = historyTable('mint', functionHistory(history, 'mint'));
    expect(table.summary).toBe('mint was measured in 2 of 3 snapshots: CPU instructions went from 1,000 at c100000 to 1,250 at c300000 (+25%).');
    expect(table.rows.map(r => r[0].text)).toEqual(['c300000', 'c200000', 'c100000']);
    expect(table.rows[1].slice(2).map(c => c.text)).toEqual(['Not in this snapshot', 'not measured', 'not measured', 'not measured', 'not measured', 'not measured']);
    expect(table.rows[0][1].text).toBe('2026-12-01T12:00:00Z');
    const md = toMarkdown(table, ctx).split('\n');
    expect(md[0]).toBe('**History of mint**');
    expect(md[4]).toBe('mint was measured in 2 of 3 snapshots: CPU instructions went from 1,000 at c100000 to 1,250 at c300000 (+25%).');
    expect(toPlainText(table, ctx).split('\n')[2]).toBe(table.summary);
  });

  it('says what it can when there is little to compare', () => {
    expect(historySummary('x', functionHistory([snap('c1', [fn('y', 1)])], 'x'))).toBe('x was not measured in the 1 snapshot.');
    expect(historySummary('x', functionHistory([snap('c1', [fn('x', 7)])], 'x'))).toBe('x was measured in 1 of 1 snapshot: CPU instructions 7 at c100000.');
    expect(historySummary('x', functionHistory([snap('c1', [fn('x', 0)]), snap('c2', [fn('x', 9)])], 'x')))
      .toBe('x was measured in 2 of 2 snapshots: CPU instructions went from 0 at c100000 to 9 at c200000.');
  });
});
