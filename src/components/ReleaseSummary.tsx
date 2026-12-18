import { memo, useMemo, useState } from 'react';
import { ScrollText } from 'lucide-react';
import type { Snapshot } from '../api';
import { compareSnapshots, releaseSummary } from '../releaseSummary';
import CopyActions from './CopyActions';

interface ReleaseSummaryProps {
  snapshots: Snapshot[];
  sourceKey: string;
}

// The position is part of the label, so two snapshots of the same commit can still be told apart.
function snapshotLabel(s: Snapshot, index: number): string {
  const commit = s.commit_sha ? s.commit_sha.substring(0, 7) : 'commit not recorded';
  const date = s.generated_at ? s.generated_at.substring(0, 10) : 'date not recorded';
  return `#${index + 1} · ${commit} · ${date}`;
}

const selectClass = 'glass-input text-[#00ff9d] text-xs px-2 py-1 outline-none cursor-pointer font-mono bg-[#030303] max-w-full';

/**
 * A short Markdown text for release notes between two snapshots the user picks: the history
 * does not know which commits were releases.
 */
function ReleaseSummary({ snapshots, sourceKey }: ReleaseSummaryProps) {
  const last = snapshots.length - 1;
  const [start, setStart] = useState(0);
  // null: the latest snapshot, so the end follows a history that grows.
  const [end, setEnd] = useState<number | null>(null);
  // A new history can be shorter than the picked positions.
  const from = Math.min(start, last);
  const to = end === null ? last : Math.min(end, last);

  const text = useMemo(
    () => (from < to ? releaseSummary(compareSnapshots(snapshots[from], snapshots[to]), sourceKey) : ''),
    [snapshots, from, to, sourceKey],
  );

  const options = snapshots.map((s, i) => (
    <option key={i} value={i} className="bg-[#030303]">{snapshotLabel(s, i)}</option>
  ));

  return (
    <section aria-label="Release summary" className="glass-panel p-6 mb-8 font-mono border border-[#00ff9d]/30">
      <div className="flex items-center gap-2 mb-2 text-[#00ff9d]">
        <ScrollText className="w-5 h-5" />
        <h2 className="text-sm font-bold tracking-widest uppercase">Release summary</h2>
      </div>
      <p className="text-xs text-[#00ff9d]/70 mb-4">
        Pick the snapshots of two releases for a short Markdown text: what got cheaper, what got dearer and by how much.
      </p>

      <div className="flex flex-wrap items-center gap-3 mb-4">
        <label className="text-[10px] text-[#00ff9d]/70 uppercase tracking-widest flex items-center gap-2">
          From
          <select aria-label="Release summary start" value={from} onChange={e => setStart(Number(e.target.value))} className={selectClass}>
            {options}
          </select>
        </label>
        <label className="text-[10px] text-[#00ff9d]/70 uppercase tracking-widest flex items-center gap-2">
          To
          <select aria-label="Release summary end" value={to} onChange={e => setEnd(Number(e.target.value))} className={selectClass}>
            {options}
          </select>
        </label>
      </div>

      {from < to ? (
        <>
          <pre aria-label="Release summary text" className="text-[11px] text-[#00ff9d]/90 whitespace-pre-wrap break-words border border-[#00ff9d]/20 p-3 mb-2">
            {text}
          </pre>
          <CopyActions options={[{ label: 'Markdown', description: 'Copy the release summary as Markdown', text: () => text }]} prefix="Copy summary as" />
        </>
      ) : (
        <p role="alert" className="text-xs text-[#ff0080]">
          {from === to ? 'Pick two different snapshots.' : 'The start is newer than the end. Pick an older start.'}
        </p>
      )}
    </section>
  );
}

export default memo(ReleaseSummary);
