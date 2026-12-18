import { memo, useContext, useMemo, useState } from 'react';
import { ArrowLeft, ChevronRight, ListTree, History } from 'lucide-react';
import { groupFunctionSummaries } from '../metrics';
import type { FunctionGroup, FunctionGroupSeparator, FunctionRow, FunctionSummary, MetricKey } from '../metrics';
import { formatChange, formatDecimal, METRIC_UNITS, numberFormatter } from '../numbers';
import type { ShownNumber } from '../numbers';
import { NumberSettingsContext } from '../numberContext';
import { Num } from './Num';

const COLUMNS: { key: MetricKey; label: string }[] = [
  { key: 'cpu_instructions', label: 'CPU instructions' },
  { key: 'read_bytes', label: 'Read bytes' },
  { key: 'write_bytes', label: 'Write bytes' },
  { key: 'read_entries', label: 'All entries' },
  { key: 'write_entries', label: 'Read-write entries' },
];

const GROUPING_OPTIONS: { value: '' | FunctionGroupSeparator; label: string }[] = [
  { value: '', label: 'Off' },
  { value: '_', label: 'Underscore (_)' },
  { value: '.', label: 'Dot (.)' },
  { value: '/', label: 'Slash (/)' },
  { value: '::', label: 'Double colon (::)' },
];

// A snapshot with two entries for one name (core before v0.2.3) does not say which is the function.
const REPEATED_NOTE = 'Name repeated in this snapshot, not measured';

type ColumnFormats = Record<MetricKey, (value: number) => ShownNumber>;

// One formatter per column, over the values the table shows, so that different values in a
// column never look the same.
function useColumnFormats(rows: FunctionRow[]): ColumnFormats {
  const settings = useContext(NumberSettingsContext);
  return useMemo(
    () => Object.fromEntries(
      COLUMNS.map(c => [c.key, numberFormatter(rows.map(r => (r.present ? r.values[c.key] : null)), METRIC_UNITS[c.key], settings)]),
    ) as ColumnFormats,
    [rows, settings],
  );
}

// What "Of network cap" means, so a share gives a feeling for the size of the numbers.
const CAP_NOTE = 'Of network cap: the largest share of any per-transaction network limit (CPU, read and write bytes, footprint entries) the function used, with the limits read when it was measured. 100% is the most one transaction may use.';

function formatCommit(commit: string): string {
  return commit === '' ? 'not recorded' : commit;
}

function formatCap(pct: number | null): string {
  return pct === null ? 'not recorded' : `${formatDecimal(pct, 2)}%`;
}

function functionCount(count: number): string {
  return `${count} ${count === 1 ? 'function' : 'functions'}`;
}

function largestChangeText(group: FunctionGroup): string {
  if (!group.largestChange) return 'Largest change not reported';
  const metric = COLUMNS.find(column => column.key === group.largestChange?.metric);
  return `Largest change: ${group.largestChange.functionName} ${metric?.label ?? group.largestChange.metric} ${formatChange(group.largestChange.changePct)}`;
}

function groupingStorageKey(sourceKey: string): string {
  return `soroban-budget-dashboard:function-grouping:${encodeURIComponent(sourceKey)}`;
}

function readStoredGrouping(sourceKey: string): '' | FunctionGroupSeparator {
  try {
    const stored = window.localStorage.getItem(groupingStorageKey(sourceKey));
    return GROUPING_OPTIONS.some(option => option.value === stored) ? (stored as '' | FunctionGroupSeparator) : '';
  } catch {
    return '';
  }
}

const th = 'px-4 py-3 text-left text-[10px] font-bold uppercase tracking-widest text-[#00ff9d]/70 whitespace-nowrap';
const td = 'px-4 py-3 text-xs whitespace-nowrap';

function MetricCell({ row, metric, format }: { row: FunctionRow; metric: MetricKey; format: (value: number) => ShownNumber }) {
  const value = row.values[metric];
  const change = formatChange(row.changePct[metric]);
  const up = (row.changePct[metric] ?? 0) > 0;
  return (
    <td className={`${td} text-right tabular-nums ${value === null ? 'text-[#00ff9d]/40' : 'text-white'}`}>
      {value === null ? 'not reported' : <Num shown={format(value)} />}
      {change && (
        // The sign carries the direction; color only repeats it.
        <span className={`ml-2 ${up ? 'text-[#ff0080]' : 'text-[#00ff9d]/60'}`}>{change}</span>
      )}
    </td>
  );
}

