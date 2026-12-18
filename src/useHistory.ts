import { useCallback, useEffect, useState } from 'react';
import { fetchSnapshotHistory, githubFetchInfo, RateLimitError } from './api';
import type { SnapshotHistory } from './api';

export interface FetchInfo {
  fetchedAt: Date;
  freshUntil: Date;
}

export type HistoryState =
  | { status: 'loading' }
  // At least one snapshot. fetchInfo is null unless the source is a github:// URL.
  | { status: 'ready'; history: SnapshotHistory; fetchInfo: FetchInfo | null }
  | { status: 'empty' }
  | { status: 'rate-limited'; error: RateLimitError }
  | { status: 'failed'; error: Error };

const LOADING: HistoryState = { status: 'loading' };

function loadedState(source: string, history: SnapshotHistory): HistoryState {
  if (history.snapshots.length === 0) return { status: 'empty' };
  return { status: 'ready', history, fetchInfo: source.startsWith('github://') ? githubFetchInfo(source) : null };
}

function failedState(error: unknown): HistoryState {
  if (error instanceof RateLimitError) return { status: 'rate-limited', error };
  return { status: 'failed', error: error instanceof Error ? error : new Error(String(error)) };
}

// Every load is a new object, and a result counts only for the load it belongs to, so an old
// answer can never be shown for a newer request. A null request loads nothing.
function useHistoryRequest(initial: { source: string } | null) {
  const [request, setRequest] = useState(initial);
  const [result, setResult] = useState<{ request: object; state: HistoryState } | null>(null);

  useEffect(() => {
    if (!request) return;
    let current = true;
    const finish = (state: HistoryState) => {
      if (current) setResult({ request, state });
    };
    fetchSnapshotHistory(request.source).then(
      history => finish(loadedState(request.source, history)),
      (error: unknown) => finish(failedState(error)),
    );
    return () => { current = false };
  }, [request]);

  const load = useCallback((source: string) => setRequest({ source }), []);
  const clear = useCallback(() => setRequest(null), []);
  const state = request && (result?.request === request ? result.state : LOADING);
  return { request, state, load, clear };
}

// Loads the history of a source: '' is the sample data, shown first. load() with the same source
// reloads it.
export function useHistory(): { source: string; state: HistoryState; load: (source: string) => void } {
  const { request, state, load } = useHistoryRequest({ source: '' });
  return { source: request?.source ?? '', state: state ?? LOADING, load };
}

// A second, independent history, empty until a source is loaded: its loading and errors never
// touch the first. clear() empties it again.
export function useSecondHistory(): {
  source: string | null;
  state: HistoryState | null;
  load: (source: string) => void;
  clear: () => void;
} {
  const { request, state, load, clear } = useHistoryRequest(null);
  return { source: request?.source ?? null, state, load, clear };
}
