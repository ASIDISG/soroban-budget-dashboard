import { memo, useContext, useEffect, useState } from 'react';
import { TrendingUp, CheckCircle2 } from 'lucide-react';
import { CAP_HORIZON_COMMITS, CAP_WARNING_PCT, CAP_WINDOW, CREEP_RISES, CREEP_TOTAL_PCT } from '../trends';
import type { CapTrend, CreepTrend, Trend } from '../trends';
import { METRIC_LABELS } from '../metrics';
import { alertId, alertValue, canStoreMutes, loadMutes, muteStatus, saveMutes } from '../mutedAlerts';
import type { MuteMode, Mutes } from '../mutedAlerts';
import CapProjectionChart from './CapProjectionChart';
import { formatDecimal, METRIC_UNITS, numberFormatter } from '../numbers';
import { NumberSettingsContext } from '../numberContext';
import { Num } from './Num';

const oneDecimal = (n: number) => formatDecimal(n);
// The muted list names the value it was muted at in plain digits (#217).
const integer = new Intl.NumberFormat('en-US');

function CapLine({ trend }: { trend: CapTrend }) {
  const latest = trend.recent[trend.recent.length - 1];
  return (
    <>
      <p>
        Share of network cap {oneDecimal(latest)}%:{' '}
        {trend.commitsToWarning === 0
          ? `at or above ${CAP_WARNING_PCT}%`
          : `projected to reach ${CAP_WARNING_PCT}% in about ${trend.commitsToWarning} commit${trend.commitsToWarning === 1 ? '' : 's'} (+${oneDecimal(trend.slope)} points per commit)`}
      </p>
      <p className="text-[#00ff9d]/50">Last {trend.recent.length}: {trend.recent.map(p => `${oneDecimal(p)}%`).join(', ')}</p>
      <CapProjectionChart trend={trend} />
    </>
  );
}

function CreepLine({ trend }: { trend: CreepTrend }) {
  const settings = useContext(NumberSettingsContext);
  const format = numberFormatter(trend.values, METRIC_UNITS[trend.metric], settings);
  return (
    <>
      <p>
        {METRIC_LABELS[trend.metric]} rose in each of the last {trend.values.length - 1} measurements, +{oneDecimal(trend.totalPct)}% in total
        {trend.largestStepPct <= CREEP_TOTAL_PCT && ` (no single step above ${CREEP_TOTAL_PCT}%)`}
      </p>
      <p className="text-[#00ff9d]/50">
        {trend.values.map((v, i) => (
          <span key={i}>
            {i > 0 && ' → '}
            <Num shown={format(v)} /> ({trend.commits[i] || 'no commit'})
          </span>
        ))}
      </p>
    </>
  );
}

// What the alert is about, in words, for mute and restore buttons.
function alertLabel(t: Trend): string {
  return t.kind === 'cap' ? `the share of network cap of ${t.name}` : `${METRIC_LABELS[t.metric]} of ${t.name}`;
}

function formatValue(t: Trend): string {
  return t.kind === 'cap' ? `${oneDecimal(alertValue(t))}%` : integer.format(alertValue(t));
}

const MUTE_MODES: { mode: MuteMode; text: string; label: string }[] = [
  { mode: 'until-change', text: 'until it changes', label: 'until its value changes' },
  { mode: 'always', text: 'for good', label: 'for good, unless it gets worse' },
];

const LINK_BUTTON = 'underline hover:text-[#00ff9d] focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#00ff9d]';

interface TrendAlertsProps {
  trends: Trend[];
  capRuleApplies: boolean;
  snapshotCount: number;
  onSelect: (name: string) => void;
  // The data source the alerts belong to; mutes are kept per source.
  sourceKey: string;
}

