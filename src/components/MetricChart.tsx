import { memo, useContext } from 'react';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, ReferenceLine } from 'recharts';
import type { RelativeBase, SeriesRow } from '../metrics';
import { exactNumber, formatChange, shortNumber } from '../numbers';
import type { NumberSettings, Unit } from '../numbers';
import { NumberSettingsContext } from '../numberContext';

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
  fitAxis?: boolean;
}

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

function MetricChart({ title, unit, data, series, bases, fitAxis }: MetricChartProps) {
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

  return (
    <section className="p-6 bg-black/40 border-t border-[#00ff9d]/20" aria-label={title}>
      <h3 className="text-sm font-bold text-[#00ff9d] uppercase tracking-widest mb-4">
        {title}{' '}
        <span className="text-[#00ff9d]/60 font-normal">
          ({relative ? `% change since ${data[0]?.commit ?? 'the first snapshot'}` : unit})
        </span>
      </h3>
      {reported ? (
        <>
          <div className="h-[300px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data} margin={{ top: 10, right: 30, left: 20, bottom: 10 }}>
                <CartesianGrid strokeDasharray="2 2" stroke="rgba(0,255,157,0.1)" vertical={false} />
                <XAxis
                  dataKey="commit"
                  stroke="#00ff9d"
                  tick={{ fill: '#00ff9d', fontSize: 10, fontFamily: 'monospace' }}
                  tickMargin={12}
                  axisLine={{ stroke: '#00ff9d', strokeOpacity: 0.3 }}
                  tickLine={false}
                />
                <YAxis
                  stroke="#00ff9d"
                  tick={{ fill: '#00ff9d', fontSize: 10, fontFamily: 'monospace' }}
                  tickFormatter={(value: number) => (relative ? percent(value) : shortNumber(value, numberUnit, settings))}
                  axisLine={{ stroke: '#00ff9d', strokeOpacity: 0.3 }}
                  tickLine={false}
                  tickMargin={12}
                  allowDecimals={relative}
                  domain={fitAxis || relative ? ['auto', 'auto'] : undefined}
                  label={{ value: axisUnit, angle: -90, position: 'insideLeft', fill: '#00ff9d', fontSize: 10, fontFamily: 'monospace' }}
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
                />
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
                    wrapperStyle={{ paddingTop: '24px', fontFamily: 'monospace', fontSize: '12px' }}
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
            <p key={note} className="text-[10px] text-[#00ff9d]/70 uppercase mt-2">{note}</p>
          ))}
          <ul className="sr-only" aria-label={`${title} summary`}>
            {series.map(s => <li key={s.key}>{textAlternative(data, s, numberUnit, settings, bases)}</li>)}
          </ul>
        </>
      ) : (
        <p className="text-xs text-[#00ff9d]/60 uppercase">Not reported in these snapshots.</p>
      )}
    </section>
  );
}

export default memo(MetricChart);
