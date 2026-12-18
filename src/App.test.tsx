import { cloneElement, isValidElement } from 'react';
import type { ComponentProps } from 'react';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import App from './App';
import * as api from './api';
import type { Snapshot, SnapshotFunction, SnapshotHistory } from './api';
import { RECENT_SOURCES_KEY } from './recentSources';

// Mock the API fetch module
vi.mock('./api', async () => {
  const actual = await vi.importActual<typeof import('./api')>('./api');
  return {
    ...actual,
    fetchSnapshotHistory: vi.fn(),
    githubFetchInfo: vi.fn(() => null),
  };
});

// Counts chart renders, to check that typing in the data source box leaves the charts alone.
// ResponsiveContainer is counted because jsdom has no layout: it measures 0x0 and never renders
// the LineChart inside it. Tests that need a drawn chart set drawCharts.drawn, which gives
// each chart a fixed size instead.
const chartRender = vi.hoisted(() => vi.fn());
const drawCharts = vi.hoisted(() => ({ drawn: false }));
vi.mock('recharts', async () => {
  const actual = await vi.importActual<typeof import('recharts')>('recharts');
  const CountedResponsiveContainer = (props: ComponentProps<typeof actual.ResponsiveContainer>) => {
    chartRender();
    if (drawCharts.drawn && isValidElement<{ width?: number; height?: number }>(props.children)) {
      return cloneElement(props.children, { width: 800, height: 300 });
    }
    return <actual.ResponsiveContainer {...props} />;
  };
  // A stand-in for the Brush, whose dragging jsdom cannot do, so tests can pick a range.
  const TestBrush = ({ onChange }: ComponentProps<typeof actual.Brush>) => (
    <foreignObject>
      <button type="button" onClick={() => onChange?.({ startIndex: 1, endIndex: 2 })}>Select snapshots 2 to 3</button>
    </foreignObject>
  );
  return { ...actual, ResponsiveContainer: CountedResponsiveContainer, Brush: TestBrush };
});

// Recharts' ResponsiveContainer needs ResizeObserver, which jsdom does not provide.
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const fetchHistory = vi.mocked(api.fetchSnapshotHistory);

function fn(name: string, cpu: number): SnapshotFunction {
  return {
    name,
    fixture_id: `${name}_fixture`,
    cpu_instructions: cpu,
    memory_bytes: 0,
    read_bytes: 0,
    write_bytes: 0,
    pct_of_network_cap: 0,
  };
}

function snapshot(commit: string, functions: SnapshotFunction[]): Snapshot {
  return {
    schema_version: '1.0',
    network: 'testnet',
    generated_at: '2026-08-01T12:00:00Z',
    commit_sha: commit,
    functions,
  };
}

