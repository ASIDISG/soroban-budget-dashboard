import { memo } from 'react';
import { LineChart, Line, Brush, ResponsiveContainer, XAxis } from 'recharts';
import type { ChartPoint } from '../metrics';

export interface IndexRange {
  startIndex: number;
  endIndex: number;
}

interface HistoryRangeProps {
  data: ChartPoint[];
  range: IndexRange;
  onChange: (range: IndexRange | null) => void;
}

// Chooses the section of the history the charts show. The handles are sliders: drag them,
// or focus one and use the arrow keys; drag the band between them to move the section.
function HistoryRange({ data, range, onChange }: HistoryRangeProps) {
  const whole = range.startIndex === 0 && range.endIndex === data.length - 1;
  const count = range.endIndex - range.startIndex + 1;

  return (
    <section className="p-6 border-b border-[#00ff9d]/20" aria-label="History range">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
        <p className="text-xs text-[#00ff9d] uppercase" role="status" aria-label="Visible range">
          {whole
            ? `Showing all ${data.length} snapshots.`
            : `Showing ${count} of ${data.length} snapshots, ${data[range.startIndex].commit} to ${data[range.endIndex].commit}.`}
        </p>
        <button
          type="button"
          onClick={() => onChange(null)}
          disabled={whole}
          className="glass-button px-4 py-2 text-xs uppercase disabled:opacity-40 disabled:cursor-not-allowed"
        >
          Show whole history
        </button>
      </div>
      <div className="h-[70px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 0, right: 70, left: 70, bottom: 0 }}>
            <XAxis dataKey="commit" hide />
            <Brush
              dataKey="commit"
              height={60}
              stroke="#00ff9d"
              fill="#030303"
              travellerWidth={12}
              startIndex={range.startIndex}
              endIndex={range.endIndex}
              onChange={({ startIndex, endIndex }) => {
                if (startIndex !== undefined && endIndex !== undefined) onChange({ startIndex, endIndex });
              }}
            >
              <LineChart data={data}>
                <Line type="step" dataKey="cpu_instructions" stroke="#00ff9d" strokeOpacity={0.5} dot={false} isAnimationActive={false} />
              </LineChart>
            </Brush>
          </LineChart>
        </ResponsiveContainer>
      </div>
      <p className="text-[10px] text-[#00ff9d]/60 uppercase mt-3">
        Drag the handles or the band, or focus a handle and use the arrow keys. Trend alerts, status cards and tables always use the whole history.
      </p>
    </section>
  );
}

export default memo(HistoryRange);
