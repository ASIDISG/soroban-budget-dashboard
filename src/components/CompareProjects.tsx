import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { AlertTriangle, GitCompare, Link2, Unlink, X } from 'lucide-react';
import type { HistoryState } from '../useHistory';
import { useSecondHistory } from '../useHistory';
import { compareValues, compareWarnings, latestFunctions, pairFunctions, sourceLabel } from '../compare';
import type { ComparedMetric, ManualPair, ProjectFunctions } from '../compare';
import type { MetricKey } from '../metrics';

const METRIC_LABELS: Record<MetricKey, string> = {
  cpu_instructions: 'CPU instructions',
  read_bytes: 'Read bytes',
  write_bytes: 'Write bytes',
  read_entries: 'All entries',
  write_entries: 'Read-write entries',
};

const integer = new Intl.NumberFormat('en-US');

function formatValue(value: number | null): string {
  return value === null ? 'not reported' : integer.format(value);
}

function formatDifference({ a, b, difference }: ComparedMetric): string {
  if (difference === null) return a === 0 && b !== null ? 'no % of 0' : 'not comparable';
  const rounded = Math.round(difference * 10) / 10;
  if (rounded === 0) return difference === 0 ? '±0%' : `${difference > 0 ? '+' : '-'}<0.1%`;
  return `${rounded > 0 ? '+' : ''}${rounded}%`;
}

const th = 'px-3 py-2 text-[10px] text-[#00ff9d]/60 uppercase tracking-widest font-normal text-left';
const td = 'px-3 py-2 text-xs';

// What one side shows when it has no history to compare yet.
function sideStatus(state: HistoryState | null): string | null {
  if (!state) return null;
  switch (state.status) {
    case 'loading': return 'Loading…';
    case 'empty': return 'This history has no snapshots.';
    case 'rate-limited': return `Could not be loaded: ${state.error.message}`;
    case 'failed': return `Could not be loaded: ${state.error.message}`;
    case 'ready': return null;
  }
}

function ProjectCard({ side, label, project, status }: { side: 'A' | 'B'; label: string; project: ProjectFunctions | null; status: string | null }) {
  return (
    <div className="border border-[#00ff9d]/20 bg-[#00ff9d]/5 p-3 text-xs min-w-0" aria-label={`Project ${side}`} role="group">
      <p className="text-[#00ff9d] font-bold break-all">
        <span className="text-[#00ff9d]/60">{side}:</span> {label}
      </p>
      {project ? (
        <p className="text-[#00ff9d]/70 mt-1">
          {project.snapshot.network || 'network not recorded'} · schema {project.snapshot.schema_version} · latest snapshot {project.snapshot.commit_sha ? project.snapshot.commit_sha.slice(0, 7) : 'without a commit'}, measured {project.snapshot.generated_at || 'at a time not recorded'} · {project.functions.size} {project.functions.size === 1 ? 'function' : 'functions'}
        </p>
      ) : (
        <p className={`mt-1 ${status?.startsWith('Could not') ? 'text-[#ff0080]' : 'text-[#00ff9d]/60'}`} role={status?.startsWith('Could not') ? 'alert' : undefined}>
          {status}
        </p>
      )}
    </div>
  );
}

interface CompareProjectsProps {
  // The page's own source ('' is the sample data) and its state: project A.
  source: string;
  state: HistoryState;
}