describe('Dashboard App UI Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
  });

  it('shows loading state initially', () => {
    // An unresolved promise keeps the page in its loading state.
    fetchHistory.mockReturnValue(new Promise(() => {}));
    render(<App />);
    expect(screen.getByText(/Establishing connection/i)).toBeInTheDocument();
  });

  it('displays an error message when data fetching fails', async () => {
    const errorMsg = 'Failed to fetch history: Not Found';
    fetchHistory.mockRejectedValue(new Error(errorMsg));

    render(<App />);

    expect(await screen.findByText('CRITICAL SYSTEM ERROR')).toBeInTheDocument();
    expect(screen.getByText(errorMsg)).toBeInTheDocument();
  });

  it('shows a rate-limited state with the retry time', async () => {
    const retryAt = new Date(Date.UTC(2026, 9, 27, 13, 0, 0));
    fetchHistory.mockRejectedValue(new api.RateLimitError('The data source is rate-limiting requests (HTTP 403).', retryAt));

    render(<App />);

    expect(await screen.findByText('RATE_LIMITED')).toBeInTheDocument();
    expect(screen.getByText('The data source is rate-limiting requests (HTTP 403).')).toBeInTheDocument();
    expect(screen.getByText(`Try again after ${retryAt.toLocaleString()}.`)).toBeInTheDocument();
    expect(screen.queryByText('CRITICAL SYSTEM ERROR')).not.toBeInTheDocument();
  });

  it('shows the empty state when the history has no snapshots', async () => {
    fetchHistory.mockResolvedValue({ snapshots: [] });

    render(<App />);

    expect(await screen.findByText('NO_DATA_STREAM')).toBeInTheDocument();
  });

  it('renders a one-snapshot history as a single snapshot with its guide', async () => {
    const history: SnapshotHistory = {
      snapshots: [snapshot('abc1234', [fn('mint', 100), fn('burn', 200)])],
    };
    fetchHistory.mockResolvedValue(history);

    render(<App />);

    expect(await screen.findByText('RESOURCE_TELEMETRY')).toBeInTheDocument();
    expect(screen.getByText('SYS.REGRESSION_STATE')).toBeInTheDocument();
    expect(screen.getByText('Not enough snapshots')).toBeInTheDocument();
    expect(screen.queryByText('Clear')).not.toBeInTheDocument();
    expect(screen.getByText(/Needs two snapshots to compare/)).toBeInTheDocument();
    expect(screen.getByRole('note', { name: 'Single snapshot' })).toHaveTextContent('one measurement, not a history');
    expect(screen.getByRole('note', { name: 'Single snapshot' })).toHaveTextContent('history-branch');
    expect(screen.getByText('SYS.LATEST_COMMIT').parentElement?.parentElement).toHaveTextContent('abc1234');

    const picker = screen.getByRole('combobox', { name: /Function/i });
    expect(picker).toHaveValue('All functions (aggregate)');
    fireEvent.focus(picker);
    expect(screen.getByRole('option', { name: 'All functions (aggregate)' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'mint' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'burn' })).toBeInTheDocument();

    expect(screen.getByText('Active')).toBeInTheDocument();
  });

  it('drops the single-snapshot guide and shows Clear once there is a history', async () => {
    fetchHistory.mockResolvedValue({
      snapshots: [
        snapshot('aaaaaaa', [fn('mint', 100)]),
        snapshot('bbbbbbb', [fn('mint', 100)]),
      ],
    });
    render(<App />);

    expect(await screen.findByText('Clear')).toBeInTheDocument();
    expect(screen.queryByRole('note', { name: 'Single snapshot' })).not.toBeInTheDocument();
    expect(screen.queryByText('Not enough snapshots')).not.toBeInTheDocument();
  });

  it('labels the built-in history as sample data, with no demo button or sync badge', async () => {
    fetchHistory.mockResolvedValue({ snapshots: [snapshot('abc1234', [fn('mint', 100)])] });

    render(<App />);

    const note = await screen.findByRole('note', { name: 'Sample data' });
    expect(note).toHaveTextContent('not measurements of any contract');
    expect(fetchHistory).toHaveBeenCalledWith('');
    expect(screen.queryByText(/RUN DEMO BUDGET TEST/)).not.toBeInTheDocument();
    expect(screen.queryByText(/TESTNET_SYNC_ACTIVE/)).not.toBeInTheDocument();
  });

  it('drops the sample data label once a data source URL is applied', async () => {
    fetchHistory.mockResolvedValue({ snapshots: [snapshot('abc1234', [fn('mint', 100)])] });

    render(<App />);
    await screen.findByRole('note', { name: 'Sample data' });

    fireEvent.change(screen.getByPlaceholderText('DATASOURCE_URL'), { target: { value: 'https://example.test/history.json' } });
    fireEvent.click(screen.getByRole('button', { name: 'Refresh Data' }));

    await screen.findByText('RESOURCE_TELEMETRY');
    expect(fetchHistory).toHaveBeenLastCalledWith('https://example.test/history.json');
    expect(screen.queryByRole('note', { name: 'Sample data' })).not.toBeInTheDocument();
  });

  // In a production build, re-rendering the charts on every keystroke crashed the page after
  // about 30 characters (React error #185). Typing must not re-render them at all.
  it('does not re-render the charts while a data source URL is typed', async () => {
    fetchHistory.mockResolvedValue({ snapshots: [snapshot('abc1234', [fn('mint', 100)])] });

    render(<App />);
    await screen.findByText('RESOURCE_TELEMETRY');
    const rendersBefore = chartRender.mock.calls.length;
    expect(rendersBefore).toBeGreaterThan(0);

    const input = screen.getByPlaceholderText('DATASOURCE_URL') as HTMLInputElement;
    for (const ch of 'https://raw.githubusercontent.com/o/r/budgetgate-history/history.json') {
      fireEvent.change(input, { target: { value: input.value + ch } });
    }

    expect(input.value).toBe('https://raw.githubusercontent.com/o/r/budgetgate-history/history.json');
    expect(chartRender).toHaveBeenCalledTimes(rendersBefore);
  });

  it('charts CPU, ledger bytes and footprint entries, and says when entries were not reported', async () => {
    // fn() builds schema 1.0 functions, which have no entry counts.
    fetchHistory.mockResolvedValue({ snapshots: [snapshot('abc1234', [fn('mint', 100)])] });

    render(<App />);

    expect(await screen.findByRole('region', { name: 'CPU instructions' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Ledger bytes' })).toBeInTheDocument();
    const entries = screen.getByRole('region', { name: 'Footprint entries' });
    expect(entries).toHaveTextContent('Not reported in these snapshots.');
    expect(screen.queryByText(/MEMORY_BYTES/)).not.toBeInTheDocument();
  });

  it.each([
    { name: 'flags a CPU increase above 10% between the last two snapshots', cpu: 111, status: 'Regression Detected' },
    { name: 'stays clear for a CPU increase of 10% or less', cpu: 110, status: 'Clear' },
  ])('$name', async ({ cpu, status }) => {
    const history: SnapshotHistory = {
      snapshots: [
        snapshot('aaaaaaa', [fn('mint', 100)]),
        snapshot('bbbbbbb', [fn('mint', cpu)]),
      ],
    };
    fetchHistory.mockResolvedValue(history);

    render(<App />);

    expect(await screen.findByText(status)).toBeInTheDocument();
  });

  describe('refresh and fetch time', () => {
    function applyUrl(url: string) {
      fireEvent.change(screen.getByPlaceholderText('DATASOURCE_URL'), { target: { value: url } });
      fireEvent.click(screen.getByRole('button', { name: 'Refresh Data' }));
    }

    it('reloads when the same URL is applied again', async () => {
      fetchHistory.mockResolvedValue({ snapshots: [snapshot('abc1234', [fn('mint', 100)])] });
      render(<App />);
      await screen.findByText('RESOURCE_TELEMETRY');

      applyUrl('https://example.test/history.json');
      await screen.findByText('RESOURCE_TELEMETRY');
      applyUrl('https://example.test/history.json');
      await screen.findByText('RESOURCE_TELEMETRY');

      expect(fetchHistory.mock.calls.map(c => c[0])).toEqual(['', 'https://example.test/history.json', 'https://example.test/history.json']);
    });

    it('says when a github:// history was fetched and until when it is reused', async () => {
      const fetchedAt = new Date(2026, 9, 29, 12, 0, 0);
      const freshUntil = new Date(2026, 9, 29, 12, 1, 0);
      vi.mocked(api.githubFetchInfo).mockReturnValue({ fetchedAt, freshUntil });
      fetchHistory.mockResolvedValue({ snapshots: [snapshot('abc1234', [fn('mint', 100)])] });
      render(<App />);
      await screen.findByText('RESOURCE_TELEMETRY');
      expect(screen.queryByRole('status', { name: 'Fetch time' })).not.toBeInTheDocument();

      applyUrl('github://o/r/budgetgate-history/history.json');

      const status = await screen.findByRole('status', { name: 'Fetch time' });
      expect(status).toHaveTextContent(`Fetched from GitHub at ${fetchedAt.toLocaleTimeString()}.`);
      expect(status).toHaveTextContent(`Refreshing before ${freshUntil.toLocaleTimeString()} reuses this copy`);
      expect(api.githubFetchInfo).toHaveBeenCalledWith('github://o/r/budgetgate-history/history.json');
    });
  });

  describe('trend alerts', () => {
    it('flags a function whose CPU crept up over three commits and opens its history', async () => {
      fetchHistory.mockResolvedValue({
        snapshots: [
          snapshot('c000001', [fn('mint', 1000), fn('burn', 500)]),
          snapshot('c000002', [fn('mint', 1040), fn('burn', 500)]),
          snapshot('c000003', [fn('mint', 1080), fn('burn', 500)]),
          snapshot('c000004', [fn('mint', 1142), fn('burn', 500)]),
        ],
      });
      render(<App />);

      const alerts = await screen.findByRole('region', { name: 'Trend alerts' });
      expect(alerts).toHaveTextContent('CPU instructions rose in each of the last 3 measurements, +14.2% in total (no single step above 10%)');
      expect(alerts).toHaveTextContent('1,000 (c000001) → 1,040 (c000002) → 1,080 (c000003) → 1,142 (c000004)');
      expect(alerts).not.toHaveTextContent('burn');
      // The single-commit card does not see this: no step is above 10%.
      expect(screen.getByText('Clear')).toBeInTheDocument();

      fireEvent.click(within(alerts).getByRole('button', { name: 'Show history of mint' }));
      expect(screen.getByRole('region', { name: 'History of mint' })).toBeInTheDocument();
    });

    it('flags a share of network cap projected to reach 80%', async () => {
      const capped = (commit: string, pct: number) => snapshot(commit, [{ ...fn('mint', 1000), pct_of_network_cap: pct }]);
      fetchHistory.mockResolvedValue({
        snapshots: [capped('c1', 22), capped('c2', 27), capped('c3', 31), capped('c4', 36), capped('c5', 41)],
      });
      render(<App />);

      const alerts = await screen.findByRole('region', { name: 'Trend alerts' });
      expect(alerts).toHaveTextContent('Share of network cap 41%: projected to reach 80% in about 9 commits (+4.7 points per commit)');
      expect(alerts).toHaveTextContent('Last 5: 22%, 27%, 31%, 36%, 41%');
      expect(alerts).not.toHaveTextContent('The cap rule needs');
    });

    it('says when nothing is trending and when the cap rule has too little data', async () => {
      fetchHistory.mockResolvedValue({
        snapshots: [
          snapshot('aaaaaaa', [fn('mint', 100)]),
          snapshot('bbbbbbb', [fn('mint', 100)]),
        ],
      });
      render(<App />);

      const alerts = await screen.findByRole('region', { name: 'Trend alerts' });
      expect(alerts).toHaveTextContent('No function is trending toward a cap or creeping up.');
      expect(alerts).toHaveTextContent('The cap rule needs 5 measurements with a network-cap figure, which no function has here.');
    });

    it('says a single snapshot is too little to compare', async () => {
      fetchHistory.mockResolvedValue({ snapshots: [snapshot('abc1234', [fn('mint', 100)])] });
      render(<App />);

      const alerts = await screen.findByRole('region', { name: 'Trend alerts' });
      expect(alerts).toHaveTextContent('Trend alerts need at least two snapshots to compare. This data source has one.');
      expect(alerts).not.toHaveTextContent('No function is trending');
      expect(alerts).not.toHaveTextContent('The cap rule needs');
    });
  });

  describe('function picker', () => {
    it('searches, sorts exact names, groups older functions and supports the keyboard', async () => {
      fetchHistory.mockResolvedValue({
        snapshots: [
          snapshot('aaaaaaa1', [fn('oldFn', 70)]),
          snapshot('bbbbbbb2', [fn('Zeta', 100), fn('alpha10', 100), fn('Mint', 100), fn('alpha2', 100), fn('mint', 100)]),
        ],
      });
      render(<App />);

      const picker = await screen.findByRole('combobox', { name: /Function/i });
      fireEvent.focus(picker);

      const listbox = screen.getByRole('listbox', { name: 'Functions' });
      expect(within(listbox).getAllByRole('option').map(option => option.textContent)).toEqual([
        'All functions (aggregate)',
        'alpha2',
        'alpha10',
        'Mint',
        'mint',
        'Zeta',
        'oldFn',
      ]);
      expect(within(listbox).getByRole('group', { name: 'In latest snapshot' })).toBeInTheDocument();
      expect(within(listbox).getByRole('group', { name: 'Not in latest snapshot' })).toBeInTheDocument();

      fireEvent.change(picker, { target: { value: 'ALP' } });
      expect(within(screen.getByRole('listbox', { name: 'Functions' })).getAllByRole('option').map(option => option.textContent)).toEqual([
        'alpha2',
        'alpha10',
      ]);
      fireEvent.keyDown(picker, { key: 'ArrowDown' });
      fireEvent.keyDown(picker, { key: 'Enter' });

      expect(screen.getByRole('region', { name: 'History of alpha10' })).toBeInTheDocument();
      expect(picker).toHaveValue('alpha10');
      expect(screen.queryByRole('listbox', { name: 'Functions' })).not.toBeInTheDocument();

      fireEvent.focus(picker);
      fireEvent.change(picker, { target: { value: 'zzz' } });
      expect(screen.getByRole('option', { name: 'No functions match your search.' })).toBeInTheDocument();
      fireEvent.keyDown(picker, { key: 'Escape' });
      expect(picker).toHaveValue('alpha10');
      expect(screen.queryByRole('listbox', { name: 'Functions' })).not.toBeInTheDocument();
    });
  });

  describe('grouping by contract', () => {
    it('is off by default, groups foldably, and is remembered for the source', async () => {
      fetchHistory.mockResolvedValue({
        snapshots: [
          snapshot('aaaaaaa1', [fn('vault_deposit', 100), fn('vault_withdraw', 100), fn('token_mint', 100), fn('plain', 100)]),
          snapshot('bbbbbbb2', [fn('vault_deposit', 150), fn('vault_withdraw', 80), fn('token_mint', 100), fn('plain', 100)]),
        ],
      });
      const { unmount } = render(<App />);

      const grouping = await screen.findByLabelText(/Group by contract/i);
      expect(grouping).toHaveValue('');
      expect(screen.queryByText(/Largest change:/)).not.toBeInTheDocument();

      fireEvent.change(grouping, { target: { value: '_' } });

      const table = screen.getByRole('region', { name: 'Functions' });
      expect(within(table).getByText('vault')).toBeInTheDocument();
      expect(within(table).getByText(/2 functions · Largest change: vault_deposit CPU instructions \+50%/)).toBeInTheDocument();
      expect(within(table).getByText('token')).toBeInTheDocument();
      expect(within(table).getByText(/1 function · Largest change: token_mint CPU instructions ±0%/)).toBeInTheDocument();
      expect(within(table).getByText('Ungrouped functions')).toBeInTheDocument();
      expect(within(table).getByRole('button', { name: 'Show history of plain' })).toBeInTheDocument();

      const vaultGroup = within(table).getByText('vault').closest('details');
      expect(vaultGroup).toHaveAttribute('open');
      fireEvent.click(within(table).getByText('vault'));
      expect(vaultGroup).not.toHaveAttribute('open');

      unmount();
      render(<App />);
      expect(await screen.findByLabelText(/Group by contract/i)).toHaveValue('_');
      expect(screen.getByText(/Largest change: vault_deposit CPU instructions \+50%/)).toBeInTheDocument();
    });
  });

  describe('comparing functions', () => {
    const names = ['mint', 'burn', 'swap', 'deposit', 'withdraw', 'claim'];
    const history: SnapshotHistory = {
      snapshots: [
        snapshot('aaaaaaa1', names.map((name, i) => fn(name, 100 * (i + 1)))),
        snapshot('bbbbbbb2', names.filter(n => n !== 'swap').map((name, i) => fn(name, 110 * (i + 1)))),
      ],
    };
    const compare = (name: string) => fireEvent.click(screen.getByRole('checkbox', { name }));
    const pick = (name: string) => {
      const picker = screen.getByRole('combobox', { name: /Function/i });
      fireEvent.focus(picker);
      fireEvent.change(picker, { target: { value: name } });
      fireEvent.keyDown(picker, { key: 'Enter' });
    };
    const chartTitles = () => screen.getAllByRole('region').map(r => r.getAttribute('aria-label')).filter(n => !/^(History of|History range|Functions|Function changes|Top movers|Trend alerts)/.test(n ?? ''));

    it('draws one chart per metric with the selected functions, and a history table for each', async () => {
      fetchHistory.mockResolvedValue(history);
      render(<App />);
      await screen.findByText('RESOURCE_TELEMETRY');

      compare('swap');
      compare('deposit');
      compare('mint');

      expect(chartTitles()).toEqual(['CPU instructions', 'Read bytes', 'Write bytes', 'All footprint entries', 'Read-write footprint entries']);
      expect(screen.getByText(/Comparing:/)).toHaveTextContent('swap, deposit, mint');
      expect(screen.getByRole('combobox', { name: /Function/i })).toHaveValue('3 functions compared');
      expect(screen.queryByRole('region', { name: 'Functions' })).not.toBeInTheDocument();
      for (const name of ['swap', 'deposit', 'mint']) {
        expect(screen.getByRole('region', { name: `History of ${name}` })).toBeInTheDocument();
      }
      // swap is missing from the second snapshot: a gap in its table, never a 0.
      const swapRows = within(screen.getByRole('region', { name: 'History of swap' })).getAllByRole('row').slice(1);
      expect(swapRows[0]).toHaveTextContent('Not in this snapshot');
    });

    it('allows at most five functions at once', async () => {
      fetchHistory.mockResolvedValue(history);
      render(<App />);
      await screen.findByText('RESOURCE_TELEMETRY');

      names.slice(0, 5).forEach(compare);

      expect(screen.getByRole('checkbox', { name: 'claim' })).toBeDisabled();
      expect(screen.getByRole('checkbox', { name: 'mint' })).toBeEnabled();
      compare('mint');
      expect(screen.getByRole('checkbox', { name: 'claim' })).toBeEnabled();
    });

    it('goes back to one function or to all as before', async () => {
      fetchHistory.mockResolvedValue(history);
      render(<App />);
      await screen.findByText('RESOURCE_TELEMETRY');

      compare('mint');
      // One ticked function is the same view as picking it in the filter.
      expect(screen.getByRole('combobox', { name: /Function/i })).toHaveValue('mint');
      expect(chartTitles()).toEqual(['CPU instructions', 'Ledger bytes', 'Footprint entries']);
      compare('burn');
      expect(chartTitles()).toHaveLength(5);
      compare('mint');
      expect(screen.getByRole('combobox', { name: /Function/i })).toHaveValue('burn');
      expect(screen.getByRole('region', { name: 'History of burn' })).toBeInTheDocument();

      compare('mint');
      pick('All functions');
      expect(chartTitles()).toEqual(['CPU instructions', 'Ledger bytes', 'Footprint entries']);
      expect(screen.getByRole('region', { name: 'Functions' })).toBeInTheDocument();
      expect(screen.getByRole('checkbox', { name: 'mint' })).not.toBeChecked();
    });

    it('has no compare control for a single function', async () => {
      fetchHistory.mockResolvedValue({ snapshots: [snapshot('abc1234', [fn('mint', 100)])] });
      render(<App />);
      await screen.findByText('RESOURCE_TELEMETRY');
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    });

    it('the picker ticks and unticks the same selection as the compare ticks', async () => {
      fetchHistory.mockResolvedValue(history);
      render(<App />);
      await screen.findByText('RESOURCE_TELEMETRY');

      pick('mint');
      expect(screen.getByRole('checkbox', { name: 'mint' })).toBeChecked();
      expect(screen.getByRole('region', { name: 'History of mint' })).toBeInTheDocument();

      pick('burn');
      expect(screen.getByRole('checkbox', { name: 'burn' })).toBeChecked();
      expect(screen.getByText(/Comparing:/)).toHaveTextContent('mint, burn');
      expect(screen.getByRole('combobox', { name: /Function/i })).toHaveValue('2 functions compared');

      pick('mint');
      expect(screen.getByRole('checkbox', { name: 'mint' })).not.toBeChecked();
      expect(screen.getByRole('combobox', { name: /Function/i })).toHaveValue('burn');

      pick('All functions');
      expect(screen.getByRole('checkbox', { name: 'burn' })).not.toBeChecked();
      expect(screen.getByRole('region', { name: 'Functions' })).toBeInTheDocument();
    });
  });

  describe('stacked by function', () => {
    const names = ['swap', 'deposit', 'withdraw', 'mint', 'burn', 'claim', 'init'];
    const history: SnapshotHistory = {
      snapshots: [snapshot('aaaaaaa1', names.map((name, i) => fn(name, 1000 - 100 * i)))],
    };

    it('shows a stacked chart per metric with all functions, and says what the total is', async () => {
      fetchHistory.mockResolvedValue(history);
      render(<App />);
      await screen.findByText('RESOURCE_TELEMETRY');
      expect(screen.getByRole('button', { name: 'Total' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.queryByRole('note', { name: 'Stacked total' })).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'By function' }));

      expect(screen.getByRole('button', { name: 'By function' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('note', { name: 'Stacked total' })).toHaveTextContent('It is not the cost of one transaction.');
      for (const title of ['CPU instructions', 'Read bytes', 'Write bytes', 'All footprint entries', 'Read-write footprint entries']) {
        expect(screen.getByRole('region', { name: `${title} by function` })).toBeInTheDocument();
      }
      expect(screen.queryByRole('region', { name: 'Ledger bytes' })).not.toBeInTheDocument();
      expect(screen.getByRole('region', { name: 'Functions' })).toBeInTheDocument();
      // fn() builds schema 1.0 functions, which have no entry counts.
      expect(screen.getByRole('region', { name: 'All footprint entries by function' })).toHaveTextContent('Not reported in these snapshots.');
    });

    it('lists the functions grouped as other and opens the group', async () => {
      fetchHistory.mockResolvedValue(history);
      render(<App />);
      await screen.findByText('RESOURCE_TELEMETRY');
      fireEvent.click(screen.getByRole('button', { name: 'By function' }));

      const cpu = screen.getByRole('region', { name: 'CPU instructions by function' });
      expect(cpu).toHaveTextContent('Other: claim, init.');
      const toggle = within(cpu).getByRole('button', { name: 'Show each one' });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');

      fireEvent.click(toggle);
      expect(cpu).toHaveTextContent('Shown one by one: claim, init.');
      expect(within(cpu).getByRole('button', { name: 'Group as other' })).toHaveAttribute('aria-expanded', 'true');
    });

    it('is only offered with all functions selected, and Total goes back to the sum', async () => {
      fetchHistory.mockResolvedValue(history);
      render(<App />);
      await screen.findByText('RESOURCE_TELEMETRY');
      fireEvent.click(screen.getByRole('button', { name: 'By function' }));

      const picker = screen.getByRole('combobox', { name: /Function/i });
      fireEvent.focus(picker);
      fireEvent.change(picker, { target: { value: 'mint' } });
      fireEvent.keyDown(picker, { key: 'Enter' });
      expect(screen.queryByRole('button', { name: 'By function' })).not.toBeInTheDocument();
      expect(screen.getByRole('region', { name: 'Ledger bytes' })).toBeInTheDocument();

      fireEvent.focus(picker);
      fireEvent.change(picker, { target: { value: 'All functions' } });
      fireEvent.keyDown(picker, { key: 'Enter' });
      fireEvent.click(screen.getByRole('button', { name: 'Total' }));
      expect(screen.getByRole('region', { name: 'Ledger bytes' })).toBeInTheDocument();
      expect(screen.queryByRole('region', { name: 'CPU instructions by function' })).not.toBeInTheDocument();
    });
  });

  describe('per-function drill-down', () => {
    const history: SnapshotHistory = {
      snapshots: [
        snapshot('aaaaaaa1', [fn('mint', 100), fn('old', 70)]),
        snapshot('bbbbbbb2', [fn('mint', 150), fn('burn', 200)]),
      ],
    };

    it('lists every function with its latest measurement and change', async () => {
      fetchHistory.mockResolvedValue(history);
      render(<App />);

      const table = await screen.findByRole('region', { name: 'Functions' });
      const rows = within(table).getAllByRole('row').slice(1);
      expect(rows.map(r => within(r).getByRole('rowheader').textContent)).toEqual(['mint', 'burn', 'old']);
      expect(rows[0]).toHaveTextContent('150+50%');
      expect(rows[1]).toHaveTextContent('200');
      expect(rows[2]).toHaveTextContent('aaaaaaanot in latest snapshot');
      // Schema 1.0 snapshots have no entry counts and no network-cap figure.
      expect(rows[0]).toHaveTextContent('not reported');
      expect(rows[0]).toHaveTextContent('not recorded');
    });

    it('opens a function history from the table and returns to all functions', async () => {
      fetchHistory.mockResolvedValue(history);
      render(<App />);

      const table = await screen.findByRole('region', { name: 'Functions' });
      fireEvent.click(within(table).getByRole('button', { name: 'Show history of old' }));

      const detail = screen.getByRole('region', { name: 'History of old' });
      const rows = within(detail).getAllByRole('row').slice(1);
      expect(rows.map(r => within(r).getByRole('rowheader').textContent)).toEqual(['bbbbbbb', 'aaaaaaa']);
      expect(rows[0]).toHaveTextContent('Not in this snapshot');
      expect(rows[1]).toHaveTextContent('70');
      expect(screen.getByRole('combobox', { name: /Function/i })).toHaveValue('old');
      expect(screen.queryByRole('region', { name: 'Functions' })).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'All functions' }));
      expect(screen.getByRole('region', { name: 'Functions' })).toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: /Function/i })).toHaveValue('All functions (aggregate)');
    });

    it('shows the history when a function is picked in the filter', async () => {
      fetchHistory.mockResolvedValue(history);
      render(<App />);

      const picker = await screen.findByRole('combobox', { name: /Function/i });
      fireEvent.focus(picker);
      fireEvent.change(picker, { target: { value: 'min' } });
      fireEvent.keyDown(picker, { key: 'Enter' });

      const rows = within(screen.getByRole('region', { name: 'History of mint' })).getAllByRole('row').slice(1);
      expect(rows[0]).toHaveTextContent('150+50%');
      expect(rows[1]).toHaveTextContent('100');
      expect(rows[1]).not.toHaveTextContent('%');
    });

    it('says when a snapshot has no commit SHA', async () => {
      fetchHistory.mockResolvedValue({ snapshots: [snapshot('', [fn('mint', 100)])] });
      render(<App />);

      const row = within(await screen.findByRole('region', { name: 'Functions' })).getAllByRole('row')[1];
      expect(row).toHaveTextContent('mintnot recorded');
      expect(screen.getByText('SYS.LATEST_COMMIT').parentElement?.parentElement).toHaveTextContent('not recorded');
    });
  });

  describe('recent data sources', () => {
    function applyUrl(url: string) {
      fireEvent.change(screen.getByPlaceholderText('DATASOURCE_URL'), { target: { value: url } });
      fireEvent.click(screen.getByRole('button', { name: 'Refresh Data' }));
    }

    it('remembers a source that loaded and offers it when the field has focus', async () => {
      const url = 'https://example.test/history.json';
      fetchHistory.mockResolvedValue({ snapshots: [snapshot('abc1234', [fn('mint', 100)])] });
      render(<App />);
      await screen.findByText('RESOURCE_TELEMETRY');

      const input = screen.getByPlaceholderText('DATASOURCE_URL');
      fireEvent.focus(input);
      expect(screen.queryByRole('listbox', { name: 'Recent data sources' })).not.toBeInTheDocument();

      applyUrl(url);
      await waitFor(() => expect(window.localStorage.getItem(RECENT_SOURCES_KEY)).toContain(url));

      fireEvent.focus(input);
      const listbox = screen.getByRole('listbox', { name: 'Recent data sources' });
      expect(within(listbox).getByRole('option', { name: url })).toBeInTheDocument();
      expect(input).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByText(/Stored only in this browser/)).toBeInTheDocument();

      fireEvent.click(within(listbox).getByRole('option', { name: url }));
      expect(input).toHaveValue(url);
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });

    it('does not remember a source that failed to load', async () => {
      fetchHistory.mockResolvedValueOnce({ snapshots: [snapshot('abc1234', [fn('mint', 100)])] });
      render(<App />);
      await screen.findByText('RESOURCE_TELEMETRY');

      fetchHistory.mockRejectedValueOnce(new Error('Failed to fetch history: HTTP 404'));
      applyUrl('https://example.test/missing.json');
      await screen.findByText('CRITICAL SYSTEM ERROR');

      fireEvent.focus(screen.getByPlaceholderText('DATASOURCE_URL'));
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      expect(window.localStorage.getItem(RECENT_SOURCES_KEY)).toBeNull();
    });

    it('navigates the list with the keyboard and closes it with Escape', async () => {
      const first = 'https://example.test/a.json';
      const second = 'https://example.test/b.json';
      window.localStorage.setItem(RECENT_SOURCES_KEY, JSON.stringify([first, second]));
      fetchHistory.mockResolvedValue({ snapshots: [snapshot('abc1234', [fn('mint', 100)])] });
      render(<App />);
      await screen.findByText('RESOURCE_TELEMETRY');

      const input = screen.getByPlaceholderText('DATASOURCE_URL');
      fireEvent.focus(input);
      expect(input).toHaveAttribute('aria-expanded', 'true');
      expect(input).toHaveAttribute('aria-autocomplete', 'list');

      fireEvent.keyDown(input, { key: 'ArrowDown' });
      expect(input).toHaveAttribute('aria-activedescendant', 'recent-source-0');
      expect(screen.getByRole('option', { name: first })).toHaveAttribute('aria-selected', 'true');

      fireEvent.keyDown(input, { key: 'ArrowDown' });
      expect(input).toHaveAttribute('aria-activedescendant', 'recent-source-1');
      expect(screen.getByRole('option', { name: second })).toHaveAttribute('aria-selected', 'true');

      fireEvent.keyDown(input, { key: 'ArrowUp' });
      expect(input).toHaveAttribute('aria-activedescendant', 'recent-source-0');

      fireEvent.keyDown(input, { key: 'Enter' });
      expect(input).toHaveValue(first);
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      expect(input).toHaveAttribute('aria-expanded', 'false');

      fireEvent.focus(input);
      fireEvent.keyDown(input, { key: 'ArrowDown' });
      expect(screen.getByRole('listbox')).toBeInTheDocument();
      fireEvent.keyDown(input, { key: 'Escape' });
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });

    it('removes one source and clears all', async () => {
      const first = 'https://example.test/a.json';
      const second = 'https://example.test/b.json';
      window.localStorage.setItem(RECENT_SOURCES_KEY, JSON.stringify([first, second]));
      fetchHistory.mockResolvedValue({ snapshots: [snapshot('abc1234', [fn('mint', 100)])] });
      render(<App />);
      await screen.findByText('RESOURCE_TELEMETRY');

      fireEvent.focus(screen.getByPlaceholderText('DATASOURCE_URL'));
      fireEvent.click(screen.getByRole('button', { name: `Remove ${first}` }));

      expect(screen.queryByRole('option', { name: first })).not.toBeInTheDocument();
      expect(screen.getByRole('option', { name: second })).toBeInTheDocument();
      expect(JSON.parse(window.localStorage.getItem(RECENT_SOURCES_KEY) ?? '[]')).toEqual([second]);

      fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      expect(window.localStorage.getItem(RECENT_SOURCES_KEY)).toBeNull();
    });

    it.each([
      { name: 'a user name and password', url: 'https://user:pass@example.test/history.json' },
      { name: 'a token-like query', url: 'https://example.test/history.json?token=secret' },
    ])('loads but does not store $name', async ({ url }) => {
      fetchHistory.mockResolvedValue({ snapshots: [snapshot('abc1234', [fn('mint', 100)])] });
      render(<App />);
      await screen.findByText('RESOURCE_TELEMETRY');

      applyUrl(url);
      await waitFor(() => expect(fetchHistory).toHaveBeenLastCalledWith(url));
      await waitFor(() => expect(screen.queryByText(/Establishing connection/)).not.toBeInTheDocument());

      fireEvent.focus(screen.getByPlaceholderText('DATASOURCE_URL'));
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      expect(window.localStorage.getItem(RECENT_SOURCES_KEY)).toBeNull();
    });

    it('still works when browser storage is blocked', async () => {
      const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new DOMException('blocked', 'SecurityError'); });
      const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('blocked', 'SecurityError'); });
      const removeItem = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new DOMException('blocked', 'SecurityError'); });
      try {
        const url = 'https://example.test/history.json';
        fetchHistory.mockResolvedValue({ snapshots: [snapshot('abc1234', [fn('mint', 100)])] });
        render(<App />);
        await screen.findByText('RESOURCE_TELEMETRY');

        applyUrl(url);
        await waitFor(() => expect(fetchHistory).toHaveBeenLastCalledWith(url));
        expect(screen.getByText('RESOURCE_TELEMETRY')).toBeInTheDocument();

        const input = screen.getByPlaceholderText('DATASOURCE_URL');
        await waitFor(() => {
          fireEvent.focus(input);
          expect(screen.getByRole('option', { name: url })).toBeInTheDocument();
        });
        fireEvent.click(screen.getByRole('button', { name: `Remove ${url}` }));
        expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
        expect(screen.getByText('RESOURCE_TELEMETRY')).toBeInTheDocument();
      } finally {
        getItem.mockRestore();
        setItem.mockRestore();
        removeItem.mockRestore();
      }
    });
  });

  describe('history range and relative view', () => {
    beforeEach(() => { drawCharts.drawn = true; });
    afterEach(() => { drawCharts.drawn = false; });

    const history: SnapshotHistory = {
      snapshots: [
        snapshot('aaaaaaa', [fn('mint', 0)]),
        snapshot('bbbbbbb', [fn('mint', 200)]),
        snapshot('ccccccc', [fn('mint', 250)]),
        snapshot('ddddddd', [fn('mint', 100)]),
      ],
    };

    function cpuSummary() {
      return within(screen.getByRole('list', { name: 'CPU instructions summary' })).getByRole('listitem');
    }

    it('shows the whole history until a section is chosen, and says alerts use the whole history', async () => {
      fetchHistory.mockResolvedValue(history);
      render(<App />);

      expect(await screen.findByRole('status', { name: 'Visible range' })).toHaveTextContent('Showing all 4 snapshots.');
      expect(screen.getByRole('button', { name: 'Show whole history' })).toBeDisabled();
      expect(screen.getByRole('region', { name: 'History range' })).toHaveTextContent('Trend alerts, status cards and tables always use the whole history.');
      expect(cpuSummary()).toHaveTextContent('CPU_INSTRUCTIONS: 0 instructions at aaaaaaa, 100 instructions at ddddddd.');
    });

    it('zooms every chart into the chosen section and resets it', async () => {
      fetchHistory.mockResolvedValue(history);
      render(<App />);
      await screen.findByText('RESOURCE_TELEMETRY');

      fireEvent.click(screen.getByRole('button', { name: 'Select snapshots 2 to 3' }));

      expect(screen.getByRole('status', { name: 'Visible range' })).toHaveTextContent('Showing 2 of 4 snapshots, bbbbbbb to ccccccc.');
      expect(cpuSummary()).toHaveTextContent('CPU_INSTRUCTIONS: 200 instructions at bbbbbbb, 250 instructions at ccccccc.');
      expect(within(screen.getByRole('list', { name: 'Ledger bytes summary' })).getAllByRole('listitem')[0]).toHaveTextContent('at bbbbbbb');
      // The status card still reads the whole history.
      expect(screen.getByText('SYS.LATEST_COMMIT').closest('.glass-panel')).toHaveTextContent('ddddddd');

      fireEvent.click(screen.getByRole('button', { name: 'Show whole history' }));
      expect(screen.getByRole('status', { name: 'Visible range' })).toHaveTextContent('Showing all 4 snapshots.');
    });

    it('resets the section when another source is loaded', async () => {
      fetchHistory.mockResolvedValue(history);
      render(<App />);
      await screen.findByText('RESOURCE_TELEMETRY');
      fireEvent.click(screen.getByRole('button', { name: 'Select snapshots 2 to 3' }));

      fireEvent.change(screen.getByPlaceholderText('DATASOURCE_URL'), { target: { value: 'https://example.test/history.json' } });
      fireEvent.click(screen.getByRole('button', { name: 'Refresh Data' }));

      expect(await screen.findByRole('status', { name: 'Visible range' })).toHaveTextContent('Showing all 4 snapshots.');
    });

    it('shows percent change from the first usable value, says so, and keeps the choice across functions', async () => {
      fetchHistory.mockResolvedValue({
        snapshots: [
          snapshot('aaaaaaa', [fn('mint', 0), fn('burn', 400)]),
          snapshot('bbbbbbb', [fn('mint', 200), fn('burn', 400)]),
          snapshot('ccccccc', [fn('mint', 250), fn('burn', 500)]),
        ],
      });
      render(<App />);
      await screen.findByText('RESOURCE_TELEMETRY');

      fireEvent.click(screen.getByRole('button', { name: '% change' }));
      expect(screen.getByRole('button', { name: '% change' })).toHaveAttribute('aria-pressed', 'true');
      // All functions: 400, 600, 750.
      expect(cpuSummary()).toHaveTextContent('CPU_INSTRUCTIONS: +87.5% at ccccccc since aaaaaaa.');

      const picker = screen.getByRole('combobox', { name: /Function/i });
      fireEvent.focus(picker);
      fireEvent.change(picker, { target: { value: 'mint' } });
      fireEvent.keyDown(picker, { key: 'Enter' });
      expect(screen.getByRole('button', { name: '% change' })).toHaveAttribute('aria-pressed', 'true');
      expect(cpuSummary()).toHaveTextContent('CPU_INSTRUCTIONS: +25% at ccccccc since bbbbbbb.');
      expect(screen.getByRole('region', { name: 'CPU instructions' })).toHaveTextContent('CPU_INSTRUCTIONS is measured from bbbbbbb, its first known non-zero value in this range.');
      // Read and write bytes are 0 throughout in these snapshots.
      expect(screen.getByRole('region', { name: 'Ledger bytes' })).toHaveTextContent('READ_BYTES is 0 at every known point, so it has no percent change.');

      fireEvent.click(screen.getByRole('button', { name: 'Absolute' }));
      expect(cpuSummary()).toHaveTextContent('CPU_INSTRUCTIONS: 0 instructions at aaaaaaa, 250 instructions at ccccccc.');
    });

    it('measures percent change from the first snapshot of the chosen section', async () => {
      fetchHistory.mockResolvedValue(history);
      render(<App />);
      await screen.findByText('RESOURCE_TELEMETRY');

      fireEvent.click(screen.getByRole('button', { name: '% change' }));
      fireEvent.click(screen.getByRole('button', { name: 'Select snapshots 2 to 3' }));

      expect(cpuSummary()).toHaveTextContent('CPU_INSTRUCTIONS: +25% at ccccccc since bbbbbbb.');
      expect(screen.getByRole('region', { name: 'CPU instructions' })).not.toHaveTextContent('is measured from');
    });

    it('zooms compared functions and measures each from its own first value; by function stays absolute', async () => {
      fetchHistory.mockResolvedValue({
        snapshots: [
          snapshot('aaaaaaa', [fn('mint', 0), fn('burn', 400)]),
          snapshot('bbbbbbb', [fn('mint', 200), fn('burn', 400)]),
          snapshot('ccccccc', [fn('mint', 250), fn('burn', 500)]),
          snapshot('ddddddd', [fn('mint', 300), fn('burn', 800)]),
        ],
      });
      render(<App />);
      await screen.findByText('RESOURCE_TELEMETRY');

      fireEvent.click(screen.getByRole('checkbox', { name: 'mint' }));
      fireEvent.click(screen.getByRole('checkbox', { name: 'burn' }));
      fireEvent.click(screen.getByRole('button', { name: '% change' }));
      fireEvent.click(screen.getByRole('button', { name: 'Select snapshots 2 to 3' }));

      const items = within(screen.getByRole('list', { name: 'CPU instructions summary' })).getAllByRole('listitem');
      expect(items[0]).toHaveTextContent('mint: +25% at ccccccc since bbbbbbb.');
      expect(items[1]).toHaveTextContent('burn: +25% at ccccccc since bbbbbbb.');

      fireEvent.click(screen.getByRole('checkbox', { name: 'mint' }));
      fireEvent.click(screen.getByRole('checkbox', { name: 'burn' }));
      fireEvent.click(screen.getByRole('button', { name: 'By function' }));
      expect(screen.queryByRole('group', { name: 'Chart values' })).not.toBeInTheDocument();
      expect(screen.getByText('The by-function view shows absolute values only.')).toBeInTheDocument();
      // The range still applies to the stacked charts.
      expect(screen.getByRole('status', { name: 'Visible range' })).toHaveTextContent('Showing 2 of 4 snapshots, bbbbbbb to ccccccc.');
    });

    it('shows top movers with absolute and relative change and opens history on click', async () => {
      fetchHistory.mockResolvedValue({
        snapshots: [
          snapshot('aaaaaaa', [fn('mint', 100), fn('burn', 200)]),
          snapshot('bbbbbbb', [fn('mint', 150), fn('burn', 150), fn('new_fn', 300)]),
        ],
      });
      render(<App />);

      const movers = await screen.findByRole('region', { name: 'Top movers' });
      expect(within(movers).getByText('+50')).toBeInTheDocument();
      expect(within(movers).getByText('(+50%)')).toBeInTheDocument();
      expect(within(movers).getByText('-50')).toBeInTheDocument();
      expect(within(movers).getByText('(-25%)')).toBeInTheDocument();
      expect(within(movers).getByText(/1 function without a comparable earlier value excluded/i)).toBeInTheDocument();

      fireEvent.click(within(movers).getByRole('button', { name: 'Show history of mint' }));
      expect(screen.getByRole('region', { name: 'History of mint' })).toBeInTheDocument();
    });

    it('shows added/removed functions, possible renames, and explains an empty list', async () => {
      fetchHistory.mockResolvedValue({
        snapshots: [
          snapshot('aaaaaaa', [{ ...fn('old_fn', 100), fixture_id: 'shared_fix' }]),
          snapshot('bbbbbbb', [{ ...fn('new_fn', 100), fixture_id: 'shared_fix' }]),
        ],
      });
      render(<App />);

      const changes = await screen.findByRole('region', { name: 'Function changes' });
      expect(within(changes).getByText('Commit bbbbbbb')).toBeInTheDocument();
      expect(within(changes).getByText('new_fn')).toBeInTheDocument();
      expect(within(changes).getByText('old_fn')).toBeInTheDocument();
      expect(within(changes).getByText(/Possible rename: old_fn → new_fn \(fixture shared_fix\)/)).toBeInTheDocument();
    });

    it('explains when no functions were added or removed', async () => {
      fetchHistory.mockResolvedValue(history);
      render(<App />);

      const changes = await screen.findByRole('region', { name: 'Function changes' });
      expect(within(changes).getByText('No functions were added or removed across the recorded commits.')).toBeInTheDocument();
    });
  });
});

