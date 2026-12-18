import { Info } from 'lucide-react';
import type { Snapshot } from '../api';

// Shown when the data source has only one snapshot, so the page says what the numbers
// are, which comparisons are unavailable, and how to add more snapshots.
function SingleSnapshotGuide({ snapshot }: { snapshot: Snapshot }) {
  const generated = snapshot.generated_at || 'not recorded';
  return (
    <div role="note" aria-label="Single snapshot" className="glass-panel p-6 mb-8 border border-[#00ff9d]/40 bg-[#00ff9d]/5 flex items-start gap-4">
      <Info className="w-6 h-6 text-[#00ff9d] shrink-0" />
      <div className="text-xs text-[#00ff9d]/80 leading-relaxed space-y-2">
        <h2 className="text-sm font-bold text-[#00ff9d] tracking-widest uppercase">Single snapshot</h2>
        <p>
          These numbers are one measurement, not a history: CPU instructions, read/write bytes and footprint
          entries are the resources each function used in a single run on {snapshot.network || 'an unknown network'}{' '}
          (generated {generated}). There is no earlier snapshot to compare with, so change percentages are empty
          and the regression card says it needs two snapshots.
        </p>
        <p>
          To start a history, run the Budget Gate GitHub Action with <code>history-branch</code> set so it appends
          a snapshot on each push, or load two or more snapshots together as a JSON array. A list is ordered by
          each snapshot&apos;s <code>generated_at</code> time.
        </p>
      </div>
    </div>
  );
}

export default SingleSnapshotGuide;