// Functions trending toward a network cap or creeping up over several commits, which the
// single-commit regression card cannot see.
function TrendAlerts({ trends, capRuleApplies, snapshotCount, onSelect, sourceKey }: TrendAlertsProps) {
  const [mutes, setMutes] = useState<Mutes>(() => loadMutes(sourceKey));
  const [showMuted, setShowMuted] = useState(false);
  const storable = canStoreMutes(sourceKey);

  const status = new Map(trends.map(t => [t, muteStatus(t, mutes[alertId(t)])]));
  const active = trends.filter(t => status.get(t) !== 'muted');
  const muted = trends.filter(t => status.get(t) === 'muted');

  // A mute whose alert came back is dropped, so the alert stays back even if the value
  // later improves. Adjusting state while rendering re-renders at once, before the effect.
  const expired = trends.filter(t => status.get(t) === 'expired').map(alertId);
  if (expired.length > 0) {
    const next = { ...mutes };
    for (const id of expired) delete next[id];
    setMutes(next);
  }

  useEffect(() => saveMutes(sourceKey, mutes), [mutes, sourceKey]);

  const mute = (t: Trend, mode: MuteMode) => setMutes({ ...mutes, [alertId(t)]: { mode, value: alertValue(t) } });
  const restore = (t: Trend) => {
    const next = { ...mutes };
    delete next[alertId(t)];
    setMutes(next);
  };

  const flagged = active.length > 0;
  const hasComparison = snapshotCount >= 2;
  return (
    <section
      aria-label="Trend alerts"
      className={`glass-panel p-6 mb-8 font-mono ${flagged ? 'border border-[#ff0080] bg-[#ff0080]/5' : 'border border-[#00ff9d]/30'}`}
    >
      <div className={`flex items-center gap-2 mb-4 ${flagged ? 'text-[#ff0080]' : 'text-[#00ff9d]'}`}>
        {flagged ? <TrendingUp className="w-5 h-5" /> : <CheckCircle2 className="w-5 h-5" />}
        <h2 className="text-sm font-bold tracking-widest uppercase">Trend alerts</h2>
      </div>
      {!hasComparison ? (
        <p className="text-xs text-[#00ff9d]/80">Trend alerts need at least two snapshots to compare. This data source has one.</p>
      ) : flagged ? (
        <ul className="space-y-4">
          {active.map(t => (
            <li key={alertId(t)} className="text-xs text-[#00ff9d]/80 leading-relaxed border-l-2 border-[#ff0080] pl-3">
              <button
                type="button"
                onClick={() => onSelect(t.name)}
                className="text-[#ff0080] font-bold hover:underline mb-1"
                aria-label={`Show history of ${t.name}`}
              >
                ▲ {t.name}
              </button>
              {t.kind === 'cap' ? <CapLine trend={t} /> : <CreepLine trend={t} />}
              <p className="text-[#00ff9d]/50 mt-1">
                Mute:{' '}
                {MUTE_MODES.map(({ mode, text, label }, i) => (
                  <span key={mode}>
                    {i > 0 && ' · '}
                    <button type="button" onClick={() => mute(t, mode)} className={LINK_BUTTON} aria-label={`Mute the alert on ${alertLabel(t)} ${label}`}>
                      {text}
                    </button>
                  </span>
                ))}
              </p>
            </li>
          ))}
        </ul>
      ) : muted.length > 0 ? (
        <p className="text-xs text-[#00ff9d]/80">Every alert here is muted.</p>
      ) : (
        <p className="text-xs text-[#00ff9d]/80">No function is trending toward a cap or creeping up.</p>
      )}
      {hasComparison && muted.length > 0 && (
        <div className="mt-4 text-xs text-[#00ff9d]/80">
          <p>
            {muted.length} muted alert{muted.length === 1 ? '' : 's'}.{' '}
            <button type="button" onClick={() => setShowMuted(s => !s)} className={LINK_BUTTON} aria-expanded={showMuted}>
              {showMuted ? 'Hide muted' : 'Show muted'}
            </button>
          </p>
          {showMuted && (
            <ul aria-label="Muted alerts" className="mt-2 space-y-1">
              {muted.map(t => (
                <li key={alertId(t)} className="text-[#00ff9d]/60">
                  {t.name}: {t.kind === 'cap' ? 'share of network cap' : METRIC_LABELS[t.metric]} at {formatValue(t)},{' '}
                  {mutes[alertId(t)].mode === 'always' ? 'muted for good, back if it gets worse' : 'muted until it changes'}.{' '}
                  <button type="button" onClick={() => restore(t)} className={LINK_BUTTON} aria-label={`Restore the alert on ${alertLabel(t)}`}>
                    Restore
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <p className="text-[10px] text-[#00ff9d]/50 uppercase mt-4 leading-relaxed">
        Rules: a line through the share of network cap over the last {CAP_WINDOW} measurements, alerting when it reaches {CAP_WARNING_PCT}% within {CAP_HORIZON_COMMITS} commits; creep is a metric that rose in each of the last {CREEP_RISES} measurements and by {CREEP_TOTAL_PCT}% or more in total.
        {hasComparison && !capRuleApplies && ` The cap rule needs ${CAP_WINDOW} measurements with a network-cap figure, which no function has here.`}
      </p>
      {hasComparison && (
        <p className="text-[10px] text-[#00ff9d]/50 uppercase mt-2 leading-relaxed">
          {storable
            ? 'Muted alerts are kept only in this browser, for this data source. A muted alert comes back when its value gets worse.'
            : 'This data source address looks like it holds a token, so muted alerts are not saved and last only until the page is reloaded. A muted alert comes back when its value gets worse.'}
        </p>
      )}
    </section>
  );
}

export default memo(TrendAlerts);