describe('charts on the full screen', () => {
  const proto = HTMLDialogElement.prototype as unknown as Record<string, unknown>;
  const elementProto = Element.prototype as unknown as Record<string, unknown>;
  let fullscreenElement: Element | null = null;

  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    fullscreenElement = null;
  });
  afterEach(() => {
    delete proto.showModal;
    delete proto.close;
    delete elementProto.requestFullscreen;
    Reflect.deleteProperty(document, 'fullscreenEnabled');
    Reflect.deleteProperty(document, 'fullscreenElement');
    Reflect.deleteProperty(document, 'exitFullscreen');
    document.body.style.overflow = '';
  });

  const twoCommits = () => ({
    snapshots: [snapshot('c000001', [fn('mint', 1000)]), snapshot('c000002', [fn('mint', 1100)])],
  });

  // Gives the dialog a browser's showModal and close, which jsdom lacks.
  function withModalDialogs() {
    proto.showModal = vi.fn(function (this: HTMLDialogElement) { this.setAttribute('open', ''); });
    proto.close = vi.fn(function (this: HTMLDialogElement) { this.removeAttribute('open'); });
  }

  // Gives the page a Fullscreen API; request succeeds unless told to refuse.
  function withFullscreen(refuse = false) {
    Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, value: true });
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => fullscreenElement });
    Object.defineProperty(document, 'exitFullscreen', {
      configurable: true,
      value: vi.fn(async () => {
        fullscreenElement = null;
      }),
    });
    // The component only asks for full screen on its dialog.
    elementProto.requestFullscreen = vi.fn(() => {
      if (refuse) return Promise.reject(new TypeError('not allowed'));
      fullscreenElement = document.querySelector('dialog');
      document.dispatchEvent(new Event('fullscreenchange'));
      return Promise.resolve();
    });
  }

  it('gives every drawn chart a full-screen button, and none to a chart with nothing to draw', async () => {
    fetchHistory.mockResolvedValue(twoCommits());
    render(<App />);

    await screen.findByRole('region', { name: 'CPU instructions' });
    expect(screen.getByRole('button', { name: 'Show the CPU instructions chart on the full screen' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show the Ledger bytes chart on the full screen' })).toBeInTheDocument();
    // Schema 1.0 snapshots have no entry counts: the chart says "Not reported" and has no button.
    expect(within(screen.getByRole('region', { name: 'Footprint entries' })).getByText('Not reported in these snapshots.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show the Footprint entries chart on the full screen' })).not.toBeInTheDocument();
  });

  it('opens the chart in a modal dialog, and Escape closes it and returns focus', async () => {
    withModalDialogs();
    fetchHistory.mockResolvedValue(twoCommits());
    render(<App />);

    const open = await screen.findByRole('button', { name: 'Show the CPU instructions chart on the full screen' });
    open.focus();
    fireEvent.click(open);

    const dialog = screen.getByRole('dialog', { name: 'CPU instructions, full screen' });
    expect(proto.showModal).toHaveBeenCalledTimes(1);
    expect(dialog).toHaveAttribute('open');
    expect(within(dialog).getByRole('heading', { level: 2 })).toHaveTextContent(/^CPU instructions/);
    expect(within(dialog).getByRole('button', { name: 'Close (Esc)' })).toHaveFocus();
    // The page behind cannot scroll.
    expect(document.body.style.overflow).toBe('hidden');

    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(proto.close).toHaveBeenCalledTimes(1);
    expect(open).toHaveFocus();
    expect(document.body.style.overflow).toBe('');
  });

  it('closes on the cancel event a browser sends for Escape', async () => {
    withModalDialogs();
    fetchHistory.mockResolvedValue(twoCommits());
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: 'Show the Ledger bytes chart on the full screen' }));
    const cancel = new Event('cancel', { cancelable: true });
    screen.getByRole('dialog', { name: 'Ledger bytes, full screen' }).dispatchEvent(cancel);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(cancel.defaultPrevented).toBe(true);
  });

  it('closes with the visible button', async () => {
    fetchHistory.mockResolvedValue(twoCommits());
    render(<App />);

    const open = await screen.findByRole('button', { name: 'Show the CPU instructions chart on the full screen' });
    open.focus();
    fireEvent.click(open);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close (Esc)' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(open).toHaveFocus();
  });

  it('fills the window without showModal or the Fullscreen API', async () => {
    fetchHistory.mockResolvedValue(twoCommits());
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: 'Show the CPU instructions chart on the full screen' }));
    const dialog = screen.getByRole('dialog', { name: 'CPU instructions, full screen' });
    expect(dialog).toHaveAttribute('open');
    expect(dialog).toHaveClass('fixed', 'inset-0', 'w-screen', 'h-screen');
  });

  it('asks for full screen where it exists, and leaving full screen closes the chart', async () => {
    withModalDialogs();
    withFullscreen();
    fetchHistory.mockResolvedValue(twoCommits());
    render(<App />);

    const open = await screen.findByRole('button', { name: 'Show the CPU instructions chart on the full screen' });
    open.focus();
    fireEvent.click(open);
    const dialog = screen.getByRole('dialog', { name: 'CPU instructions, full screen' });
    expect(elementProto.requestFullscreen).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(fullscreenElement).toBe(dialog));

    // The browser handles Escape in full screen by leaving it.
    fullscreenElement = null;
    fireEvent(document, new Event('fullscreenchange'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(open).toHaveFocus();
  });

  it('leaves full screen when closed with the button', async () => {
    withModalDialogs();
    withFullscreen();
    fetchHistory.mockResolvedValue(twoCommits());
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: 'Show the CPU instructions chart on the full screen' }));
    await waitFor(() => expect(fullscreenElement).not.toBeNull());
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close (Esc)' }));
    expect(document.exitFullscreen).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('stays open, filling the window, when full screen is refused', async () => {
    withModalDialogs();
    withFullscreen(true);
    fetchHistory.mockResolvedValue(twoCommits());
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: 'Show the CPU instructions chart on the full screen' }));
    await waitFor(() => expect(elementProto.requestFullscreen).toHaveBeenCalled());
    fireEvent(document, new Event('fullscreenchange'));
    expect(screen.getByRole('dialog', { name: 'CPU instructions, full screen' })).toHaveAttribute('open');
  });

  it('has a button on each chart of the By function view', async () => {
    fetchHistory.mockResolvedValue(twoCommits());
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: 'By function' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Show the CPU instructions by function chart on the full screen' }));
    expect(screen.getByRole('dialog', { name: 'CPU instructions by function, full screen' })).toBeInTheDocument();
  });
});
