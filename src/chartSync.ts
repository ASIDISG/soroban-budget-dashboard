import type { MouseHandlerDataParam } from 'recharts';

// Charts with this id share their tooltip and cursor: pointing at a commit shows it in all of them.
// Every chart draws one row per visible snapshot, so an index means the same commit in each.
export const SYNC_ID = 'budget-metrics';

// The data index under the pointer, or null when the pointer is not over a commit.
export function pointIndex(state: MouseHandlerDataParam): number | null {
  const index = Number(state.activeTooltipIndex);
  return state.activeTooltipIndex == null || !Number.isInteger(index) ? null : index;
}
