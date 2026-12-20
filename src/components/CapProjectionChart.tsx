import { useId } from 'react';
import { CAP_WARNING_PCT, capProjection } from '../trends';
import type { CapTrend } from '../trends';

const oneDecimal = (n: number) => String(Math.round(n * 10) / 10);

// Drawing area, in SVG units.
const WIDTH = 280;
const HEIGHT = 96;
const PAD = { left: 30, right: 10, top: 8, bottom: 16 };

// The line behind a cap alert: the measured shares (solid, with dots), the straight line from
// the latest one at the fitted slope up to the limit (dashed), and the limit (dotted). Line
// styles and the dots tell the parts apart without colour; the caption says the same in words
// and is the chart's text alternative.
export default function CapProjectionChart({ trend }: { trend: CapTrend }) {
  const captionId = useId();
  const { measured, slope, commitsToLimit } = capProjection(trend);
  const last = measured.length - 1;
  const latest = measured[last];

  const xMax = last + (commitsToLimit ?? 0);
  const highest = Math.max(CAP_WARNING_PCT, ...measured);
  const lowest = Math.min(...measured);
  const yTop = Math.ceil((highest + 5) / 10) * 10;
  const yBottom = Math.max(0, Math.floor((lowest - 5) / 10) * 10);
  const x = (commit: number) => PAD.left + (commit / xMax) * (WIDTH - PAD.left - PAD.right);
  const y = (pct: number) => PAD.top + ((yTop - pct) / (yTop - yBottom)) * (HEIGHT - PAD.top - PAD.bottom);
  const point = (commit: number, pct: number) => `${x(commit).toFixed(1)},${y(pct).toFixed(1)}`;

  const caption =
    `Straight-line estimate from the last ${measured.length} measurements of the share of network cap ` +
    `(solid line with dots): ${measured.map(p => `${oneDecimal(p)}%`).join(', ')}. ` +
    (commitsToLimit === null
      ? `The latest share is already at or above the ${CAP_WARNING_PCT}% limit (dotted line), so there is nothing to project.`
      : `Continued from the latest share at the fitted +${oneDecimal(slope)} points per commit (dashed line), it reaches the ` +
        `${CAP_WARNING_PCT}% limit (dotted line) ${oneDecimal(commitsToLimit)} commits after the latest measurement, ` +
        `so in about ${trend.commitsToWarning} commit${trend.commitsToWarning === 1 ? '' : 's'}.`);

  return (
    <figure className="mt-2 mb-1">
      <svg
        role="img"
        aria-labelledby={captionId}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="w-full max-w-[420px] h-auto"
        data-testid="cap-projection"
      >
        <line
          data-part="limit"
          x1={PAD.left} y1={y(CAP_WARNING_PCT)} x2={WIDTH - PAD.right} y2={y(CAP_WARNING_PCT)}
          stroke="#00ff9d" strokeOpacity={0.5} strokeWidth={1} strokeDasharray="1 3"
        />
        <text x={PAD.left - 4} y={y(CAP_WARNING_PCT) + 3} textAnchor="end" fontSize={8} fill="#00ff9d" fillOpacity={0.7}>
          {CAP_WARNING_PCT}%
        </text>
        <text x={PAD.left - 4} y={y(yBottom)} textAnchor="end" fontSize={8} fill="#00ff9d" fillOpacity={0.5}>
          {yBottom}%
        </text>
        <polyline
          data-part="measured"
          points={measured.map((p, i) => point(i, p)).join(' ')}
          fill="none" stroke="#00ff9d" strokeWidth={1.5}
        />
        {measured.map((p, i) => (
          <circle key={i} cx={x(i)} cy={y(p)} r={2.5} fill="#00ff9d" />
        ))}
        {commitsToLimit !== null && (
          <line
            data-part="projection"
            x1={x(last)} y1={y(latest)} x2={x(xMax)} y2={y(CAP_WARNING_PCT)}
            stroke="#ff0080" strokeWidth={1.5} strokeDasharray="5 3"
          />
        )}
        <text x={x(last)} y={HEIGHT - 3} textAnchor="middle" fontSize={8} fill="#00ff9d" fillOpacity={0.5}>latest</text>
        {commitsToLimit !== null && (
          <text x={x(xMax)} y={HEIGHT - 3} textAnchor="end" fontSize={8} fill="#ff0080" fillOpacity={0.8}>
            +{oneDecimal(commitsToLimit)}
          </text>
        )}
      </svg>
      <figcaption id={captionId} className="text-[#00ff9d]/50 mt-1">{caption}</figcaption>
    </figure>
  );
}
