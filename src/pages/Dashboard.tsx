import { useState, useMemo, useCallback } from 'react';
import { Zap, ChevronDown, Clock, FlaskConical } from 'lucide-react';
import type { SnapshotHistory } from '../api';
import { comparisonRows, functionHistory, functionKey, functionSummaries, hasCpuRegression, MAX_COMPARED, toChartPoints } from '../metrics';
import type { MetricKey } from '../metrics';
import Header from '../components/Header';
import MetricChart from '../components/MetricChart';
import StackedChart from '../components/StackedChart';
import { FunctionHistoryTable, FunctionsTable } from '../components/FunctionTables';
import { EmptyScreen, ErrorScreen, LoadingScreen, RateLimitedScreen } from '../components/StateScreens';
import StatusCards from '../components/StatusCards';
import TelemetryGuide from '../components/TelemetryGuide';
import TrendAlerts from '../components/TrendAlerts';
import { capRuleApplies, findTrends } from '../trends';
import { useHistory } from '../useHistory';
import type { FetchInfo, HistoryState } from '../useHistory';
import type { MetricSeries } from '../components/MetricChart';

// Defined once so the charts' props stay identical between renders (see MetricChart).
const CPU_SERIES: MetricSeries[] = [{ key: 'cpu_instructions', name: 'CPU_INSTRUCTIONS', color: '#00ff9d' }];
const BYTES_SERIES: MetricSeries[] = [
  { key: 'read_bytes', name: 'READ_BYTES', color: '#00ff9d' },
  { key: 'write_bytes', name: 'WRITE_BYTES', color: '#ff0080', dash: '6 4' },
];
const ENTRIES_SERIES: MetricSeries[] = [
  { key: 'read_entries', name: 'ALL_ENTRIES', color: '#00ff9d' },
  { key: 'write_entries', name: 'READ_WRITE_ENTRIES', color: '#ff0080', dash: '6 4' },
];

// Comparing functions, or splitting the total by function, gives each metric its own chart.
const COMPARE_METRICS: { key: MetricKey; title: string; unit: string }[] = [
  { key: 'cpu_instructions', title: 'CPU instructions', unit: 'instructions' },
  { key: 'read_bytes', title: 'Read bytes', unit: 'bytes' },
  { key: 'write_bytes', title: 'Write bytes', unit: 'bytes' },
  { key: 'read_entries', title: 'All footprint entries', unit: 'entries' },
  { key: 'write_entries', title: 'Read-write footprint entries', unit: 'entries' },
];
// One color and one dash pattern per compared function (MAX_COMPARED of each), so lines differ without color.
const COMPARE_COLORS = ['#00ff9d', '#ff0080', '#00b3ff', '#ffd400', '#b266ff'];
const COMPARE_DASHES = [undefined, '8 4', '2 3', '12 3 2 3', '1 6'];

interface HistoryViewProps {
  history: SnapshotHistory;
  fetchInfo: FetchInfo | null;
  isSample: boolean;
  // No names: all functions (the sum). One name: that function. Several: compared side by side.
  selection: string[];
  onSelectionChange: (selection: string[]) => void;
}

