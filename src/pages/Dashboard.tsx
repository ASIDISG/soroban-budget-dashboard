import { useState, useEffect, useMemo, useCallback } from 'react';
import { Activity, CheckCircle2, AlertTriangle, Settings, RefreshCw, Zap, Server, Database, ChevronDown, Info, BookOpen, Clock, FlaskConical } from 'lucide-react';
import { fetchSnapshotHistory, githubFetchInfo, RateLimitError } from '../api';
import type { SnapshotHistory } from '../api';
import { comparisonRows, functionHistory, functionKey, functionSummaries, MAX_COMPARED, toChartPoints, uniqueFunction } from '../metrics';
import type { MetricKey } from '../metrics';
import MetricChart from '../components/MetricChart';
import StackedChart from '../components/StackedChart';
import { FunctionHistoryTable, FunctionsTable } from '../components/FunctionTables';
import TrendAlerts from '../components/TrendAlerts';
import { capRuleApplies, findTrends } from '../trends';
import type { MetricSeries } from '../components/MetricChart';
import '../App.css';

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

function Dashboard() {
  const [history, setHistory] = useState<SnapshotHistory | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  // No names: all functions (the sum). One name: that function. Several: compared side by side.
  const [selection, setSelection] = useState<string[]>([]);
  const selectedFunction = selection.length === 0 ? 'all' : selection.length === 1 ? selection[0] : null;
  // With all functions selected: the total as one line, or stacked by function.
  const [byFunction, setByFunction] = useState(false);
  const [dataSourceUrl, setDataSourceUrl] = useState<string>('');
  const [tempUrl, setTempUrl] = useState<string>('');
  // Bumped by the refresh button, so applying the same URL again reloads it.
  const [reloadCount, setReloadCount] = useState(0);
  const [fetchInfo, setFetchInfo] = useState<{ fetchedAt: Date; freshUntil: Date } | null>(null);

  // Loading starts true and the apply handler resets it, so the effect only reports the result.
  useEffect(() => {
    let isMounted = true;
    fetchSnapshotHistory(dataSourceUrl)
      .then(data => {
        if (isMounted) {
          setHistory(data);
          setFetchInfo(dataSourceUrl.startsWith('github://') ? githubFetchInfo(dataSourceUrl) : null);
          setLoading(false);
        }
      })
      .catch(err => {
        if (isMounted) {
          setError(err instanceof Error ? err : new Error(String(err)));
          setLoading(false);
        }
      });
    return () => { isMounted = false };
  }, [dataSourceUrl, reloadCount]);

  const handleApplyUrl = () => {
    setLoading(true);
    setError(null);
    setDataSourceUrl(tempUrl);
    setReloadCount(count => count + 1);
  };

  const allFunctions = useMemo(() => {
    if (!history) return [];
    const funcs = new Set<string>();
    history.snapshots.forEach(s => s.functions.forEach(f => funcs.add(f.name)));
    return Array.from(funcs);
  }, [history]);

  const chartData = useMemo(
    () => (history && selectedFunction !== null ? toChartPoints(history.snapshots, selectedFunction) : []),
    [history, selectedFunction]
  );

  const comparison = useMemo(() => {
    if (!history || selectedFunction !== null) return [];
    const series = selection.map((name, i) => ({ key: functionKey(name), name, color: COMPARE_COLORS[i], dash: COMPARE_DASHES[i] }));
    return COMPARE_METRICS.map(m => ({ ...m, series, data: comparisonRows(history.snapshots, selection, m.key) }));
  }, [history, selection, selectedFunction]);

  const summaries = useMemo(() => (history ? functionSummaries(history.snapshots) : []), [history]);

  // One history table per selected function: the charts' numbers as text.
  const selectedHistories = useMemo(
    () => (history ? selection.map(name => ({ name, rows: functionHistory(history.snapshots, name) })) : []),
    [history, selection]
  );

  const selectOne = useCallback((name: string) => setSelection(name === 'all' ? [] : [name]), []);
  const showAllFunctions = useCallback(() => setSelection([]), []);
  const toggleCompared = (name: string) =>
    setSelection(current => (current.includes(name) ? current.filter(n => n !== name) : [...current, name].slice(0, MAX_COMPARED)));

  const trends = useMemo(() => (history ? findTrends(history.snapshots) : []), [history]);
  const capRuleUsable = useMemo(() => (history ? capRuleApplies(history.snapshots) : false), [history]);

  const latestSnapshot = history?.snapshots[history.snapshots.length - 1];
  const previousSnapshot = history?.snapshots[history.snapshots.length - 2];
  
  const regressionStatus = useMemo(() => {
    if (!latestSnapshot || !previousSnapshot) return 'Clear';
    let hasRegression = false;
    latestSnapshot.functions.forEach(entry => {
      const f = uniqueFunction(latestSnapshot, entry.name);
      const prevF = uniqueFunction(previousSnapshot, entry.name);
      if (f && prevF && f.cpu_instructions > prevF.cpu_instructions * 1.1) {
        hasRegression = true;
      }
    });
    return hasRegression ? 'Regression Detected' : 'Clear';
  }, [latestSnapshot, previousSnapshot]);

  return (
    <div className="min-h-screen p-4 md:p-8 relative z-10 selection:bg-[#00ff9d] selection:text-black">
      
      <header className="mb-10 flex flex-col md:flex-row items-start md:items-center justify-between pb-6 gap-6 glass-panel p-6 relative overflow-hidden">
        <div className="flex items-center gap-4 relative z-10 min-w-0 max-w-full md:shrink-0">
          <div className="shrink-0 bg-[#00ff9d]/10 p-3 border border-[#00ff9d]/30 shadow-[0_0_15px_rgba(0,255,157,0.3)]">
            <Activity className="w-8 h-8 text-[#00ff9d]" />
          </div>
          <div className="min-w-0">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-wider sm:tracking-widest break-words text-[#00ff9d] uppercase" style={{ textShadow: '0 0 10px rgba(0,255,157,0.5)' }}>SYS.BudgetGate</h1>
            <p className="text-xs text-[#00ff9d]/70 font-mono tracking-widest uppercase mt-1">Soroban Resource Monitor_v2.0</p>
          </div>
        </div>
        
        <div className="flex items-center gap-4 text-sm w-full md:w-auto relative z-10 flex-wrap">
          <a 
            href="https://budgetgate.github.io/docs/dashboard/"
            target="_blank"
            rel="noopener noreferrer"
            className="glass-button px-4 py-3 flex items-center justify-center gap-2 whitespace-nowrap"
          >
            <BookOpen className="w-4 h-4" />
            READ DOCS
          </a>
          
          <div className="flex overflow-hidden glass-input w-full md:w-64 shadow-inner">
            <input 
              type="text" 
              placeholder="DATASOURCE_URL" 
              className="bg-transparent px-4 py-3 outline-none text-xs w-full text-[#00ff9d] placeholder:text-[#00ff9d]/30 font-mono"
              value={tempUrl}
              onChange={(e) => setTempUrl(e.target.value)}
            />
            <button 
              onClick={handleApplyUrl} 
              className="glass-button px-4 py-3 flex items-center justify-center font-medium border-l border-[#00ff9d]/40"
              aria-label="Refresh Data"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto space-y-8 relative z-10 font-mono">
        {loading ? (
          <div className="glass-panel flex flex-col items-center justify-center h-80 text-[#00ff9d]">
            <RefreshCw className="w-10 h-10 animate-spin mb-6 text-[#00ff9d]" />
            <p className="text-sm tracking-widest uppercase animate-pulse">Establishing connection...</p>
          </div>
        ) : error instanceof RateLimitError ? (
          <div className="glass-panel p-12 text-center text-[#00ff9d]">
            <Clock className="w-12 h-12 mx-auto mb-4 opacity-60" />
            <h2 className="text-xl font-bold mb-2 tracking-widest uppercase">RATE_LIMITED</h2>
            <p className="text-sm text-[#00ff9d]/80">{error.message}</p>
            <p className="text-sm text-[#00ff9d]/80 mt-2">
              {error.retryAt ? `Try again after ${error.retryAt.toLocaleString()}.` : 'Try again later.'}
            </p>
          </div>
        ) : error ? (
          <div className="bg-[#ff0080]/10 border border-[#ff0080] p-8 text-center text-[#ff0080] backdrop-blur-xl shadow-[0_0_30px_rgba(255,0,128,0.2)]">
            <AlertTriangle className="w-12 h-12 mx-auto mb-4 text-[#ff0080] animate-pulse" />
            <h2 className="text-xl font-bold mb-2 tracking-widest uppercase">CRITICAL SYSTEM ERROR</h2>
            <p className="text-[#ff0080]/80 text-sm">{error.message}</p>
          </div>
        ) : !history || history.snapshots.length === 0 ? (
          <div className="glass-panel p-12 text-center text-[#00ff9d]/50">
            <Settings className="w-12 h-12 mx-auto mb-4 opacity-40" />
            <h2 className="text-xl font-bold text-[#00ff9d] mb-2 tracking-widest uppercase">NO_DATA_STREAM</h2>
            <p className="text-sm">Connect a valid source to initialize visualizer.</p>
          </div>
        ) : (
          <div className="animate-in fade-in slide-in-from-bottom-4 duration-700 ease-out fill-mode-both">
            {!dataSourceUrl && (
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

            {/* Info Section */}
            <div className="glass-panel p-6 mb-8 border border-[#00ff9d]/30 bg-black/40 relative overflow-hidden group">
              <div className="absolute inset-0 bg-gradient-to-r from-[#00ff9d]/5 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-500"></div>
              <div className="flex items-center gap-2 text-[#00ff9d] mb-4 relative z-10">
                <Info className="w-5 h-5" />
                <h2 className="text-sm font-bold tracking-widest uppercase">SYS.MANUAL // Telemetry Guide</h2>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-xs text-[#00ff9d]/80 font-mono leading-relaxed relative z-10">
                <div className="bg-[#00ff9d]/5 p-4 border-l-2 border-[#00ff9d]">
                  <p><strong className="text-[#00ff9d] block mb-1 uppercase tracking-wider">CPU_INSTRUCTIONS:</strong> Soroban limits the total compute operations per transaction to ensure network stability. High CPU usage means your smart contract is computationally expensive and will cost more fees to execute.</p>
                </div>
                <div className="bg-[#00ff9d]/5 p-4 border-l-2 border-[#00ff9d]">
                  <p><strong className="text-[#00ff9d] block mb-1 uppercase tracking-wider">READ_BYTES / WRITE_BYTES:</strong> Ledger data read from disk and written by the transaction. Since protocol 23, read bytes leave out reads of live contract storage, so a new storage read may not move this number.</p>
                </div>
                <div className="bg-[#ff0080]/5 p-4 border-l-2 border-[#ff0080]">
                  <p><strong className="text-[#ff0080] block mb-1 uppercase tracking-wider">FOOTPRINT ENTRIES:</strong> Ledger entries the transaction touches: all footprint entries, and the read-write ones among them. These show added contract-storage access that read bytes miss.</p>
                </div>
              </div>
            </div>

            {/* Status Cards */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
              <div className="glass-panel p-6 flex flex-col justify-center relative overflow-hidden group hover:border-[#00ff9d] transition-all duration-300">
                <div className="flex items-center gap-3 mb-3 text-[#00ff9d]">
                  <Database className="w-5 h-5" />
                  <h3 className="font-bold text-xs tracking-widest uppercase">SYS.LATEST_COMMIT</h3>
                </div>
                <p className="text-3xl font-bold text-white tracking-tight mb-1">{latestSnapshot?.commit_sha.substring(0, 7)}</p>
                <p className="text-[10px] text-[#00ff9d]/50 uppercase mt-1">Most recent code snapshot analyzed.</p>
                <p className="text-xs text-[#00ff9d]/60 mt-2 uppercase">GEN_TIME: {new Date(latestSnapshot?.generated_at || '').toLocaleString()}</p>
              </div>

              <div className={`glass-panel p-6 flex items-center justify-between relative overflow-hidden group transition-all duration-300 ${regressionStatus === 'Clear' ? 'border-[#00ff9d]/40 shadow-[0_0_15px_rgba(0,255,157,0.1)]' : 'border-[#ff0080] shadow-[0_0_30px_rgba(255,0,128,0.3)] bg-[#ff0080]/5'}`}>
                <div className="relative z-10 flex flex-col justify-center">
                  <div className={`flex items-center gap-3 mb-3 ${regressionStatus === 'Clear' ? 'text-[#00ff9d]' : 'text-[#ff0080]'}`}>
                    <Activity className="w-5 h-5" />
                    <h3 className="font-bold text-xs tracking-widest uppercase">SYS.REGRESSION_STATE</h3>
                  </div>
                  <p className={`text-xl font-bold tracking-widest uppercase mb-1 ${regressionStatus === 'Clear' ? 'text-[#00ff9d]' : 'text-[#ff0080] animate-pulse'}`}>
                    {regressionStatus}
                  </p>
                  <p className={`text-[10px] uppercase mt-1 ${regressionStatus === 'Clear' ? 'text-[#00ff9d]/50' : 'text-[#ff0080]/60'}`}>
                    Monitors resource usage spikes {'>'}10%.
                  </p>
                </div>
                <div className="relative z-10">
                  {regressionStatus === 'Clear' ? (
                    <CheckCircle2 className="w-12 h-12 text-[#00ff9d]/40" />
                  ) : (
                    <AlertTriangle className="w-12 h-12 text-[#ff0080]/70" />
                  )}
                </div>
              </div>

              <div className="glass-panel p-6 flex flex-col justify-center relative overflow-hidden group hover:border-[#00ff9d] transition-all duration-300">
                <div className="flex items-center gap-3 mb-3 text-[#00ff9d]">
                  <Server className="w-5 h-5" />
                  <h3 className="font-bold text-xs tracking-widest uppercase">SYS.TRACKED_FNS</h3>
                </div>
                <p className="text-3xl font-bold text-white tracking-tight mb-1">{allFunctions.length} <span className="text-sm text-[#00ff9d] uppercase tracking-widest">Active</span></p>
                <p className="text-[10px] text-[#00ff9d]/50 uppercase mt-1">Smart contract functions currently profiled.</p>
              </div>
            </div>

            <TrendAlerts trends={trends} capRuleApplies={capRuleUsable} onSelect={selectOne} />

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
                      onChange={(e) => selectOne(e.target.value)}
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
              ) : selectedFunction === 'all' && byFunction && history ? (
                COMPARE_METRICS.map(m => <StackedChart key={m.key} title={m.title} unit={m.unit} metric={m.key} snapshots={history.snapshots} />)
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
                <FunctionsTable summaries={summaries} onSelect={selectOne} />
              ) : (
                selectedHistories.map(h => (
                  <FunctionHistoryTable key={h.name} name={h.name} rows={h.rows} onBack={showAllFunctions} />
                ))
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

export default Dashboard;
