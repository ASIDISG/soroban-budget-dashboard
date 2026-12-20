import { Activity, AlertTriangle, CheckCircle2, Database, Info, Server } from 'lucide-react';
import type { Snapshot } from '../api';
import { METRIC_LABELS } from '../metrics';
import type { RegressionSummary } from '../metrics';

interface StatusCardsProps {
  latestSnapshot: Snapshot;
  regression: RegressionSummary;
  functionCount: number;
}

function StatusCards({ latestSnapshot, regression, functionCount }: StatusCardsProps) {
  // With a single snapshot there is nothing to compare, so no regression state either.
  const hasComparison = regression.comparable;
  const regressionStatus = !hasComparison ? 'Not enough snapshots' : regression.hasRegression ? 'Regression Detected' : 'Clear';
  // Tailwind classes for each state: no comparison, clear, regression.
  const tone = (none: string, clear: string, regressed: string) =>
    !hasComparison ? none : regressionStatus === 'Clear' ? clear : regressed;
  const affectedLabel = regression.hasRegression
    ? `${regression.affectedFunctions} ${regression.affectedFunctions === 1 ? 'function' : 'functions'}: ${regression.affectedMetrics.map(m => METRIC_LABELS[m]).join(', ')}`
    : null;

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
      <div className="glass-panel p-6 flex flex-col justify-center relative overflow-hidden group hover:border-[#00ff9d] transition-all duration-300">
        <div className="flex items-center gap-3 mb-3 text-[#00ff9d]">
          <Database className="w-5 h-5" />
          <h3 className="font-bold text-xs tracking-widest uppercase">SYS.LATEST_COMMIT</h3>
        </div>
        <p className="text-3xl font-bold text-white tracking-tight mb-1">{latestSnapshot.commit_sha ? latestSnapshot.commit_sha.substring(0, 7) : 'not recorded'}</p>
        <p className="text-[10px] text-[#00ff9d]/50 uppercase mt-1">Most recent code snapshot analyzed.</p>
        <p className="text-xs text-[#00ff9d]/60 mt-2 uppercase">GEN_TIME: {latestSnapshot.generated_at ? new Date(latestSnapshot.generated_at).toLocaleString() : 'not recorded'}</p>
      </div>

      <div className={`glass-panel p-6 flex items-center justify-between relative overflow-hidden group transition-all duration-300 ${tone('border-[#00ff9d]/30', 'border-[#00ff9d]/40 shadow-[0_0_15px_rgba(0,255,157,0.1)]', 'border-[#ff0080] shadow-[0_0_30px_rgba(255,0,128,0.3)] bg-[#ff0080]/5')}`}>
        <div className="relative z-10 flex flex-col justify-center">
          <div className={`flex items-center gap-3 mb-3 ${tone('text-[#00ff9d]/70', 'text-[#00ff9d]', 'text-[#ff0080]')}`}>
            <Activity className="w-5 h-5" />
            <h3 className="font-bold text-xs tracking-widest uppercase">SYS.REGRESSION_STATE</h3>
          </div>
          <p className={`text-xl font-bold tracking-widest uppercase mb-1 ${tone('text-[#00ff9d]/70', 'text-[#00ff9d]', 'text-[#ff0080] animate-pulse')}`}>
            {regressionStatus}
          </p>
          {affectedLabel && (
            <p className="text-xs text-[#ff0080] mt-1">{affectedLabel}</p>
          )}
          <p className={`text-[10px] uppercase mt-1 ${tone('text-[#00ff9d]/50', 'text-[#00ff9d]/50', 'text-[#ff0080]/60')}`}>
            {hasComparison ? <>Monitors all 5 metrics for {'>'}10% rises or any rise from 0.</> : 'Needs two snapshots to compare.'}
          </p>
        </div>
        <div className="relative z-10">
          {!hasComparison ? (
            <Info className="w-12 h-12 text-[#00ff9d]/30" />
          ) : regressionStatus === 'Clear' ? (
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
        <p className="text-3xl font-bold text-white tracking-tight mb-1">{functionCount} <span className="text-sm text-[#00ff9d] uppercase tracking-widest">Active</span></p>
        <p className="text-[10px] text-[#00ff9d]/50 uppercase mt-1">Smart contract functions currently profiled.</p>
      </div>
    </div>
  );
}

export default StatusCards;
