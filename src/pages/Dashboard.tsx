import { useState, useMemo, useCallback } from 'react';
import { Zap, ChevronDown, Clock, FlaskConical } from 'lucide-react';
import type { SnapshotHistory } from '../api';
import { detectRegressions, functionHistory, functionSummaries, snapshotNetwork, summarizeNetworks, toChartPoints } from '../metrics';
import Header from '../components/Header';
import MetricChart from '../components/MetricChart';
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
  { key: 'write_bytes', name: 'WRITE_BYTES', color: '#ff0080', dashed: true },
];
const ENTRIES_SERIES: MetricSeries[] = [
  { key: 'read_entries', name: 'ALL_ENTRIES', color: '#00ff9d' },
  { key: 'write_entries', name: 'READ_WRITE_ENTRIES', color: '#ff0080', dashed: true },
];

interface HistoryViewProps {
  history: SnapshotHistory;
  fetchInfo: FetchInfo | null;
  isSample: boolean;
  selectedNetwork: string | null;
  onSelectNetwork: (network: string) => void;
  selectedFunction: string;
  onSelect: (name: string) => void;
}

// The loaded history, which has at least one snapshot.
function HistoryView({ history, fetchInfo, isSample, selectedNetwork, onSelectNetwork, selectedFunction, onSelect }: HistoryViewProps) {
  const networkGroups = useMemo(() => summarizeNetworks(history.snapshots), [history.snapshots]);
  const defaultNetwork = snapshotNetwork(history.snapshots[history.snapshots.length - 1]);
  const activeNetwork = selectedNetwork !== null && networkGroups.some(g => g.network === selectedNetwork)
    ? selectedNetwork
    : defaultNetwork;

  const snapshots = useMemo(
    () => (networkGroups.length > 1
      ? history.snapshots.filter(s => snapshotNetwork(s) === activeNetwork)
      : history.snapshots),
    [history.snapshots, networkGroups.length, activeNetwork]
  );
  const omittedCount = history.snapshots.length - snapshots.length;

  const allFunctions = useMemo(
    () => Array.from(new Set(snapshots.flatMap(s => s.functions.map(f => f.name)))),
    [snapshots]
  );
  const functionMissingOnNetwork = selectedFunction !== 'all' && !allFunctions.includes(selectedFunction);
  const effectiveFunction = functionMissingOnNetwork ? 'all' : selectedFunction;

  const chartData = useMemo(() => toChartPoints(snapshots, effectiveFunction), [snapshots, effectiveFunction]);
  const summaries = useMemo(() => functionSummaries(snapshots), [snapshots]);
  const selectedHistory = useMemo(
    () => (effectiveFunction !== 'all' ? functionHistory(snapshots, effectiveFunction) : []),
    [snapshots, effectiveFunction]
  );
  const trends = useMemo(() => findTrends(snapshots), [snapshots]);
  const capRuleUsable = useMemo(() => capRuleApplies(snapshots), [snapshots]);
  const regression = useMemo(() => detectRegressions(snapshots), [snapshots]);

  const showAllFunctions = useCallback(() => onSelect('all'), [onSelect]);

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

      {snapshots.length === 0 ? (
        <div role="status" aria-label="No matching snapshots" className="glass-panel p-6 mb-8 border border-[#ff0080] bg-[#ff0080]/5">
          <p className="text-xs text-[#ff0080] uppercase">No snapshots match the selected filters.</p>
        </div>
      ) : (
        <>
          <StatusCards
            latestSnapshot={snapshots[snapshots.length - 1]}
            regression={regression}
            functionCount={allFunctions.length}
          />

          <TrendAlerts trends={trends} capRuleApplies={capRuleUsable} hasEnoughSnapshots={snapshots.length >= 2} onSelect={onSelect} />
        </>
      )}

      {/* Charts Section */}
      <div className="glass-panel overflow-hidden">
        <div className="p-6 border-b border-[#00ff9d]/20 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4 bg-[#00ff9d]/5">
          <div>
            <h2 className="text-lg font-bold text-[#00ff9d] flex items-center gap-2 uppercase tracking-widest">
              <Zap className="w-5 h-5" />
              RESOURCE_TELEMETRY
            </h2>
            <p className="text-[#00ff9d]/60 text-xs mt-2 uppercase">
              {effectiveFunction === 'all' ? '> Aggregate cost across all vectors' : `> Vector footprint: ${effectiveFunction}`}
            </p>
            {functionMissingOnNetwork && (
              <p role="status" className="text-[#ff0080] text-xs mt-2 uppercase">
                Function &quot;{selectedFunction}&quot; is not present on {activeNetwork}; showing all functions.
              </p>
            )}
          </div>

          <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 w-full lg:w-auto">
            {networkGroups.length > 1 && (
              <div className="flex flex-col gap-1 w-full sm:w-auto">
                <div className="flex items-center gap-3 w-full sm:w-auto">
                  <label htmlFor="network-select" className="text-xs text-[#00ff9d] font-bold uppercase tracking-widest">NETWORK:</label>
                  <div className="relative w-full sm:w-72">
                    <select
                      id="network-select"
                      value={activeNetwork}
                      onChange={(e) => onSelectNetwork(e.target.value)}
                      className="glass-input text-[#00ff9d] text-xs block w-full p-2 pr-10 outline-none appearance-none cursor-pointer uppercase font-mono"
                    >
                      {networkGroups.map(g => {
                        const lastTime = g.lastGeneratedAt ? new Date(g.lastGeneratedAt).toLocaleString() : 'unknown';
                        const snapWord = g.count === 1 ? 'snapshot' : 'snapshots';
                        return (
                          <option key={g.network} value={g.network} className="bg-[#030303]">
                            {g.network} ({g.count} {snapWord}, last {lastTime})
                          </option>
                        );
                      })}
                    </select>
                    <ChevronDown className="w-4 h-4 text-[#00ff9d] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  </div>
                </div>
                {omittedCount > 0 && (
                  <p className="text-[10px] text-[#00ff9d]/60 uppercase">
                    {omittedCount} {omittedCount === 1 ? 'snapshot' : 'snapshots'} on other networks hidden.
                  </p>
                )}
              </div>
            )}

            <div className="flex items-center gap-3 w-full sm:w-auto">
              <label htmlFor="function-select" className="text-xs text-[#00ff9d] font-bold uppercase tracking-widest">FILTER_VECTOR:</label>
              <div className="relative w-full sm:w-64">
                <select
                  id="function-select"
                  value={effectiveFunction}
                  onChange={(e) => onSelect(e.target.value)}
                  className="glass-input text-[#00ff9d] text-xs block w-full p-2 pr-10 outline-none appearance-none cursor-pointer uppercase font-mono"
                >
                  <option value="all" className="bg-[#030303]">* ALL_VECTORS (AGGREGATE)</option>
                  {allFunctions.map(fn => (
                    <option key={fn} value={fn} className="bg-[#030303]">{'>'} {fn}</option>
                  ))}
                </select>
                <ChevronDown className="w-4 h-4 text-[#00ff9d] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
            </div>
          </div>
        </div>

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
        {effectiveFunction === 'all' ? (
          <FunctionsTable summaries={summaries} onSelect={onSelect} />
        ) : (
          <FunctionHistoryTable name={effectiveFunction} rows={selectedHistory} onBack={showAllFunctions} />
        )}
      </div>
    </div>
  );
}

function Dashboard() {
  const { source, state, load } = useHistory();
  // Kept here, so the selection survives loading another source.
  const [selectedFunction, setSelectedFunction] = useState<string>('all');
  // Kept while reloading the same source; reset when opening another source.
  const [selectedNetwork, setSelectedNetwork] = useState<string | null>(null);

  const handleApplySource = useCallback((nextSource: string) => {
    if (nextSource !== source) {
      setSelectedNetwork(null);
    }
    load(nextSource);
  }, [source, load]);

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
          selectedNetwork={selectedNetwork}
          onSelectNetwork={setSelectedNetwork}
          selectedFunction={selectedFunction}
          onSelect={setSelectedFunction}
        />
      );
    }
  };

  return (
    <div className="min-h-screen p-4 md:p-8 relative z-10 selection:bg-[#00ff9d] selection:text-black">
      <Header onApplySource={handleApplySource} />

      <main className="max-w-7xl mx-auto space-y-8 relative z-10 font-mono">
        {content(state)}
      </main>
    </div>
  );
}

export default Dashboard;
