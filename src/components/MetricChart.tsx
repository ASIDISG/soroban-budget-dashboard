import { memo, useContext } from 'react';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, ReferenceLine } from 'recharts';
import { pointIndex, SYNC_ID } from '../chartSync';
import type { RelativeBase, SeriesRow } from '../metrics';
import { exactNumber, formatChange, shortNumber } from '../numbers';
import type { NumberSettings, Unit } from '../numbers';
import { NumberSettingsContext } from '../numberContext';
import ChartFullscreen from './ChartFullscreen';
import { computeAxis, DEFAULT_AXIS_MODE, hasExtremeValue, logUseful } from '../axis';
import type { AxisMode } from '../axis';
import AxisModeSwitch from './AxisModeSwitch';

export interface MetricSeries {
  key: string;
  name: string;
  color: string;
  // A dash pattern (SVG stroke-dasharray) tells the series apart without relying on color.
  dash?: string;
}

interface MetricChartProps {
  title: string;
  unit: string;
  data: SeriesRow[];
  series: MetricSeries[];
  // Set in the relative view: data holds percent change, measured from each series' base.
  bases?: Record<string, RelativeBase>;
  // Fit the vertical axis to the data instead of starting it at 0, for a section of the history.
  // It is the default only: a `mode` the reader chose wins. Neither applies to the relative view.
  fitAxis?: boolean;
  // The commit chosen for comparison, as an index into data; marked until it is released.
  pinnedIndex: number | null;
  // The commit under the pointer, or null when the pointer leaves. Must be a stable function,
  // so moving the pointer does not re-render the charts (see Dashboard).
  onHover: (index: number | null) => void;
  onPin: (index: number) => void;
  mode?: AxisMode;
  // Identifies the chart to `onModeChange`, which stays the same function between renders (D15).
  chartId: string;
  onModeChange: (chartId: string, mode: AxisMode) => void;
}

// Larger labels on the full screen, so they can be read from across a room.
const fontSize = (large: boolean) => (large ? 14 : 10);

function percent(value: number): string {
  return formatChange(value) ?? '';
}

// A short description of each series for screen readers, since the chart itself is an image.
function textAlternative(data: SeriesRow[], s: MetricSeries, unit: Unit, settings: NumberSettings, bases?: Record<string, RelativeBase>): string {
  const known = data.filter(point => typeof point[s.key] === 'number');
  const base = bases?.[s.key];
  if (base?.status === 'zero') return `${s.name}: every known value is 0, so no percent change can be shown.`;
  if (known.length === 0) return `${s.name}: not reported.`;
  const first = known[0];
  const last = known[known.length - 1];
  if (base?.status === 'ok') {
    return `${s.name}: ${percent(last[s.key] as number)} at ${last.commit} since ${base.commit}.`;
  }
  return `${s.name}: ${exactNumber(first[s.key] as number, unit, settings.locale)} at ${first.commit}, ${exactNumber(last[s.key] as number, unit, settings.locale)} at ${last.commit}.`;
}

