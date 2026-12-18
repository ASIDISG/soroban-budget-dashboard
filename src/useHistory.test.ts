import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from './api';
import type { SnapshotHistory } from './api';
import { useHistory, useSecondHistory } from './useHistory';

vi.mock('./api', async () => {
  const actual = await vi.importActual<typeof import('./api')>('./api');
  return { ...actual, fetchSnapshotHistory: vi.fn(), githubFetchInfo: vi.fn() };
});

const fetchHistory = vi.mocked(api.fetchSnapshotHistory);
const info = { fetchedAt: new Date(1000), freshUntil: new Date(61_000) };

function historyOf(commit: string): SnapshotHistory {
  return { snapshots: [{ schema_version: '2.0', network: 'testnet', generated_at: '', commit_sha: commit, functions: [] }] };
}

// Answers each request only when the test says so, in any order.
function controlledFetches() {
  const requests: { resolve: (history: SnapshotHistory) => void; reject: (error: Error) => void }[] = [];
  fetchHistory.mockImplementation(() => new Promise((resolve, reject) => {
    requests.push({ resolve, reject });
  }));
  return requests;
}

describe('useHistory', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(api.githubFetchInfo).mockReturnValue(info);
  });

  it('loads the sample data first', async () => {
    const history = historyOf('a');
    fetchHistory.mockResolvedValue(history);
    const { result } = renderHook(() => useHistory());

    expect(result.current).toMatchObject({ source: '', state: { status: 'loading' } });
    await waitFor(() => expect(result.current.state).toEqual({ status: 'ready', history, fetchInfo: null }));
    expect(fetchHistory).toHaveBeenCalledExactlyOnceWith('');
  });

  const rateLimit = new api.RateLimitError('limited', null);
  const failure = new Error('broken');
  it.each([
    { name: 'an empty history', answer: () => Promise.resolve({ snapshots: [] }), want: { status: 'empty' } },
    { name: 'a rate limit', answer: () => Promise.reject(rateLimit), want: { status: 'rate-limited', error: rateLimit } },
    { name: 'an error', answer: () => Promise.reject(failure), want: { status: 'failed', error: failure } },
    { name: 'a thrown value that is not an error', answer: () => Promise.reject('text'), want: { status: 'failed', error: new Error('text') } },
  ])('reports $name', async ({ answer, want }) => {
    fetchHistory.mockImplementation(answer);
    const { result } = renderHook(() => useHistory());

    await waitFor(() => expect(result.current.state).toEqual(want));
  });

  it('gives the fetch time for a github:// source only', async () => {
    const history = historyOf('a');
    fetchHistory.mockResolvedValue(history);
    const { result } = renderHook(() => useHistory());

    act(() => result.current.load('github://o/r/main/h.json'));
    await waitFor(() => expect(result.current.state).toEqual({ status: 'ready', history, fetchInfo: info }));

    act(() => result.current.load('https://example.test/h.json'));
    await waitFor(() => expect(result.current.state).toEqual({ status: 'ready', history, fetchInfo: null }));
  });

  it('drops the old error at once when another source is loaded', async () => {
    fetchHistory.mockRejectedValueOnce(failure).mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useHistory());
    await waitFor(() => expect(result.current.state.status).toBe('failed'));

    act(() => result.current.load('https://example.test/h.json'));
    expect(result.current.state).toEqual({ status: 'loading' });
  });

  it('loads the same source again', async () => {
    const requests = controlledFetches();
    const { result } = renderHook(() => useHistory());
    await act(async () => requests[0].resolve(historyOf('old')));

    act(() => result.current.load(''));
    expect(result.current.state).toEqual({ status: 'loading' });
    await act(async () => requests[1].resolve(historyOf('new')));
    expect(result.current.state).toMatchObject({ status: 'ready', history: historyOf('new') });
  });

  it('ignores an old answer that arrives before the newer one', async () => {
    const requests = controlledFetches();
    const { result } = renderHook(() => useHistory());
    act(() => result.current.load('https://example.test/b.json'));
    act(() => result.current.load('https://example.test/c.json'));

    await act(async () => requests[0].resolve(historyOf('a')));
    await act(async () => requests[1].reject(failure));
    expect(result.current.state).toEqual({ status: 'loading' });

    await act(async () => requests[2].resolve(historyOf('c')));
    expect(result.current.state).toMatchObject({ status: 'ready', history: historyOf('c') });
  });

  it('ignores an old answer that arrives after the newer one', async () => {
    const requests = controlledFetches();
    const { result } = renderHook(() => useHistory());
    act(() => result.current.load('https://example.test/b.json'));

    await act(async () => requests[1].resolve(historyOf('b')));
    await act(async () => requests[0].resolve(historyOf('a')));
    expect(result.current.source).toBe('https://example.test/b.json');
    expect(result.current.state).toMatchObject({ status: 'ready', history: historyOf('b') });
  });
});

describe('useSecondHistory', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(api.githubFetchInfo).mockReturnValue(info);
  });

  it('loads nothing until a source is given', () => {
    const { result } = renderHook(() => useSecondHistory());
    expect(result.current).toMatchObject({ source: null, state: null });
    expect(fetchHistory).not.toHaveBeenCalled();
  });

  it('loads a source, keeps a failure to itself, and clears', async () => {
    const requests = controlledFetches();
    const { result } = renderHook(() => useSecondHistory());

    act(() => result.current.load('https://example.test/b.json'));
    expect(result.current).toMatchObject({ source: 'https://example.test/b.json', state: { status: 'loading' } });
    await act(async () => requests[0].reject(new Error('broken')));
    expect(result.current.state).toMatchObject({ status: 'failed', error: { message: 'broken' } });

    act(() => result.current.load('https://example.test/c.json'));
    await act(async () => requests[1].resolve(historyOf('c')));
    expect(result.current.state).toEqual({ status: 'ready', history: historyOf('c'), fetchInfo: null });

    act(() => result.current.clear());
    expect(result.current).toMatchObject({ source: null, state: null });
    expect(fetchHistory).toHaveBeenCalledTimes(2);
  });

  it('ignores an answer that arrives after clearing', async () => {
    const requests = controlledFetches();
    const { result } = renderHook(() => useSecondHistory());
    act(() => result.current.load('https://example.test/b.json'));
    act(() => result.current.clear());
    await act(async () => requests[0].resolve(historyOf('b')));
    expect(result.current.state).toBeNull();
  });
});
