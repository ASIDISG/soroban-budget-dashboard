import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import type { KeyboardEvent } from 'react';
import { Activity, CheckCircle2, AlertTriangle, Settings, RefreshCw, Zap, Server, Database, ChevronDown, Info, BookOpen, Clock, FlaskConical, X } from 'lucide-react';
import { fetchSnapshotHistory, githubFetchInfo, RateLimitError } from '../api';
import type { SnapshotHistory } from '../api';
import { clearRecentSources, forgetRecentSource, loadRecentSources, rememberRecentSource } from '../recentSources';
import { functionHistory, functionSummaries, toChartPoints, uniqueFunction } from '../metrics';
import MetricChart from '../components/MetricChart';
import { FunctionHistoryTable, FunctionsTable } from '../components/FunctionTables';
import TrendAlerts from '../components/TrendAlerts';
import { capRuleApplies, findTrends } from '../trends';
import type { MetricSeries } from '../components/MetricChart';
import '../App.css';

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

function Dashboard() {
  const [history, setHistory] = useState<SnapshotHistory | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [selectedFunction, setSelectedFunction] = useState<string>('all');
  const [dataSourceUrl, setDataSourceUrl] = useState<string>('');
  const [tempUrl, setTempUrl] = useState<string>('');
  // Bumped by the refresh button, so applying the same URL again reloads it.
  const [reloadCount, setReloadCount] = useState(0);
  const [fetchInfo, setFetchInfo] = useState<{ fetchedAt: Date; freshUntil: Date } | null>(null);
  const [recentSources, setRecentSources] = useState<string[]>(() => loadRecentSources());
  const [recentOpen, setRecentOpen] = useState(false);
  const [activeRecent, setActiveRecent] = useState(-1);
  const recentContainerRef = useRef<HTMLDivElement>(null);

  // Loading starts true and the apply handler resets it, so the effect only reports the result.
  useEffect(() => {
    let isMounted = true;
    fetchSnapshotHistory(dataSourceUrl)
      .then(data => {
        if (isMounted) {
          setHistory(data);
          setFetchInfo(dataSourceUrl.startsWith('github://') ? githubFetchInfo(dataSourceUrl) : null);
          if (dataSourceUrl) {
            setRecentSources(current => rememberRecentSource(dataSourceUrl, current));
          }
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

  const recentListOpen = recentOpen && recentSources.length > 0;

  const selectRecentSource = (url: string) => {
    setTempUrl(url);
    setRecentOpen(false);
    setActiveRecent(-1);
  };

  const handleRemoveRecent = (url: string) => {
    setRecentSources(current => forgetRecentSource(url, current));
    setActiveRecent(-1);
  };

  const handleClearRecent = () => {
    setRecentSources(clearRecentSources());
    setRecentOpen(false);
    setActiveRecent(-1);
  };

  const handleUrlKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const key = event.key;
    if (key === 'Escape') {
      if (recentListOpen) {
        event.preventDefault();
        setRecentOpen(false);
        setActiveRecent(-1);
      }
      return;
    }
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      if (recentSources.length === 0) return;
      event.preventDefault();
      if (!recentListOpen) {
        setRecentOpen(true);
        setActiveRecent(key === 'ArrowDown' ? 0 : recentSources.length - 1);
        return;
      }
      const delta = key === 'ArrowDown' ? 1 : -1;
      setActiveRecent(index => {
        if (index < 0) return key === 'ArrowDown' ? 0 : recentSources.length - 1;
        return (index + delta + recentSources.length) % recentSources.length;
      });
      return;
    }
    if (key === 'Enter' && recentListOpen && activeRecent >= 0) {
      event.preventDefault();
      selectRecentSource(recentSources[activeRecent]);
    }
  };

  const allFunctions = useMemo(() => {
    if (!history) return [];
    const funcs = new Set<string>();
    history.snapshots.forEach(s => s.functions.forEach(f => funcs.add(f.name)));
    return Array.from(funcs);
  }, [history]);

  const chartData = useMemo(
    () => (history ? toChartPoints(history.snapshots, selectedFunction) : []),
    [history, selectedFunction]
  );

  const summaries = useMemo(() => (history ? functionSummaries(history.snapshots) : []), [history]);

  const selectedHistory = useMemo(
    () => (history && selectedFunction !== 'all' ? functionHistory(history.snapshots, selectedFunction) : []),
    [history, selectedFunction]
  );

  const showAllFunctions = useCallback(() => setSelectedFunction('all'), []);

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
      
      <header className="mb-10 flex flex-col md:flex-row items-start md:items-center justify-between pb-6 gap-6 glass-panel p-6 relative">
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
          
          <div ref={recentContainerRef} className="relative w-full md:w-64">
            <div className="flex overflow-hidden glass-input w-full shadow-inner">
              <input 
                type="text" 
                placeholder="DATASOURCE_URL" 
                role="combobox"
                aria-expanded={recentListOpen}
                aria-controls="recent-data-sources-listbox"
                aria-autocomplete="list"
                aria-activedescendant={recentListOpen && activeRecent >= 0 ? `recent-source-${activeRecent}` : undefined}
                autoComplete="off"
                className="bg-transparent px-4 py-3 outline-none text-xs w-full text-[#00ff9d] placeholder:text-[#00ff9d]/30 font-mono"
                value={tempUrl}
                onChange={(e) => setTempUrl(e.target.value)}
                onFocus={() => {
                  if (recentSources.length > 0) {
                    setRecentOpen(true);
                    setActiveRecent(-1);
                  }
                }}
                onBlur={(event) => {
                  const next = event.relatedTarget;
                  if (!(next instanceof Node) || !recentContainerRef.current?.contains(next)) {
                    setRecentOpen(false);
                    setActiveRecent(-1);
                  }
                }}
                onKeyDown={handleUrlKeyDown}
              />
              <button 
                onClick={handleApplyUrl} 
                className="glass-button px-4 py-3 flex items-center justify-center font-medium border-l border-[#00ff9d]/40"
                aria-label="Refresh Data"
              >
                <RefreshCw className="w-4 h-4" />
              </button>
            </div>
            {recentListOpen && (
              <div className="absolute left-0 right-0 mt-2 z-50 border border-[#00ff9d]/40 p-2 font-mono shadow-[0_0_20px_rgba(0,255,157,0.15)]" style={{ backgroundColor: '#030303' }}>
                <div className="flex items-center justify-between gap-2 px-2 py-1">
                  <p id="recent-sources-heading" className="text-[10px] uppercase tracking-widest text-[#00ff9d]/70">Recent data sources</p>
                  <button
                    type="button"
                    onClick={handleClearRecent}
                    onMouseDown={(event) => event.preventDefault()}
                    className="text-[10px] uppercase tracking-widest text-[#ff0080] hover:underline"
                  >
                    Clear all
                  </button>
                </div>
                <ul
                  id="recent-data-sources-listbox"
                  role="listbox"
                  aria-labelledby="recent-sources-heading"
                  aria-describedby="recent-sources-note"
                  className="mt-1 max-h-64 overflow-y-auto"
                >
                  {recentSources.map((url, index) => (
                    <li key={url} role="presentation" className={`flex items-center gap-1 ${index === activeRecent ? 'bg-[#00ff9d]/15' : ''}`}>
                      <button
                        type="button"
                        id={`recent-source-${index}`}
                        role="option"
                        aria-selected={index === activeRecent}
                        onClick={() => selectRecentSource(url)}
                        onMouseDown={(event) => event.preventDefault()}
                        title={url}
                        className="min-w-0 flex-1 truncate text-left px-2 py-2 text-xs text-[#00ff9d] hover:text-white"
                      >
                        {url}
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove ${url}`}
                        onClick={() => handleRemoveRecent(url)}
                        onMouseDown={(event) => event.preventDefault()}
                        className="shrink-0 p-2 text-[#00ff9d]/60 hover:text-[#ff0080]"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </li>
                  ))}
                </ul>
                <p id="recent-sources-note" className="text-[10px] text-[#00ff9d]/50 px-2 pt-2 border-t border-[#00ff9d]/10 leading-relaxed">
                  Stored only in this browser. Sources with a user name, password or token-like query are not saved.
                </p>
              </div>
            )}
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

            <TrendAlerts trends={trends} capRuleApplies={capRuleUsable} onSelect={setSelectedFunction} />

            {/* Charts Section */}
            <div className="glass-panel overflow-hidden">
              <div className="p-6 border-b border-[#00ff9d]/20 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 bg-[#00ff9d]/5">
                <div>
                  <h2 className="text-lg font-bold text-[#00ff9d] flex items-center gap-2 uppercase tracking-widest">
                    <Zap className="w-5 h-5" />
                    RESOURCE_TELEMETRY
                  </h2>
                  <p className="text-[#00ff9d]/60 text-xs mt-2 uppercase">
                    {selectedFunction === 'all' ? '> Aggregate cost across all vectors' : `> Vector footprint: ${selectedFunction}`}
                  </p>
                </div>
                
                <div className="flex items-center gap-3 w-full sm:w-auto">
                  <label htmlFor="function-select" className="text-xs text-[#00ff9d] font-bold uppercase tracking-widest">FILTER_VECTOR:</label>
                  <div className="relative w-full sm:w-64">
                    <select 
                      id="function-select"
                      value={selectedFunction} 
                      onChange={(e) => setSelectedFunction(e.target.value)}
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
                <FunctionsTable summaries={summaries} onSelect={setSelectedFunction} />
              ) : (
                <FunctionHistoryTable name={selectedFunction} rows={selectedHistory} onBack={showAllFunctions} />
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

export default Dashboard;
