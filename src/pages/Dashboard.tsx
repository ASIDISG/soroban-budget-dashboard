import { useState, useMemo, useCallback, useContext, useRef } from 'react';
import { ChevronDown, Zap, Clock, FlaskConical, ScanSearch } from 'lucide-react';
import type { SnapshotHistory } from '../api';
import { comparisonRows, functionHistory, functionKey, functionSummaries, detectRegressions, MAX_COMPARED, METRIC_KEYS, snapshotDetail, snapshotNetwork, summarizeNetworks, toChartPoints, toRelativePoints } from '../metrics';
import type { ChartPoint, MetricKey } from '../metrics';
import Header from '../components/Header';
import ErrorBoundary from '../components/ErrorBoundary';
import CompareProjects from '../components/CompareProjects';
import HistoryRange from '../components/HistoryRange';
import type { IndexRange } from '../components/HistoryRange';
import MetricChart from '../components/MetricChart';
import FunctionPicker from '../components/FunctionPicker';
import StackedChart from '../components/StackedChart';
import { FunctionHistoryTable, FunctionsTable, SnapshotDetails } from '../components/FunctionTables';
import { EmptyScreen, ErrorScreen, LoadingScreen, RateLimitedScreen } from '../components/StateScreens';
import StatusCards from '../components/StatusCards';
import TelemetryGuide from '../components/TelemetryGuide';
import TrendAlerts from '../components/TrendAlerts';
import TopMovers from '../components/TopMovers';
import FunctionChanges from '../components/FunctionChanges';
import ReleaseSummary from '../components/ReleaseSummary';
import SingleSnapshotGuide from '../components/SingleSnapshotGuide';
import { NumberControls } from '../components/Num';
import { NumberSettingsContext } from '../numberContext';
import { loadNumberSettings, saveNumberSettings } from '../numbers';
import type { NumberSettings } from '../numbers';
import { copyExactNumbers } from '../copyNumbers';
import { Time, TimeControls } from '../components/Time';
import { TimeSettingsContext } from '../timeContext';
import { formatTime, loadTimeSettings, saveTimeSettings } from '../time';
import type { TimeSettings } from '../time';
import { capRuleApplies, findTrends } from '../trends';
import { clearRecentSources, forgetRecentSource, loadRecentSources, rememberRecentSource } from '../recentSources';
import { useHistory } from '../useHistory';
import type { FetchInfo, HistoryState } from '../useHistory';
import type { MetricSeries } from '../components/MetricChart';
import type { ExportContext } from '../tableExport';
import AxisModeSwitch from '../components/AxisModeSwitch';
import { DEFAULT_AXIS_MODE, loadAxisModes, saveAxisModes } from '../axis';
import type { AxisMode, AxisModes } from '../axis';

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
// Each chart keeps its own axis choice. The total CPU chart and the comparison's share one.
const TOTAL_CHART_IDS = ['cpu_instructions', 'bytes', 'entries'];
const COMPARE_CHART_IDS: string[] = COMPARE_METRICS.map(m => m.key);
const ALL_CHART_IDS = [...new Set([...TOTAL_CHART_IDS, ...COMPARE_CHART_IDS])];

const announced = new Intl.NumberFormat('en-US');

// Read once to screen readers when a commit is chosen; unknown values are said as such, never as 0.
function announcement(point: ChartPoint): string {
  const say = (value: number | null) => (value === null ? 'not reported' : announced.format(value));
  return `Commit ${point.commit || 'not recorded'} selected. CPU instructions ${say(point.cpu_instructions)}; `
    + `read bytes ${say(point.read_bytes)}; write bytes ${say(point.write_bytes)}; `
    + `all entries ${say(point.read_entries)}; read-write entries ${say(point.write_entries)}.`;
}

interface HistoryViewProps {
  history: SnapshotHistory;
  fetchInfo: FetchInfo | null;
  isSample: boolean;
  // No names: all functions (the sum). One name: that function. Several: compared side by side.
  selection: string[];
  onSelectionChange: (selection: string[]) => void;
  // The section of the history the charts show; null is the whole history.
  range: IndexRange | null;
  onRangeChange: (range: IndexRange | null) => void;
  // Charts show percent change since the first visible snapshot instead of absolute values.
  relative: boolean;
  onRelativeChange: (relative: boolean) => void;
  // The vertical axis the reader chose, by chart; a chart with no choice uses its default.
  axisModes: AxisModes;
  onAxisModesChange: (chartIds: string[], mode: AxisMode) => void;
  sourceKey: string;
  // The network whose snapshots are shown; null is the newest snapshot's network.
  selectedNetwork: string | null;
  onSelectNetwork: (network: string) => void;
}

