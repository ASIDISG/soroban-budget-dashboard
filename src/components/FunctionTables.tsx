import { memo, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, ListTree, History, X } from 'lucide-react';
import { groupFunctionSummaries } from '../metrics';
import type { FunctionGroup, FunctionGroupSeparator, FunctionRow, FunctionSummary, MetricKey, SnapshotDetail } from '../metrics';
import {
  METRIC_COLUMNS, NOT_IN_LATEST, NOT_IN_SNAPSHOT, REPEATED_NOTE,
  formatCommit,
  functionsTable, historyTable, toCsv, toMarkdown, toPlainText,
} from '../tableExport';
import type { ExportContext, ExportTable } from '../tableExport';
import CopyActions from './CopyActions';
import { Time } from './Time';
import { formatChange, formatDecimal, METRIC_UNITS, numberFormatter } from '../numbers';
import type { ShownNumber } from '../numbers';
import { NumberSettingsContext } from '../numberContext';
import { Num } from './Num';

const COLUMNS = METRIC_COLUMNS;

const GROUPING_OPTIONS: { value: '' | FunctionGroupSeparator; label: string }[] = [
  { value: '', label: 'Off' },
  { value: '_', label: 'Underscore (_)' },
  { value: '.', label: 'Dot (.)' },
  { value: '/', label: 'Slash (/)' },
  { value: '::', label: 'Double colon (::)' },
];

// Copy buttons for a table: Markdown for GitHub, CSV for a spreadsheet, plain text, all from
// the same rows the page shows, in the same order.
function TableCopy({ table, context }: { table: () => ExportTable; context: ExportContext }) {
  const name = table().title;
  return (
    <CopyActions
      prefix="Copy table as"
      options={[
        { label: 'Markdown', description: `Copy the ${name} table as Markdown`, text: () => toMarkdown(table(), context) },
        { label: 'CSV', description: `Copy the ${name} table as CSV`, text: () => toCsv(table()) },
        { label: 'Text', description: `Copy the ${name} table as plain text`, text: () => toPlainText(table(), context) },
      ]}
    />
  );
}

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

// The share on the page; exports keep tableExport's formatCap, which does not round.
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
  context,
}: {
  summaries: FunctionSummary[];
  onSelect: (name: string) => void;
  caption: string;
  context: ExportContext;
}) {
  const formats = useColumnFormats(useMemo(() => summaries.map(s => s.latest), [summaries]));
  return (
    <>
    <div className="px-4 pt-2 pb-1">
      <TableCopy table={() => functionsTable(summaries, caption)} context={context} />
    </div>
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
                {!inLatestSnapshot && <span className="ml-2 text-[#ff0080] uppercase">{NOT_IN_LATEST}</span>}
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
    </>
  );
}

interface FunctionsTableProps {
  summaries: FunctionSummary[];
  onSelect: (name: string) => void;
  // Identifies the data source, so the grouping choice is remembered per source.
  sourceKey: string;
  // Source, network, commit and date written above a copied table.
  context: ExportContext;
}