function SummaryTable({
  summaries,
  onSelect,
  caption,
}: {
  summaries: FunctionSummary[];
  onSelect: (name: string) => void;
  caption: string;
}) {
  const formats = useColumnFormats(useMemo(() => summaries.map(s => s.latest), [summaries]));
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse font-mono">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-[#00ff9d]/20">
            <th className={th} scope="col">Function</th>
            <th className={th} scope="col">Measured at</th>
            {COLUMNS.map(c => <th key={c.key} className={`${th} text-right`} scope="col">{c.label}</th>)}
            <th className={`${th} text-right`} scope="col">Of network cap</th>
          </tr>
        </thead>
        <tbody>
          {summaries.map(({ name, latest, inLatestSnapshot }) => (
            <tr key={name} className="border-b border-[#00ff9d]/10 hover:bg-[#00ff9d]/5">
              <th className={`${td} text-left`} scope="row">
                <button
                  type="button"
                  onClick={() => onSelect(name)}
                  className="flex items-center gap-1 text-[#00ff9d] font-bold hover:underline"
                  aria-label={`Show history of ${name}`}
                >
                  {name}
                  <ChevronRight className="w-3 h-3" />
                </button>
              </th>
              <td className={`${td} text-[#00ff9d]/70`}>
                {formatCommit(latest.commit)}
                {!inLatestSnapshot && <span className="ml-2 text-[#ff0080] uppercase">not in latest snapshot</span>}
              </td>
              {latest.present ? (
                <>
                  {COLUMNS.map(c => <MetricCell key={c.key} row={latest} metric={c.key} format={formats[c.key]} />)}
                  <td className={`${td} text-right tabular-nums text-[#00ff9d]/70`}>{formatCap(latest.pctOfNetworkCap)}</td>
                </>
              ) : (
                <td className={`${td} text-[#ff0080] uppercase`} colSpan={COLUMNS.length + 1}>{REPEATED_NOTE}</td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface FunctionsTableProps {
  summaries: FunctionSummary[];
  onSelect: (name: string) => void;
  // Identifies the data source, so the grouping choice is remembered per source.
  sourceKey: string;
}

// Latest measurement of every function in the history; each row opens that function's history.
// Grouping by contract is off by default and only inferred from function names, so it is
// presented as a display choice rather than a property of the snapshot.
function FunctionsTableView({ summaries, onSelect, sourceKey }: FunctionsTableProps) {
  const [choice, setChoice] = useState(() => ({ sourceKey, separator: readStoredGrouping(sourceKey) }));
  const separator = choice.sourceKey === sourceKey ? choice.separator : readStoredGrouping(sourceKey);

  const grouped = useMemo(
    () => (separator ? groupFunctionSummaries(summaries, separator) : null),
    [summaries, separator],
  );

  const handleGroupingChange = (value: string) => {
    const next = GROUPING_OPTIONS.some(option => option.value === value)
      ? (value as '' | FunctionGroupSeparator)
      : '';
    setChoice({ sourceKey, separator: next });
    try {
      window.localStorage.setItem(groupingStorageKey(sourceKey), next);
    } catch {
      // The choice still applies for this visit when storage is unavailable.
    }
  };

  return (
    <section className="p-6 bg-black/40 border-t border-[#00ff9d]/20" aria-label="Functions">
      <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4 mb-4">
        <div>
          <h3 className="text-sm font-bold text-[#00ff9d] uppercase tracking-widest mb-1 flex items-center gap-2">
            <ListTree className="w-4 h-4" /> Functions
          </h3>
          <p className="text-[10px] text-[#00ff9d]/50 uppercase">
            Latest measurement of each function, with the change since its previous one. Select a function for its full history.
          </p>
          <p className="text-[10px] text-[#00ff9d]/50 mt-1 max-w-3xl">{CAP_NOTE}</p>
        </div>
        <div className="shrink-0">
          <label htmlFor="function-grouping" className="block text-xs text-[#00ff9d] font-bold uppercase tracking-widest mb-1">
            Group by contract
          </label>
          <select
            id="function-grouping"
            value={separator}
            onChange={event => handleGroupingChange(event.target.value)}
            aria-describedby="function-grouping-hint"
            className="glass-input text-[#00ff9d] text-xs block w-full lg:w-56 p-2 outline-none cursor-pointer font-mono"
          >
            {GROUPING_OPTIONS.map(option => (
              <option key={option.value || 'off'} value={option.value} className="bg-[#030303]">
                {option.label}
              </option>
            ))}
          </select>
          <p id="function-grouping-hint" className="text-[10px] text-[#00ff9d]/50 mt-1 max-w-56">
            Inferred from function names; display only. Remembered for this data source.
          </p>
        </div>
      </div>

      {!grouped ? (
        <SummaryTable summaries={summaries} onSelect={onSelect} caption="All functions" />
      ) : (
        <div className="space-y-4">
          {grouped.groups.map(group => (
            <details key={group.name} open className="border border-[#00ff9d]/20 bg-[#00ff9d]/5">
              <summary className="cursor-pointer px-4 py-3 text-xs text-[#00ff9d] hover:bg-[#00ff9d]/10">
                <span className="font-bold">{group.name}</span>
                <span className="text-[#00ff9d]/60"> · {functionCount(group.summaries.length)} · {largestChangeText(group)}</span>
              </summary>
              <SummaryTable summaries={group.summaries} onSelect={onSelect} caption={`Functions in ${group.name}`} />
            </details>
          ))}
          {grouped.ungrouped.length > 0 && (
            <details open className="border border-[#00ff9d]/20">
              <summary className="cursor-pointer px-4 py-3 text-xs text-[#00ff9d] hover:bg-[#00ff9d]/10">
                <span className="font-bold">Ungrouped functions</span>
                <span className="text-[#00ff9d]/60"> · {functionCount(grouped.ungrouped.length)}</span>
              </summary>
              <SummaryTable summaries={grouped.ungrouped} onSelect={onSelect} caption="Functions without a group" />
            </details>
          )}
          {grouped.groups.length === 0 && grouped.ungrouped.length === 0 && (
            <p className="text-xs text-[#00ff9d]/60">No functions to group.</p>
          )}
        </div>
      )}
    </section>
  );
}

interface FunctionHistoryTableProps {
  name: string;
  rows: FunctionRow[];
  onBack: () => void;
}

// Every snapshot's measurement of one function, newest first, so a jump can be traced to its commit.
function FunctionHistoryTableView({ name, rows, onBack }: FunctionHistoryTableProps) {
  const newestFirst = [...rows].reverse();
  const formats = useColumnFormats(rows);
  return (
    <section className="p-6 bg-black/40 border-t border-[#00ff9d]/20" aria-label={`History of ${name}`}>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
        <div>
          <h3 className="text-sm font-bold text-[#00ff9d] uppercase tracking-widest mb-1 flex items-center gap-2">
            <History className="w-4 h-4" /> History: <span className="normal-case">{name}</span>
          </h3>
          <p className="text-[10px] text-[#00ff9d]/50 uppercase">
            Newest first. Changes are against the previous snapshot that contained this function.
          </p>
          <p className="text-[10px] text-[#00ff9d]/50 mt-1 max-w-3xl">{CAP_NOTE}</p>
        </div>
        <button type="button" onClick={onBack} className="glass-button px-4 py-2 flex items-center gap-2 text-xs whitespace-nowrap">
          <ArrowLeft className="w-4 h-4" /> All functions
        </button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse font-mono">
          <thead>
            <tr className="border-b border-[#00ff9d]/20">
              <th className={th} scope="col">Commit</th>
              <th className={th} scope="col">Generated</th>
              {COLUMNS.map(c => <th key={c.key} className={`${th} text-right`} scope="col">{c.label}</th>)}
              <th className={`${th} text-right`} scope="col">Of network cap</th>
            </tr>
          </thead>
          <tbody>
            {newestFirst.map((row, i) => (
              <tr key={`${row.commit}-${i}`} className="border-b border-[#00ff9d]/10">
                <th className={`${td} text-left text-[#00ff9d] font-bold`} scope="row">{formatCommit(row.commit)}</th>
                <td className={`${td} text-[#00ff9d]/70`}>{row.generatedAt ? new Date(row.generatedAt).toLocaleString() : 'not recorded'}</td>
                {row.present ? (
                  <>
                    {COLUMNS.map(c => <MetricCell key={c.key} row={row} metric={c.key} format={formats[c.key]} />)}
                    <td className={`${td} text-right tabular-nums text-[#00ff9d]/70`}>{formatCap(row.pctOfNetworkCap)}</td>
                  </>
                ) : (
                  <td className={`${td} text-[#ff0080] uppercase`} colSpan={COLUMNS.length + 1}>
                    {row.repeated ? REPEATED_NOTE : 'Not in this snapshot'}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export const FunctionsTable = memo(FunctionsTableView);
export const FunctionHistoryTable = memo(FunctionHistoryTableView);