// The loaded history, which has at least one snapshot.
function HistoryView({ history, fetchInfo, isSample, selection: requestedSelection, onSelectionChange, range, onRangeChange, relative, onRelativeChange, axisModes, onAxisModesChange, sourceKey, selectedNetwork, onSelectNetwork }: HistoryViewProps) {
  // Only recorded networks are offered: a snapshot without one (written before core recorded it)
  // does not split the history, and with two or more networks it is hidden, since it cannot be placed.
  const recorded = useMemo(() => history.snapshots.filter(s => s.network), [history.snapshots]);
  const networkGroups = useMemo(() => summarizeNetworks(recorded), [recorded]);
  const defaultNetwork = snapshotNetwork(recorded[recorded.length - 1] ?? history.snapshots[history.snapshots.length - 1]);
  const activeNetwork = selectedNetwork !== null && networkGroups.some(g => g.network === selectedNetwork)
    ? selectedNetwork
    : defaultNetwork;
  // With more than one network, only the chosen network's snapshots are shown and compared (#116).
  const snapshots = useMemo(
    () => (networkGroups.length > 1
      ? history.snapshots.filter(s => s.network === activeNetwork)
      : history.snapshots),
    [history.snapshots, networkGroups.length, activeNetwork]
  );
  const omittedCount = history.snapshots.length - snapshots.length;
  // An <option> holds text only, so the network list formats its times here, as <Time> would.
  const timeSettings = useContext(TimeSettingsContext);
  const now = Date.now();
  // A function the chosen network never measured is dropped from the selection.
  const selection = useMemo(() => {
    const measured = new Set(snapshots.flatMap(s => s.functions.map(f => f.name)));
    return requestedSelection.every(name => measured.has(name)) ? requestedSelection : requestedSelection.filter(name => measured.has(name));
  }, [snapshots, requestedSelection]);
  const droppedSelection = useMemo(() => requestedSelection.filter(name => !selection.includes(name)), [requestedSelection, selection]);
  // A range from another history may not fit this one.
  const visibleRange = useMemo<IndexRange>(
    () => (range && range.endIndex < snapshots.length ? range : { startIndex: 0, endIndex: snapshots.length - 1 }),
    [range, snapshots.length]
  );
  const zoomed = visibleRange.startIndex > 0 || visibleRange.endIndex < snapshots.length - 1;
  // Charts draw the visible section only; alerts, cards and tables keep the whole history.
  const visibleSnapshots = useMemo(
    () => snapshots.slice(visibleRange.startIndex, visibleRange.endIndex + 1),
    [snapshots, visibleRange]
  );
  // The range panel's overview: total CPU over the whole history.
  const panorama = useMemo(() => toChartPoints(snapshots, 'all'), [snapshots]);
  const selectedFunction = selection.length === 0 ? 'all' : selection.length === 1 ? selection[0] : null;
  // With all functions selected: the total as one line, or stacked by function.
  const [byFunction, setByFunction] = useState(false);
  const stacked = selectedFunction === 'all' && byFunction;

  const allFunctions = useMemo(
    () => Array.from(new Set(snapshots.flatMap(s => s.functions.map(f => f.name)))),
    [snapshots]
  );
  const chartData = useMemo(
    () => (selectedFunction !== null ? toChartPoints(visibleSnapshots, selectedFunction) : []),
    [visibleSnapshots, selectedFunction]
  );
  const comparison = useMemo(() => {
    if (selectedFunction !== null) return [];
    const series = selection.map((name, i) => ({ key: functionKey(name), name, color: COMPARE_COLORS[i], dash: COMPARE_DASHES[i] }));
    return COMPARE_METRICS.map(m => {
      const data = comparisonRows(visibleSnapshots, selection, m.key);
      if (!relative) return { ...m, series, data, bases: undefined };
      const shown = toRelativePoints(data, series.map(s => s.key));
      return { ...m, series, data: shown.points, bases: shown.bases };
    });
  }, [visibleSnapshots, selection, selectedFunction, relative]);
  const relativeData = useMemo(() => (relative ? toRelativePoints(chartData, METRIC_KEYS) : null), [relative, chartData]);
  const shownData = relativeData ? relativeData.points : chartData;
  const bases = relativeData?.bases;
  const summaries = useMemo(() => functionSummaries(snapshots), [snapshots]);
  // One history table per selected function: the charts' numbers as text.
  const selectedHistories = useMemo(
    () => selection.map(name => ({ name, rows: functionHistory(snapshots, name) })),
    [snapshots, selection]
  );
  // Written above a copied table: where the numbers come from.
  const exportContext = useMemo<ExportContext>(() => {
    const latest = snapshots[snapshots.length - 1];
    return { source: sourceKey, commit: latest.commit_sha.substring(0, 7), generatedAt: latest.generated_at, network: latest.network };
  }, [snapshots, sourceKey]);
  const trends = useMemo(() => findTrends(snapshots), [snapshots]);
  const capRuleUsable = useMemo(() => capRuleApplies(snapshots), [snapshots]);
  const regression = useMemo(() => detectRegressions(snapshots), [snapshots]);

  // Snapshot indexes into the whole history: the commit under the pointer on any chart, and the
  // one chosen for comparison, which stays marked and opens its details until it is released.
  // Each is kept with its history, so a newly loaded history starts with neither.
  const [hovered, setHovered] = useState<{ history: SnapshotHistory; index: number } | null>(null);
  const [pinned, setPinned] = useState<{ history: SnapshotHistory; index: number } | null>(null);
  const hoveredIndex = hovered?.history === history ? hovered.index : null;
  const pinnedIndex = pinned?.history === history ? pinned.index : null;
  const returnFocus = useRef<HTMLElement | null>(null);
  const chartsRef = useRef<HTMLDivElement>(null);

  // Stable while the history and range stay the same, so the charts' props do not change as the pointer moves.
  const openSnapshot = useCallback((index: number) => {
    setPinned(current => {
      if (current?.history !== history && document.activeElement instanceof HTMLElement && document.activeElement !== document.body) {
        returnFocus.current = document.activeElement;
      }
      return { history, index };
    });
  }, [history]);
  const closeSnapshot = useCallback(() => {
    setPinned(null);
    const opener = returnFocus.current;
    returnFocus.current = null;
    if (opener?.isConnected) opener.focus();
    else chartsRef.current?.focus();
  }, []);
  // Charts count from the first visible snapshot.
  const start = visibleRange.startIndex;
  const hoverChart = useCallback(
    (index: number | null) => setHovered(index === null ? null : { history, index: start + index }),
    [history, start]
  );
  const pinChart = useCallback((index: number) => openSnapshot(start + index), [openSnapshot, start]);
  const chartPinned = pinnedIndex !== null && pinnedIndex >= start && pinnedIndex <= visibleRange.endIndex ? pinnedIndex - start : null;
  const pinnedDetail = useMemo(
    () => (pinnedIndex !== null ? snapshotDetail(snapshots, pinnedIndex) : null),
    [snapshots, pinnedIndex]
  );
  // Compared functions are listed in the details panel; one function or the total is read out here.
  const pinnedPoint = pinnedIndex !== null && selectedFunction !== null
    ? toChartPoints([snapshots[pinnedIndex]], selectedFunction)[0]
    : null;

  const onSelect = useCallback((name: string) => onSelectionChange(name === 'all' ? [] : [name]), [onSelectionChange]);
  const showAllFunctions = useCallback(() => onSelectionChange([]), [onSelectionChange]);
  const toggleCompared = (name: string) =>
    onSelectionChange(selection.includes(name) ? selection.filter(n => n !== name) : [...selection, name].slice(0, MAX_COMPARED));
  const tableResetKey = useMemo(() => ({ history, selection }), [history, selection]);
  // Compact or exact numbers, bytes or KiB: kept in this browser.
  const [numberSettings, setNumberSettings] = useState<NumberSettings>(() => loadNumberSettings());
  const changeNumberSettings = useCallback((change: Partial<NumberSettings>) => {
    setNumberSettings(current => {
      const next = { ...current, ...change };
      saveNumberSettings(next);
      return next;
    });
  }, []);

  // Stable, so the memoized charts do not re-render for unrelated state (D15).
  const changeAxisMode = useCallback((chartId: string, mode: AxisMode) => onAxisModesChange([chartId], mode), [onAxisModesChange]);
  // A range of the history fits its values unless the reader chose otherwise.
  const shownModes = (selectedFunction === null ? COMPARE_CHART_IDS : TOTAL_CHART_IDS)
    .map(id => axisModes[id] ?? (zoomed ? 'fit' : DEFAULT_AXIS_MODE));
  const sharedAxisMode = shownModes.every(mode => mode === shownModes[0]) ? shownModes[0] : null;

  return (
    <NumberSettingsContext.Provider value={numberSettings}>
    <div className="animate-in fade-in slide-in-from-bottom-4 duration-700 ease-out fill-mode-both" onCopy={copyExactNumbers}>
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

      {snapshots.length === 1 && <SingleSnapshotGuide snapshot={snapshots[0]} />}

      {fetchInfo && (
        <p role="status" aria-label="Fetch time" className="text-[10px] text-[#00ff9d]/60 uppercase mb-4 flex items-center gap-2">
          <Clock className="w-3 h-3 shrink-0" />
          <span>
            Fetched from GitHub at <Time value={fetchInfo.fetchedAt} />.
            {fetchInfo.freshUntil > fetchInfo.fetchedAt && (
              <> Refreshing before <Time value={fetchInfo.freshUntil} /> reuses this copy, which GitHub marks as fresh until then.</>
            )}
          </span>
        </p>
      )}

      <NumberControls settings={numberSettings} onChange={changeNumberSettings} />

      <TelemetryGuide />

      <StatusCards
        latestSnapshot={snapshots[snapshots.length - 1]}
        regression={regression}
        functionCount={allFunctions.length}
      />

      <TrendAlerts key={sourceKey} trends={trends} capRuleApplies={capRuleUsable} snapshotCount={snapshots.length} onSelect={onSelect} sourceKey={sourceKey} />

      <TopMovers snapshots={snapshots} onSelect={onSelect} />

      <FunctionChanges snapshots={snapshots} onSelect={onSelect} />

      {snapshots.length > 1 && <ReleaseSummary snapshots={snapshots} sourceKey={sourceKey} />}

      {/* Charts Section */}
      <div className="glass-panel overflow-hidden">
        <div className="p-6 border-b border-[#00ff9d]/20 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4 bg-[#00ff9d]/5">
          <div>
            <h2 className="text-lg font-bold text-[#00ff9d] flex items-center gap-2 uppercase tracking-widest">
              <Zap className="w-5 h-5" />
              RESOURCE_TELEMETRY
            </h2>
            <p className="text-[#00ff9d]/60 text-xs mt-2 uppercase">
              {selectedFunction === 'all'
                ? '> Aggregate cost across all vectors'
                : selectedFunction === null
                  ? <>&gt; Comparing: <span className="normal-case">{selection.join(', ')}</span></>
                  : <>&gt; Vector footprint: <span className="normal-case">{selectedFunction}</span></>}
            </p>
            {droppedSelection.length > 0 && (
              <p role="status" className="text-[#ff0080] text-xs mt-2 uppercase">
                {droppedSelection.length === 1 ? `Function "${droppedSelection[0]}" is` : `Functions ${droppedSelection.map(n => `"${n}"`).join(', ')} are`} not present on {activeNetwork}; {selection.length === 0 ? 'showing all functions.' : 'left out of the comparison.'}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
          {networkGroups.length > 1 && (
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-3">
                <label htmlFor="network-select" className="text-xs text-[#00ff9d] font-bold uppercase tracking-widest">NETWORK:</label>
                <div className="relative w-full sm:w-72">
                  <select
                    id="network-select"
                    value={activeNetwork}
                    onChange={(e) => onSelectNetwork(e.target.value)}
                    className="glass-input text-[#00ff9d] text-xs block w-full p-2 pr-10 outline-none appearance-none cursor-pointer uppercase font-mono"
                  >
                    {networkGroups.map(g => {
                      const formatted = formatTime(g.lastGeneratedAt, timeSettings, now);
                      const lastTime = formatted.iso ? formatted.text : 'unknown';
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
          <button
            type="button"
            onClick={() => openSnapshot(snapshots.length - 1)}
            className="glass-button px-3 py-2 flex items-center gap-2 text-xs whitespace-nowrap"
          >
            <ScanSearch className="w-4 h-4" /> Snapshot details
          </button>
          <FunctionPicker
            summaries={summaries}
            selection={selection}
            maxCompared={MAX_COMPARED}
            onToggle={toggleCompared}
            onSelectAll={showAllFunctions}
          />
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

        {stacked ? (
          <p className="px-6 pt-6 text-[10px] text-[#00ff9d]/60 uppercase">The by-function view shows absolute values only.</p>
        ) : (
          <>
            <div className="px-6 pt-6 flex flex-wrap items-center gap-3" role="group" aria-label="Chart values">
              <span className="text-xs text-[#00ff9d] font-bold uppercase tracking-widest">VALUES:</span>
              {[{ value: false, label: 'Absolute' }, { value: true, label: '% change' }].map(option => (
                <button
                  key={option.label}
                  type="button"
                  aria-pressed={relative === option.value}
                  onClick={() => onRelativeChange(option.value)}
                  className={`glass-button px-3 py-2 text-xs uppercase ${relative === option.value ? 'bg-[#00ff9d]/20 underline' : 'opacity-70'}`}
                >
                  {option.label}
                </button>
              ))}
              {!relative && (
                <div className="ml-auto flex flex-wrap items-center justify-end gap-3">
                  <span className="text-xs text-[#00ff9d] font-bold uppercase tracking-widest">Vertical axis, all charts:</span>
                  <AxisModeSwitch label="Vertical axis for all charts" value={sharedAxisMode} onChange={mode => onAxisModesChange(ALL_CHART_IDS, mode)} />
                </div>
              )}
            </div>
            {relative && (
              <p className="px-6 pt-2 text-[10px] text-[#00ff9d]/60 uppercase">
                Percent change since the first visible snapshot. A series that is unknown or 0 there starts from its first known non-zero value.
              </p>
            )}
          </>
        )}

        {snapshots.length > 1 && <HistoryRange data={panorama} range={visibleRange} onChange={onRangeChange} />}

        <div ref={chartsRef} tabIndex={-1} aria-label="Charts" className="outline-none">
        <p className="px-6 pt-4 text-[10px] text-[#00ff9d]/50 uppercase">
          Point at a commit to see it on every chart. Select it to keep it marked and open its details.
        </p>
        {selectedFunction === null ? (
          comparison.map(c => (
            <ErrorBoundary key={c.key} level="section" sectionName={`${c.title} chart`} resetKey={history}>
              <MetricChart title={c.title} unit={c.unit} data={c.data} series={c.series} bases={c.bases} fitAxis={zoomed} pinnedIndex={chartPinned} onHover={hoverChart} onPin={pinChart} chartId={c.key} mode={axisModes[c.key]} onModeChange={changeAxisMode} />
            </ErrorBoundary>
          ))
        ) : stacked ? (
          COMPARE_METRICS.map(m => (
            <ErrorBoundary key={m.key} level="section" sectionName={`${m.title} chart`} resetKey={history}>
              <StackedChart title={m.title} unit={m.unit} metric={m.key} snapshots={visibleSnapshots} pinnedIndex={chartPinned} onHover={hoverChart} onPin={pinChart} />
            </ErrorBoundary>
          ))
        ) : (
          <>
            <ErrorBoundary level="section" sectionName="CPU instructions chart" resetKey={history}>
            <MetricChart
              title="CPU instructions"
              unit="instructions"
              data={shownData}
              series={CPU_SERIES}
              bases={bases}
              fitAxis={zoomed}
              pinnedIndex={chartPinned}
              onHover={hoverChart}
              onPin={pinChart}
              chartId="cpu_instructions"
              mode={axisModes.cpu_instructions}
              onModeChange={changeAxisMode}
            />
            </ErrorBoundary>
            <ErrorBoundary level="section" sectionName="Ledger bytes chart" resetKey={history}>
            <MetricChart
              title="Ledger bytes"
              unit="bytes"
              data={shownData}
              series={BYTES_SERIES}
              bases={bases}
              fitAxis={zoomed}
              pinnedIndex={chartPinned}
              onHover={hoverChart}
              onPin={pinChart}
              chartId="bytes"
              mode={axisModes.bytes}
              onModeChange={changeAxisMode}
            />
            </ErrorBoundary>
            <ErrorBoundary level="section" sectionName="Footprint entries chart" resetKey={history}>
            <MetricChart
              title="Footprint entries"
              unit="entries"
              data={shownData}
              series={ENTRIES_SERIES}
              bases={bases}
              fitAxis={zoomed}
              pinnedIndex={chartPinned}
              onHover={hoverChart}
              onPin={pinChart}
              chartId="entries"
              mode={axisModes.entries}
              onModeChange={changeAxisMode}
            />
            </ErrorBoundary>
          </>
        )}
        </div>
        <p role="status" aria-label="Selected commit" className="sr-only">
          {pinnedPoint ? announcement(pinnedPoint) : pinnedDetail ? `Commit ${pinnedDetail.commit.substring(0, 7) || 'not recorded'} selected.` : ''}
        </p>
        {pinnedDetail && pinnedIndex !== null && (
          <SnapshotDetails
            detail={pinnedDetail}
            index={pinnedIndex}
            count={snapshots.length}
            onMove={openSnapshot}
            onClose={closeSnapshot}
          />
        )}
        <ErrorBoundary
          level="section"
          sectionName={selectedFunction === 'all' ? 'Functions table' : 'Function history tables'}
          resetKey={tableResetKey}
        >
          {selectedFunction === 'all' ? (
            <FunctionsTable summaries={summaries} onSelect={onSelect} sourceKey={sourceKey} context={exportContext} />
          ) : (
            selectedHistories.map(h => (
              <FunctionHistoryTable
                key={h.name}
                name={h.name}
                rows={h.rows}
                onBack={showAllFunctions}
                highlightedIndex={pinnedIndex ?? hoveredIndex}
                pinnedIndex={pinnedIndex}
                onOpen={openSnapshot}
                context={exportContext}
              />
            ))
          )}
        </ErrorBoundary>
      </div>
    </div>
    </NumberSettingsContext.Provider>
  );
}

function Dashboard() {
  const { source, state, load } = useHistory();
  // Kept here, so the selection survives loading another source.
  const [selection, setSelection] = useState<string[]>([]);
  // The section of the history the charts show; null is the whole history.
  const [range, setRange] = useState<IndexRange | null>(null);
  // Kept across functions and sources.
  const [relative, setRelative] = useState(false);
  // Local time or UTC, readable or sortable: kept in this browser.
  const [timeSettings, setTimeSettings] = useState<TimeSettings>(() => loadTimeSettings());
  // Built on the latest choice, so two quick clicks both count.
  const changeTimeSettings = useCallback((change: Partial<TimeSettings>) => {
    setTimeSettings(current => {
      const next = { ...current, ...change };
      saveTimeSettings(next);
      return next;
    });
  }, []);

  const [axisModes, setAxisModes] = useState<AxisModes>(loadAxisModes);
  const changeAxisModes = useCallback((chartIds: string[], mode: AxisMode) => {
    setAxisModes(current => {
      const next = { ...current, ...Object.fromEntries(chartIds.map(id => [id, mode])) };
      saveAxisModes(next);
      return next;
    });
  }, []);

  // Kept while reloading the same source; reset when opening another source.
  const [selectedNetwork, setSelectedNetwork] = useState<string | null>(null);

  // Loading a source, or the same one again, shows the whole history.
  const applySource = useCallback((next: string) => {
    if (next !== source) setSelectedNetwork(null);
    setRange(null);
    load(next);
  }, [load, source]);

  // Sources that loaded, kept in this browser only. A source is remembered once it loads.
  const [recentSources, setRecentSources] = useState<string[]>(() => loadRecentSources());
  const loaded = state.status === 'ready' || state.status === 'empty';
  const [rememberedSource, setRememberedSource] = useState('');
  if (source && loaded && rememberedSource !== source) {
    setRememberedSource(source);
    setRecentSources(current => rememberRecentSource(source, current));
  }
  const removeRecent = useCallback((url: string) => setRecentSources(current => forgetRecentSource(url, current)), []);
  const clearRecent = useCallback(() => setRecentSources(clearRecentSources()), []);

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
          sourceKey={source || 'sample-data'}
          range={range}
          onRangeChange={setRange}
          relative={relative}
          onRelativeChange={setRelative}
          axisModes={axisModes}
          onAxisModesChange={changeAxisModes}
          selectedNetwork={selectedNetwork}
          onSelectNetwork={setSelectedNetwork}
        />
      );
    }
  };

  return (
    <div className="min-h-screen p-4 md:p-8 relative z-10 selection:bg-[#00ff9d] selection:text-black">
      <Header onApplySource={applySource} recentSources={recentSources} onRemoveRecent={removeRecent} onClearRecent={clearRecent} />

      <TimeSettingsContext.Provider value={timeSettings}>
        <main className="max-w-7xl mx-auto space-y-8 relative z-10 font-mono">
          <TimeControls settings={timeSettings} onChange={changeTimeSettings} />
          {content(state)}
          {/* Its own source, state and error boundary, so a failure on one side leaves the other alone. */}
          <ErrorBoundary level="section" sectionName="Project comparison">
            <CompareProjects source={source} state={state} />
          </ErrorBoundary>
        </main>
      </TimeSettingsContext.Provider>
    </div>
  );
}

export default Dashboard;