// Latest measurement of every function in the history; each row opens that function's history.
// Grouping by contract is off by default and only inferred from function names, so it is
// presented as a display choice rather than a property of the snapshot.
function FunctionsTableView({ summaries, onSelect, sourceKey, context }: FunctionsTableProps) {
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
        <SummaryTable summaries={summaries} onSelect={onSelect} caption="All functions" context={context} />
      ) : (
        <div className="space-y-4">
          {grouped.groups.map(group => (
            <details key={group.name} open className="border border-[#00ff9d]/20 bg-[#00ff9d]/5">
              <summary className="cursor-pointer px-4 py-3 text-xs text-[#00ff9d] hover:bg-[#00ff9d]/10">
                <span className="font-bold">{group.name}</span>
                <span className="text-[#00ff9d]/60"> · {functionCount(group.summaries.length)} · {largestChangeText(group)}</span>
              </summary>
              <SummaryTable summaries={group.summaries} onSelect={onSelect} caption={`Functions in ${group.name}`} context={context} />
            </details>
          ))}
          {grouped.ungrouped.length > 0 && (
            <details open className="border border-[#00ff9d]/20">
              <summary className="cursor-pointer px-4 py-3 text-xs text-[#00ff9d] hover:bg-[#00ff9d]/10">
                <span className="font-bold">Ungrouped functions</span>
                <span className="text-[#00ff9d]/60"> · {functionCount(grouped.ungrouped.length)}</span>
              </summary>
              <SummaryTable summaries={grouped.ungrouped} onSelect={onSelect} caption="Functions without a group" context={context} />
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

interface HistoryRowProps {
  row: FunctionRow;
  index: number;
  highlighted: boolean;
  pinned: boolean;
  formats: ColumnFormats;
  onOpen: (index: number) => void;
}

// Memoized, so moving the highlight re-renders only the row it leaves and the row it reaches.
const HistoryRow = memo(function HistoryRow({ row, index, highlighted, pinned, formats, onOpen }: HistoryRowProps) {
  return (
    <tr
      aria-current={pinned ? 'true' : undefined}
      className={`border-b border-[#00ff9d]/10 ${highlighted ? 'bg-[#00ff9d]/15 outline outline-1 outline-[#00ff9d]' : ''}`}
    >
      <th className={`${td} text-left`} scope="row">
        <button
          type="button"
          onClick={() => onOpen(index)}
          className="flex items-center gap-1 text-[#00ff9d] font-bold hover:underline"
          aria-label={`Open details of commit ${formatCommit(row.commit)}`}
        >
          {formatCommit(row.commit)}
          <ChevronRight className="w-3 h-3" />
        </button>
      </th>
      <td className={`${td} text-[#00ff9d]/70`}><Time value={row.generatedAt} /></td>
      {row.present ? (
        <>
          {COLUMNS.map(c => <MetricCell key={c.key} row={row} metric={c.key} format={formats[c.key]} />)}
          <td className={`${td} text-right tabular-nums text-[#00ff9d]/70`}>{formatCap(row.pctOfNetworkCap)}</td>
        </>
      ) : (
        <td className={`${td} text-[#ff0080] uppercase`} colSpan={COLUMNS.length + 1}>
          {row.repeated ? REPEATED_NOTE : NOT_IN_SNAPSHOT}
        </td>
      )}
    </tr>
  );
});

interface FunctionHistoryTableProps {
  name: string;
  rows: FunctionRow[];
  onBack: () => void;
  context: ExportContext;
  // Snapshot index of the commit highlighted on the charts, and of the one chosen for comparison.
  highlightedIndex: number | null;
  pinnedIndex: number | null;
  onOpen: (index: number) => void;
}

// Every snapshot's measurement of one function, newest first, so a jump can be traced to its commit.
function FunctionHistoryTableView({ name, rows, onBack, context, highlightedIndex, pinnedIndex, onOpen }: FunctionHistoryTableProps) {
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
      <div className="mb-3">
        <TableCopy table={() => historyTable(name, rows)} context={context} />
        <p className="text-[10px] text-[#00ff9d]/50 mt-1">Markdown and text start with one sentence summing up the history.</p>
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
            {newestFirst.map((row, i) => {
              const index = rows.length - 1 - i;
              return (
                <HistoryRow
                  key={`${row.commit}-${i}`}
                  row={row}
                  index={index}
                  highlighted={index === highlightedIndex}
                  pinned={index === pinnedIndex}
                  formats={formats}
                  onOpen={onOpen}
                />
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function notRecorded(value: string): string {
  return value === '' ? 'not recorded' : value;
}

interface SnapshotDetailsProps {
  detail: SnapshotDetail;
  index: number;
  count: number;
  onMove: (index: number) => void;
  onClose: () => void;
}

// One snapshot's metadata and every function's values, opened from a chart point or a history row.
// Escape or the close button releases the commit; the opener returns focus to the chart.
export function SnapshotDetails({ detail, index, count, onMove, onClose }: SnapshotDetailsProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const formats = useColumnFormats(useMemo(() => detail.functions.map(f => f.row), [detail]));
  const title = `Snapshot ${notRecorded(detail.commit.substring(0, 7))}`;
  return (
    <section
      role="dialog"
      aria-labelledby="snapshot-details-title"
      className="p-6 bg-black/60 border-t-2 border-white/60"
      onKeyDown={e => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 mb-4">
        <div>
          <h3 id="snapshot-details-title" ref={heading} tabIndex={-1} className="text-sm font-bold text-white uppercase tracking-widest mb-2 outline-none">
            {title} <span className="text-[#00ff9d]/60 font-normal">({index + 1} of {count})</span>
          </h3>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[10px] uppercase text-[#00ff9d]/70">
            <dt>Commit</dt><dd className="text-white normal-case break-all">{notRecorded(detail.commit)}</dd>
            <dt>Generated</dt><dd className="text-white"><Time value={detail.generatedAt} /></dd>
            <dt>Network</dt><dd className="text-white">{notRecorded(detail.network)}</dd>
            <dt>Schema</dt><dd className="text-white">{notRecorded(detail.schemaVersion)}</dd>
          </dl>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => onMove(index - 1)} disabled={index === 0} className="glass-button px-3 py-2 flex items-center gap-1 text-xs disabled:opacity-30" aria-label="Previous snapshot">
            <ChevronLeft className="w-4 h-4" /> Prev
          </button>
          <button type="button" onClick={() => onMove(index + 1)} disabled={index === count - 1} className="glass-button px-3 py-2 flex items-center gap-1 text-xs disabled:opacity-30" aria-label="Next snapshot">
            Next <ChevronRight className="w-4 h-4" />
          </button>
          <button type="button" onClick={onClose} className="glass-button px-3 py-2 flex items-center gap-1 text-xs" aria-label="Close snapshot details">
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
      {detail.functions.length === 0 ? (
        <p className="text-xs text-[#00ff9d]/60 uppercase">No functions recorded in this snapshot.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse font-mono">
            <thead>
              <tr className="border-b border-[#00ff9d]/20">
                <th className={th} scope="col">Function</th>
                {COLUMNS.map(c => <th key={c.key} className={`${th} text-right`} scope="col">{c.label}</th>)}
                <th className={`${th} text-right`} scope="col">Of network cap</th>
              </tr>
            </thead>
            <tbody>
              {detail.functions.map(({ name, row }) => (
                <tr key={name} className="border-b border-[#00ff9d]/10">
                  <th className={`${td} text-left text-[#00ff9d] font-bold`} scope="row">{name}</th>
                  {row.present ? (
                    <>
                      {COLUMNS.map(c => <MetricCell key={c.key} row={row} metric={c.key} format={formats[c.key]} />)}
                      <td className={`${td} text-right tabular-nums text-[#00ff9d]/70`}>{formatCap(row.pctOfNetworkCap)}</td>
                    </>
                  ) : (
                    <td className={`${td} text-[#ff0080] uppercase`} colSpan={COLUMNS.length + 1}>{REPEATED_NOTE}</td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export const FunctionsTable = memo(FunctionsTableView);
export const FunctionHistoryTable = memo(FunctionHistoryTableView);