function MetricChart({ title, unit, data, series, bases, fitAxis, pinnedIndex, onHover, onPin, mode, chartId, onModeChange }: MetricChartProps) {
  const settings = useContext(NumberSettingsContext);
  // The chart's units are the metrics' own: instructions, bytes or entries.
  const numberUnit = unit as Unit;
  const relative = bases !== undefined;
  const reported = relative
    ? series.some(s => bases[s.key]?.status !== 'unreported')
    : data.some(point => series.some(s => typeof point[s.key] === 'number'));
  const axisUnit = relative ? '% change' : unit;
  const notes = relative
    ? series.flatMap(s => {
        const base = bases[s.key];
        if (base?.status === 'ok' && base.shifted) return [`${s.name} is measured from ${base.commit}, its first known non-zero value in this range.`];
        if (base?.status === 'zero') return [`${s.name} is 0 at every known point, so it has no percent change.`];
        return [];
      })
    : [];
  const values = relative
    ? []
    : data.flatMap(point => series.map(s => (typeof point[s.key] === 'number' ? (point[s.key] as number) : null)));
  const canLog = logUseful(values);
  const fallback: AxisMode = fitAxis ? 'fit' : DEFAULT_AXIS_MODE;
  // A Log choice falls back to the default where the values span less than a factor of ten.
  const effectiveMode = mode === undefined || (mode === 'log' && !canLog) ? fallback : mode;
  // Null in the relative view, which keeps its own axis.
  const axis = computeAxis(values, effectiveMode);

  return (
    <section className="p-6 bg-black/40 border-t border-[#00ff9d]/20" aria-label={title}>
      <ChartFullscreen
        title={title}
        available={reported}
        heading={
          <>
            {title}{' '}
            <span className="text-[#00ff9d]/60 font-normal">
              ({relative ? `% change since ${data[0]?.commit ?? 'the first snapshot'}` : unit})
            </span>
          </>
        }
      >
      {large => reported ? (
        <>
          {/* The axis switch is shown once, on the page; the full screen keeps the reader's choice. */}
          {!large && axis && (
            <div className="flex justify-end mb-2">
              <AxisModeSwitch
                label={`${title} axis`}
                value={effectiveMode}
                onChange={next => onModeChange(chartId, next)}
                logDisabledReason={canLog ? undefined : 'Log needs values that span at least a factor of ten.'}
              />
            </div>
          )}
          {axis && effectiveMode === 'fit' && axis.domain[0] > 0 && (
            <p className="text-xs text-[#00ff9d]/80 mb-2">
              Axis starts at {exactNumber(axis.domain[0], numberUnit, settings.locale)}, not at zero: differences look larger than they are.
            </p>
          )}
          {axis && effectiveMode === 'log' && (
            <p className="text-xs text-[#00ff9d]/80 mb-2">
              Log scale: each gridline is ten times the one below.{values.includes(0) && ' Zeros are drawn on the bottom line at 0.'}
            </p>
          )}
          {axis && effectiveMode !== 'log' && canLog && hasExtremeValue(values) && (
            <p className="text-xs text-[#00ff9d]/80 mb-2">
              One value is far above the others and flattens them. Choose Log to read the rest; no value is hidden.
            </p>
          )}
          <div className={large ? 'flex-1 min-h-[200px] w-full' : 'h-[300px] w-full'}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart
                data={data}
                margin={{ top: 10, right: 30, left: 20, bottom: 10 }}
                syncId={SYNC_ID}
                onMouseMove={state => onHover(pointIndex(state))}
                onMouseLeave={() => onHover(null)}
                onClick={state => {
                  const index = pointIndex(state);
                  if (index !== null) onPin(index);
                }}
                style={{ cursor: 'pointer' }}
              >
                <CartesianGrid strokeDasharray="2 2" stroke="rgba(0,255,157,0.1)" vertical={false} />
                <XAxis
                  dataKey="commit"
                  stroke="#00ff9d"
                  tick={{ fill: '#00ff9d', fontSize: fontSize(large), fontFamily: 'monospace' }}
                  tickMargin={12}
                  axisLine={{ stroke: '#00ff9d', strokeOpacity: 0.3 }}
                  tickLine={false}
                />
                <YAxis
                  stroke="#00ff9d"
                  tick={{ fill: '#00ff9d', fontSize: fontSize(large), fontFamily: 'monospace' }}
                  tickFormatter={(value: number) => (relative ? percent(value) : shortNumber(value, numberUnit, settings))}
                  axisLine={{ stroke: '#00ff9d', strokeOpacity: 0.3 }}
                  tickLine={false}
                  tickMargin={12}
                  allowDecimals={relative}
                  scale={axis && effectiveMode === 'log' ? 'symlog' : 'linear'}
                  domain={axis ? axis.domain : ['auto', 'auto']}
                  ticks={axis?.ticks}
                  interval={axis ? 0 : 'preserveEnd'}
                  label={{ value: axisUnit, angle: -90, position: 'insideLeft', fill: '#00ff9d', fontSize: fontSize(large), fontFamily: 'monospace' }}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: 'rgba(3, 3, 3, 0.9)',
                    border: '1px solid #00ff9d',
                    borderRadius: '0px',
                    padding: '12px',
                    fontFamily: 'monospace'
                  }}
                  itemStyle={{ color: '#ffffff', padding: '4px 0', fontSize: '12px' }}
                  labelStyle={{ color: '#00ff9d', marginBottom: '8px', fontWeight: 'bold', fontSize: '12px' }}
                  formatter={(value) => {
                    const n = Number(value);
                    if (!relative) return exactNumber(n, numberUnit, settings.locale);
                    return n === 0 ? '0% (no change)' : percent(n);
                  }}
                  cursor={{ stroke: 'rgba(0,255,157,0.5)', strokeWidth: 1, strokeDasharray: '4 4' }}
                  // Each chart keeps its tooltip inside its own box, so they never overlap or leave the screen.
                  allowEscapeViewBox={{ x: false, y: false }}
                  isAnimationActive={false}
                />
                {pinnedIndex !== null && data[pinnedIndex] && (
                  // shortcut: positioned by commit label, so two snapshots with the same short SHA share a line; key by index if that shows up.
                  <ReferenceLine x={data[pinnedIndex].commit} stroke="#ffffff" strokeWidth={2} ifOverflow="hidden" />
                )}
                {relative && (
                  <ReferenceLine
                    y={0}
                    stroke="#ffffff"
                    strokeOpacity={0.6}
                    strokeDasharray="2 4"
                    label={{ value: '0% no change', position: 'insideTopRight', fill: '#ffffff', fontSize: 10, fontFamily: 'monospace' }}
                  />
                )}
                {series.length > 1 && (
                  <Legend
                    wrapperStyle={{ paddingTop: '24px', fontFamily: 'monospace', fontSize: large ? '15px' : '12px' }}
                    iconType="plainline"
                  />
                )}
                {series.map(s => (
                  <Line
                    key={s.key}
                    type="step"
                    dataKey={s.key}
                    name={s.name}
                    stroke={s.color}
                    strokeWidth={2}
                    strokeDasharray={s.dash}
                    dot={{ r: 4, strokeWidth: 0, fill: s.color }}
                    activeDot={{ r: 5, strokeWidth: 0, fill: s.color }}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
          {notes.map(note => (
            <p key={note} className={`${large ? 'text-xs' : 'text-[10px]'} text-[#00ff9d]/70 uppercase mt-2`}>{note}</p>
          ))}
          <ul className="sr-only" aria-label={`${title} summary`}>
            {series.map(s => <li key={s.key}>{textAlternative(data, s, numberUnit, settings, bases)}</li>)}
          </ul>
        </>
      ) : (
        <p className="text-xs text-[#00ff9d]/60 uppercase">Not reported in these snapshots.</p>
      )}
      </ChartFullscreen>
    </section>
  );
}

export default memo(MetricChart);