// The loaded history, which has at least one snapshot.
function HistoryView({ history, fetchInfo, isSample, selection, onSelectionChange }: HistoryViewProps) {
  const { snapshots } = history;
  const selectedFunction = selection.length === 0 ? 'all' : selection.length === 1 ? selection[0] : null;
  // With all functions selected: the total as one line, or stacked by function.
  const [byFunction, setByFunction] = useState(false);

  const allFunctions = useMemo(
    () => Array.from(new Set(snapshots.flatMap(s => s.functions.map(f => f.name)))),
    [snapshots]
  );
  const chartData = useMemo(
    () => (selectedFunction !== null ? toChartPoints(snapshots, selectedFunction) : []),
    [snapshots, selectedFunction]
  );
  const comparison = useMemo(() => {
    if (selectedFunction !== null) return [];
    const series = selection.map((name, i) => ({ key: functionKey(name), name, color: COMPARE_COLORS[i], dash: COMPARE_DASHES[i] }));
    return COMPARE_METRICS.map(m => ({ ...m, series, data: comparisonRows(snapshots, selection, m.key) }));
  }, [snapshots, selection, selectedFunction]);
  const summaries = useMemo(() => functionSummaries(snapshots), [snapshots]);
  // One history table per selected function: the charts' numbers as text.
  const selectedHistories = useMemo(
    () => selection.map(name => ({ name, rows: functionHistory(snapshots, name) })),
    [snapshots, selection]
  );
  const trends = useMemo(() => findTrends(snapshots), [snapshots]);
  const capRuleUsable = useMemo(() => capRuleApplies(snapshots), [snapshots]);
  const hasRegression = useMemo(() => hasCpuRegression(snapshots), [snapshots]);

  const onSelect = useCallback((name: string) => onSelectionChange(name === 'all' ? [] : [name]), [onSelectionChange]);
  const showAllFunctions = useCallback(() => onSelectionChange([]), [onSelectionChange]);
  const toggleCompared = (name: string) =>
    onSelectionChange(selection.includes(name) ? selection.filter(n => n !== name) : [...selection, name].slice(0, MAX_COMPARED));

  return (
    <div className="animate-in fade-in slide-in-from-bottom-4 duration-700 ease-out fill-mode-both">
      {isSample && (
        <div role="note" aria-label="Sample data" className="glass-panel p-6 mb-8 border border-[#ff0080] bg-[#ff0080]/5 flex items-start gap-4">
          <FlaskConical className="w-6 h-6 text-[#ff0080] shrink-0" />
          <div>
            <h2 className="text-sm font-bold text-[#ff0080] tracking-widest uppercase mb-1">Sample data</h2>
            <p className="text-xs text-[#00ff9d]/80 leading-relaxed">
              These numbers are built-in examples, not measurements of any contract. Enter a data source URL above to load real snapshots.
            </p>
          </div>
        </div>
      )}

      {fetchInfo && (
        <p role="status" aria-label="Fetch time" className="text-[10px] text-[#00ff9d]/60 uppercase mb-4 flex items-center gap-2">
          <Clock className="w-3 h-3 shrink-0" />
          Fetched from GitHub at {fetchInfo.fetchedAt.toLocaleTimeString()}.
          {fetchInfo.freshUntil > fetchInfo.fetchedAt && ` Refreshing before ${fetchInfo.freshUntil.toLocaleTimeString()} reuses this copy, which GitHub marks as fresh until then.`}
        </p>
      )}

      <TelemetryGuide />

      <StatusCards
        latestSnapshot={snapshots[snapshots.length - 1]}
        hasRegression={hasRegression}
        functionCount={allFunctions.length}
      />

      <TrendAlerts trends={trends} capRuleApplies={capRuleUsable} onSelect={onSelect} />

      {/* Charts Section */}
      <div className="glass-panel overflow-hidden">
        <div className="p-6 border-b border-[#00ff9d]/20 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 bg-[#00ff9d]/5">
          <div>
            <h2 className="text-lg font-bold text-[#00ff9d] flex items-center gap-2 uppercase tracking-widest">
              <Zap className="w-5 h-5" />
              RESOURCE_TELEMETRY
            </h2>
            <p className="text-[#00ff9d]/60 text-xs mt-2 uppercase">
              {selectedFunction === 'all'
                ? '> Aggregate cost across all vectors'
                : selectedFunction === null
                  ? `> Comparing: ${selection.join(', ')}`
                  : `> Vector footprint: ${selectedFunction}`}
            </p>
          </div>

          <div className="flex items-center gap-3 w-full sm:w-auto">
            <label htmlFor="function-select" className="text-xs text-[#00ff9d] font-bold uppercase tracking-widest">FILTER_VECTOR:</label>
            <div className="relative w-full sm:w-64">
              <select
                id="function-select"
                value={selectedFunction ?? ''}
                onChange={(e) => onSelect(e.target.value)}
                className="glass-input text-[#00ff9d] text-xs block w-full p-2 pr-10 outline-none appearance-none cursor-pointer uppercase font-mono"
              >
                {selectedFunction === null && (
                  <option value="" disabled className="bg-[#030303]">{selection.length} VECTORS COMPARED</option>
                )}
                <option value="all" className="bg-[#030303]">* ALL_VECTORS (AGGREGATE)</option>
                {allFunctions.map(fn => (
                  <option key={fn} value={fn} className="bg-[#030303]">{'>'} {fn}</option>
                ))}
              </select>
              <ChevronDown className="w-4 h-4 text-[#00ff9d] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            </div>
          </div>
        </div>

        {allFunctions.length > 1 && (
          <fieldset className="px-6 py-4 border-b border-[#00ff9d]/20 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
            <legend className="sr-only">Compare functions</legend>
            <span aria-hidden="true" className="text-[#00ff9d] font-bold uppercase tracking-widest">COMPARE (UP TO {MAX_COMPARED}):</span>
            {allFunctions.map(name => (
              <label key={name} className="flex items-center gap-2 text-[#00ff9d]/80 cursor-pointer">
                <input
                  type="checkbox"
                  className="accent-[#00ff9d]"
                  checked={selection.includes(name)}
                  disabled={!selection.includes(name) && selection.length >= MAX_COMPARED}
                  onChange={() => toggleCompared(name)}
                />
                {name}
              </label>
            ))}
          </fieldset>
        )}

        {selectedFunction === 'all' && (
          <div className="px-6 py-4 border-b border-[#00ff9d]/20 flex flex-wrap items-center gap-3 text-xs">
            <span className="text-[#00ff9d] font-bold uppercase tracking-widest">VIEW:</span>
            <button type="button" aria-pressed={!byFunction} onClick={() => setByFunction(false)} className={`glass-button px-3 py-1 ${byFunction ? 'opacity-60' : ''}`}>Total</button>
            <button type="button" aria-pressed={byFunction} onClick={() => setByFunction(true)} className={`glass-button px-3 py-1 ${byFunction ? '' : 'opacity-60'}`}>By function</button>
            {byFunction && (
              <p role="note" aria-label="Stacked total" className="w-full text-[10px] text-[#00ff9d]/60 uppercase">
                Each bar adds up separate calls, one per function. It is not the cost of one transaction. A commit with any unknown value has no bar.
              </p>
            )}
          </div>
        )}

        {selectedFunction === null ? (
          comparison.map(c => <MetricChart key={c.key} title={c.title} unit={c.unit} data={c.data} series={c.series} />)
        ) : selectedFunction === 'all' && byFunction ? (
          COMPARE_METRICS.map(m => <StackedChart key={m.key} title={m.title} unit={m.unit} metric={m.key} snapshots={snapshots} />)
        ) : (
          <>
            <MetricChart
              title="CPU instructions"
              unit="instructions"
              data={chartData}
              series={CPU_SERIES}
            />
            <MetricChart
              title="Ledger bytes"
              unit="bytes"
              data={chartData}
              series={BYTES_SERIES}
            />
            <MetricChart
              title="Footprint entries"
              unit="entries"
              data={chartData}
              series={ENTRIES_SERIES}
            />
          </>
        )}
        {selectedFunction === 'all' ? (
          <FunctionsTable summaries={summaries} onSelect={onSelect} />
        ) : (
          selectedHistories.map(h => (
            <FunctionHistoryTable key={h.name} name={h.name} rows={h.rows} onBack={showAllFunctions} />
          ))
        )}
      </div>
    </div>
  );
}

function Dashboard() {
  const { source, state, load } = useHistory();
  // Kept here, so the selection survives loading another source.
  const [selection, setSelection] = useState<string[]>([]);

  const content = (current: HistoryState) => {
    switch (current.status) {
      case 'loading': return <LoadingScreen />;
      case 'rate-limited': return <RateLimitedScreen error={current.error} />;
      case 'failed': return <ErrorScreen error={current.error} />;
      case 'empty': return <EmptyScreen />;
      case 'ready': return (
        <HistoryView
          history={current.history}
          fetchInfo={current.fetchInfo}
          isSample={!source}
          selection={selection}
          onSelectionChange={setSelection}
        />
      );
    }
  };

  return (
    <div className="min-h-screen p-4 md:p-8 relative z-10 selection:bg-[#00ff9d] selection:text-black">
      <Header onApplySource={load} />

      <main className="max-w-7xl mx-auto space-y-8 relative z-10 font-mono">
        {content(state)}
      </main>
    </div>
  );
}

export default Dashboard;