// A second data source next to the page's own, and a table of both projects' latest values.
// The second source loads on its own, so an error on either side leaves the other as it is.
function CompareProjects({ source, state }: CompareProjectsProps) {
  const second = useSecondHistory();
  const [url, setUrl] = useState('');
  const [manual, setManual] = useState<ManualPair[]>([]);
  const [pickA, setPickA] = useState('');
  const [pickB, setPickB] = useState('');

  const projectA = useMemo(() => (state.status === 'ready' ? latestFunctions(state.history) : null), [state]);
  const secondState = second.state;
  const projectB = useMemo(
    () => (secondState?.status === 'ready' ? latestFunctions(secondState.history) : null),
    [secondState],
  );

  const pairing = useMemo(
    () => (projectA && projectB ? pairFunctions([...projectA.functions.keys()], [...projectB.functions.keys()], manual) : null),
    [projectA, projectB, manual],
  );
  const warnings = projectA && projectB ? compareWarnings(projectA.snapshot, projectB.snapshot) : [];

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const next = url.trim();
    if (next) second.load(next);
  };

  const remove = () => {
    second.clear();
    setUrl('');
    setManual([]);
  };

  // The pick falls back to the first function still without a partner.
  const chosenA = pairing?.unpairedA.includes(pickA) ? pickA : (pairing?.unpairedA[0] ?? '');
  const chosenB = pairing?.unpairedB.includes(pickB) ? pickB : (pairing?.unpairedB[0] ?? '');
  const pairByHand = () => {
    if (chosenA && chosenB) setManual(current => [...current, { a: chosenA, b: chosenB }]);
  };
  const unpair = (a: string, b: string) => setManual(current => current.filter(p => p.a !== a || p.b !== b));

  const labelA = sourceLabel(source);
  const labelB = second.source === null ? '' : sourceLabel(second.source);

  return (
    <section className="p-6 bg-black/40 border border-[#00ff9d]/20" aria-label="Compare projects">
      <h3 className="text-sm font-bold text-[#00ff9d] uppercase tracking-widest mb-1 flex items-center gap-2">
        <GitCompare className="w-4 h-4" aria-hidden /> Compare projects
      </h3>
      <p className="text-[10px] text-[#00ff9d]/50 uppercase mb-4">
        Load a second history next to this one to compare the latest values of both projects.
      </p>

      <form onSubmit={submit} className="flex flex-col sm:flex-row gap-2 mb-4">
        <label htmlFor="compare-source" className="sr-only">Second data source</label>
        <input
          id="compare-source"
          type="text"
          value={url}
          onChange={event => setUrl(event.target.value)}
          placeholder="Second data source (github:// or https:// URL of a history.json)"
          className="glass-input text-[#00ff9d] text-xs p-2 flex-1 min-w-0 outline-none font-mono"
        />
        <button type="submit" className="glass-button px-4 py-2 text-xs whitespace-nowrap flex items-center gap-2" disabled={!url.trim()}>
          <GitCompare className="w-4 h-4" aria-hidden /> Compare
        </button>
        {second.source !== null && (
          <button type="button" onClick={remove} className="glass-button px-4 py-2 text-xs whitespace-nowrap flex items-center gap-2">
            <X className="w-4 h-4" aria-hidden /> Remove second source
          </button>
        )}
      </form>

      {second.source !== null && (
        <>
          <div className="grid gap-3 md:grid-cols-2 mb-4">
            <ProjectCard side="A" label={labelA} project={projectA} status={sideStatus(state)} />
            <ProjectCard side="B" label={labelB} project={projectB} status={sideStatus(secondState)} />
          </div>

          {projectA && projectB && pairing && (
            <>
              <div className="space-y-2 mb-4">
                {warnings.map(w => (
                  <p key={w.kind} role="alert" className="text-xs text-[#ff0080] border-l-2 border-[#ff0080] pl-3 py-1 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden /> <span>{w.text}</span>
                  </p>
                ))}
                <p className="text-[10px] text-[#00ff9d]/60 border-l-2 border-[#00ff9d]/40 pl-3 py-1">
                  Snapshots do not record the protocol version, so it cannot be checked. Costs and limits can change with a protocol upgrade: compare snapshots measured around the same time (see the dates above).
                </p>
              </div>

              {pairing.pairs.length === 0 ? (
                <p className="text-xs text-[#00ff9d]/70 mb-4">No functions have the same name. Pair them by hand below.</p>
              ) : (
                <div className="overflow-x-auto mb-4">
                  <table className="w-full border-collapse font-mono">
                    <caption className="sr-only">Latest values of project A and project B, and how much more or less B uses</caption>
                    <thead>
                      <tr className="border-b border-[#00ff9d]/20">
                        <th className={th} scope="col">Functions</th>
                        <th className={th} scope="col">Metric</th>
                        <th className={`${th} text-right`} scope="col">A</th>
                        <th className={`${th} text-right`} scope="col">B</th>
                        <th className={`${th} text-right`} scope="col">B vs A</th>
                      </tr>
                    </thead>
                    {pairing.pairs.map(pair => {
                      const metrics = compareValues(projectA.functions.get(pair.a), projectB.functions.get(pair.b));
                      const name = pair.how === 'name' ? pair.a : `${pair.a} ↔ ${pair.b}`;
                      return (
                        <tbody key={`${pair.a}\u0000${pair.b}`} className="border-b border-[#00ff9d]/20">
                          {metrics.map((m, i) => (
                            <tr key={m.key} className="border-b border-[#00ff9d]/5">
                              {i === 0 && (
                                <th scope="rowgroup" rowSpan={metrics.length} className={`${td} text-left align-top text-[#00ff9d] font-bold`}>
                                  {name}
                                  {pair.how === 'hand' && (
                                    <span className="block font-normal text-[10px] text-[#00ff9d]/60 mt-1">
                                      paired by hand{' '}
                                      <button type="button" onClick={() => unpair(pair.a, pair.b)} className="underline inline-flex items-center gap-1" aria-label={`Unpair ${pair.a} and ${pair.b}`}>
                                        <Unlink className="w-3 h-3" aria-hidden /> unpair
                                      </button>
                                    </span>
                                  )}
                                </th>
                              )}
                              <th scope="row" className={`${td} text-left font-normal text-[#00ff9d]/70`}>{METRIC_LABELS[m.key]}</th>
                              <td className={`${td} text-right tabular-nums ${m.a === null ? 'text-[#00ff9d]/40' : 'text-white'}`}>{formatValue(m.a)}</td>
                              <td className={`${td} text-right tabular-nums ${m.b === null ? 'text-[#00ff9d]/40' : 'text-white'}`}>{formatValue(m.b)}</td>
                              <td className={`${td} text-right tabular-nums ${m.difference === null ? 'text-[#00ff9d]/40' : m.difference > 0 ? 'text-[#ff0080]' : 'text-[#00ff9d]'}`}>
                                {formatDifference(m)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      );
                    })}
                  </table>
                  <p className="text-[10px] text-[#00ff9d]/50 mt-2">
                    B vs A: how much more (+) or less (-) project B uses than project A for the same work.
                  </p>
                </div>
              )}

              {(pairing.unpairedA.length > 0 || pairing.unpairedB.length > 0) && (
                <div className="border-t border-[#00ff9d]/20 pt-4 text-xs">
                  <p className="text-[#00ff9d]/70 mb-2">
                    Only in A: {pairing.unpairedA.join(', ') || 'none'}. Only in B: {pairing.unpairedB.join(', ') || 'none'}.
                  </p>
                  {pairing.unpairedA.length > 0 && pairing.unpairedB.length > 0 && (
                    <div className="flex flex-col sm:flex-row sm:items-end gap-2">
                      <label className="flex flex-col gap-1 text-[10px] text-[#00ff9d] uppercase tracking-widest">
                        Function in A
                        <select value={chosenA} onChange={event => setPickA(event.target.value)} className="glass-input text-[#00ff9d] text-xs p-2 font-mono normal-case tracking-normal">
                          {pairing.unpairedA.map(n => <option key={n} value={n} className="bg-[#030303]">{n}</option>)}
                        </select>
                      </label>
                      <label className="flex flex-col gap-1 text-[10px] text-[#00ff9d] uppercase tracking-widest">
                        Function in B
                        <select value={chosenB} onChange={event => setPickB(event.target.value)} className="glass-input text-[#00ff9d] text-xs p-2 font-mono normal-case tracking-normal">
                          {pairing.unpairedB.map(n => <option key={n} value={n} className="bg-[#030303]">{n}</option>)}
                        </select>
                      </label>
                      <button type="button" onClick={pairByHand} className="glass-button px-4 py-2 text-xs whitespace-nowrap flex items-center gap-2">
                        <Link2 className="w-4 h-4" aria-hidden /> Pair by hand
                      </button>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}

export default CompareProjects;
