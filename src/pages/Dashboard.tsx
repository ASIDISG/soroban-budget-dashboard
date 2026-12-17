import { useState, useMemo, useCallback } from 'react';
import { Zap, Clock, FlaskConical } from 'lucide-react';
import type { SnapshotHistory } from '../api';
import { functionHistory, functionSummaries, hasCpuRegression, toChartPoints } from '../metrics';
import Header from '../components/Header';
import MetricChart from '../components/MetricChart';
import FunctionPicker from '../components/FunctionPicker';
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
  selectedFunction: string;
  onSelect: (name: string) => void;
  sourceKey: string;
}

// The loaded history, which has at least one snapshot.
function HistoryView({ history, fetchInfo, isSample, selectedFunction, onSelect, sourceKey }: HistoryViewProps) {
  const { snapshots } = history;

  const allFunctions = useMemo(
    () => Array.from(new Set(snapshots.flatMap(s => s.functions.map(f => f.name)))),
    [snapshots]
  );
  const chartData = useMemo(() => toChartPoints(snapshots, selectedFunction), [snapshots, selectedFunction]);
  const summaries = useMemo(() => functionSummaries(snapshots), [snapshots]);
  const selectedHistory = useMemo(
    () => (selectedFunction !== 'all' ? functionHistory(snapshots, selectedFunction) : []),
    [snapshots, selectedFunction]
  );
  const trends = useMemo(() => findTrends(snapshots), [snapshots]);
  const capRuleUsable = useMemo(() => capRuleApplies(snapshots), [snapshots]);
  const hasRegression = useMemo(() => hasCpuRegression(snapshots), [snapshots]);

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
              {selectedFunction === 'all' ? '> Aggregate cost across all vectors' : <>&gt; Vector footprint: <span className="normal-case">{selectedFunction}</span></>}
            </p>
          </div>

          <FunctionPicker
            summaries={summaries}
            selectedFunction={selectedFunction}
            onSelect={onSelect}
          />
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
        {selectedFunction === 'all' ? (
          <FunctionsTable summaries={summaries} onSelect={onSelect} sourceKey={sourceKey} />
        ) : (
          <FunctionHistoryTable name={selectedFunction} rows={selectedHistory} onBack={showAllFunctions} />
        )}
      </div>
    </div>
  );
}

function Dashboard() {
  const { source, state, load } = useHistory();
  // Kept here, so the selection survives loading another source.
  const [selectedFunction, setSelectedFunction] = useState<string>('all');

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
          selectedFunction={selectedFunction}
          onSelect={setSelectedFunction}
          sourceKey={source || 'sample-data'}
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
