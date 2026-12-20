import { cloneElement, isValidElement } from 'react';
import type { ComponentProps } from 'react';
import { act, createEvent, render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import App from './App';
import * as api from './api';
import type { Snapshot, SnapshotFunction, SnapshotHistory } from './api';
import { RECENT_SOURCES_KEY } from './recentSources';
import { NUMBER_SETTINGS_KEY } from './numbers';
import { TIME_SETTINGS_KEY } from './time';
import { MUTED_ALERTS_KEY } from './mutedAlerts';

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
    // UTC in the sortable form, so the test does not depend on this computer's zone or language.
    window.localStorage.setItem(TIME_SETTINGS_KEY, JSON.stringify({ zone: 'utc', style: 'sortable' }));
    fetchHistory.mockRejectedValue(new api.RateLimitError('The data source is rate-limiting requests (HTTP 403).', retryAt));

    render(<App />);

    expect(await screen.findByText('RATE_LIMITED')).toBeInTheDocument();
    expect(screen.getByText('The data source is rate-limiting requests (HTTP 403).')).toBeInTheDocument();
    expect(screen.getByText('RATE_LIMITED').parentElement).toHaveTextContent('Try again after 2026-10-27 13:00:00 UTC');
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

  describe('vertical axis switch', () => {
    beforeEach(() => {
      localStorage.clear();
      fetchHistory.mockResolvedValue({
        snapshots: [snapshot('aaaaaaa', [fn('mint', 100)]), snapshot('bbbbbbb', [fn('mint', 40_000_000)])],
      });
    });

    const axisGroup = (chart: string) => screen.getByRole('group', { name: `${chart} axis` });

    it('starts at zero on every chart and changes one chart at a time', async () => {
      // A 1% change, far from zero.
      fetchHistory.mockResolvedValue({
        snapshots: [snapshot('aaaaaaa', [fn('mint', 1_000_000)]), snapshot('bbbbbbb', [fn('mint', 1_010_000)])],
      });
      render(<App />);
      await screen.findByRole('region', { name: 'CPU instructions' });

      expect(within(axisGroup('CPU instructions')).getByLabelText('From zero')).toBeChecked();
      expect(within(axisGroup('Ledger bytes')).getByLabelText('From zero')).toBeChecked();

      fireEvent.click(within(axisGroup('CPU instructions')).getByLabelText('Fit data'));

      expect(within(axisGroup('CPU instructions')).getByLabelText('Fit data')).toBeChecked();
      expect(within(axisGroup('Ledger bytes')).getByLabelText('From zero')).toBeChecked();
      expect(screen.getByRole('region', { name: 'CPU instructions' })).toHaveTextContent(/Axis starts at .*not at zero/);
      // The all-charts switch shows no choice while the charts differ.
      const all = screen.getByRole('group', { name: 'Vertical axis for all charts' });
      expect(within(all).queryByRole('radio', { checked: true })).not.toBeInTheDocument();
    });

    it('sets all charts at once and remembers the choice in this browser', async () => {
      const { unmount } = render(<App />);
      await screen.findByRole('region', { name: 'CPU instructions' });

      fireEvent.click(within(screen.getByRole('group', { name: 'Vertical axis for all charts' })).getByLabelText('Log'));

      expect(within(axisGroup('CPU instructions')).getByLabelText('Log')).toBeChecked();
      expect(screen.getByRole('region', { name: 'CPU instructions' })).toHaveTextContent(/Log scale: each gridline is ten times/);

      unmount();
      render(<App />);
      await screen.findByRole('region', { name: 'CPU instructions' });
      expect(within(axisGroup('CPU instructions')).getByLabelText('Log')).toBeChecked();
    });

    it('disables Log where the values span less than a factor of ten', async () => {
      localStorage.setItem('budgetgate.axisModes', JSON.stringify({ bytes: 'log' }));
      render(<App />);
      await screen.findByRole('region', { name: 'Ledger bytes' });

      // Every byte count is 0, so a saved Log choice shows the default instead.
      expect(within(axisGroup('Ledger bytes')).getByLabelText('Log')).toBeDisabled();
      expect(within(axisGroup('Ledger bytes')).getByLabelText('From zero')).toBeChecked();
      expect(within(axisGroup('CPU instructions')).getByLabelText('Log')).toBeEnabled();
    });

    it('fits a selected range by default, and keeps an explicit choice over that', async () => {
      fetchHistory.mockResolvedValue({
        snapshots: [100, 200, 250, 100].map((cpu, i) => snapshot('abcd'[i].repeat(7), [fn('mint', cpu)])),
      });
      drawCharts.drawn = true;
      try {
        render(<App />);
        await screen.findByRole('region', { name: 'CPU instructions' });
        const checked = () => within(axisGroup('CPU instructions')).getByRole('radio', { checked: true });
        expect(checked()).toHaveAccessibleName('From zero');

        fireEvent.click(screen.getByRole('button', { name: 'Select snapshots 2 to 3' }));
        expect(checked()).toHaveAccessibleName('Fit data');

        fireEvent.click(within(axisGroup('CPU instructions')).getByLabelText('From zero'));
        expect(checked()).toHaveAccessibleName('From zero');
      } finally {
        drawCharts.drawn = false;
      }
    });

    it('offers no axis choice in the percent change view', async () => {
      render(<App />);
      await screen.findByRole('region', { name: 'CPU instructions' });

      fireEvent.click(screen.getByRole('button', { name: '% change' }));

      expect(screen.queryByRole('group', { name: /axis/i })).not.toBeInTheDocument();
    });

    it('gives each compared metric its own switch, and the all-charts switch reaches them', async () => {
      fetchHistory.mockResolvedValue({
        snapshots: [snapshot('aaaaaaa', [fn('mint', 100), fn('burn', 5)]), snapshot('bbbbbbb', [fn('mint', 4000), fn('burn', 7)])],
      });
      render(<App />);
      await screen.findByRole('region', { name: 'CPU instructions' });
      fireEvent.click(screen.getByRole('checkbox', { name: 'mint' }));
      fireEvent.click(screen.getByRole('checkbox', { name: 'burn' }));

      fireEvent.click(within(screen.getByRole('group', { name: 'Vertical axis for all charts' })).getByLabelText('Fit data'));

      expect(within(axisGroup('CPU instructions')).getByLabelText('Fit data')).toBeChecked();
      expect(within(axisGroup('Read bytes')).getByLabelText('Fit data')).toBeChecked();
    });

    it('points to Log when one value flattens the others', async () => {
      fetchHistory.mockResolvedValue({
        snapshots: ['a', 'b', 'c', 'd'].map((c, i) => snapshot(c.repeat(7), [fn('mint', i === 3 ? 40_000_000 : 100 + i)])),
      });
      render(<App />);

      expect(await screen.findByRole('region', { name: 'CPU instructions' })).toHaveTextContent(/Choose Log to read the rest/);
    });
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

  it('flags non-CPU regressions such as write_bytes tripling and lists affected functions and metrics', async () => {
    const history: SnapshotHistory = {
      snapshots: [
        snapshot('aaaaaaa', [{ ...fn('mint', 100), write_bytes: 100 }]),
        snapshot('bbbbbbb', [{ ...fn('mint', 100), write_bytes: 300 }]),
      ],
    };
    fetchHistory.mockResolvedValue(history);

    render(<App />);

    expect(await screen.findByText('Regression Detected')).toBeInTheDocument();
    expect(screen.getByText('1 function: Write bytes')).toBeInTheDocument();
  });

  it('flags a rise from zero on any metric', async () => {
    const history: SnapshotHistory = {
      snapshots: [
        snapshot('aaaaaaa', [{ ...fn('mint', 100), write_bytes: 0 }]),
        snapshot('bbbbbbb', [{ ...fn('mint', 100), write_bytes: 50 }]),
      ],
    };
    fetchHistory.mockResolvedValue(history);

    render(<App />);

    expect(await screen.findByText('Regression Detected')).toBeInTheDocument();
    expect(screen.getByText('1 function: Write bytes')).toBeInTheDocument();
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
      const fetchedAt = new Date(Date.UTC(2026, 9, 29, 12, 0, 0));
      const freshUntil = new Date(Date.UTC(2026, 9, 29, 12, 1, 0));
      window.localStorage.setItem(TIME_SETTINGS_KEY, JSON.stringify({ zone: 'utc', style: 'sortable' }));
      vi.mocked(api.githubFetchInfo).mockReturnValue({ fetchedAt, freshUntil });
      fetchHistory.mockResolvedValue({ snapshots: [snapshot('abc1234', [fn('mint', 100)])] });
      render(<App />);
      await screen.findByText('RESOURCE_TELEMETRY');
      expect(screen.queryByRole('status', { name: 'Fetch time' })).not.toBeInTheDocument();

      applyUrl('github://o/r/budgetgate-history/history.json');

      const status = await screen.findByRole('status', { name: 'Fetch time' });
      expect(status).toHaveTextContent('Fetched from GitHub at 2026-10-29 12:00:00 UTC');
      expect(status).toHaveTextContent('Refreshing before 2026-10-29 12:01:00 UTC');
      expect(status).toHaveTextContent('reuses this copy');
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
      // Compact by default, with enough digits to tell the values apart; screen readers get the whole value.
      const shown = (el: HTMLElement) => [...el.querySelectorAll('[data-copy] [aria-hidden="true"]')].map(n => n.textContent);
      expect(shown(alerts)).toEqual(['1K', '1.04K', '1.08K', '1.14K']);
      expect(alerts).toHaveTextContent('1,000 instructions (c000001) → 1.04K1,040 instructions (c000002) → 1.08K1,080 instructions (c000003) → 1.14K1,142 instructions (c000004)');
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

    it('draws the projection behind a cap alert, with the same numbers in words', async () => {
      const capped = (commit: string, pct: number) => snapshot(commit, [{ ...fn('mint', 1000), pct_of_network_cap: pct }]);
      fetchHistory.mockResolvedValue({
        snapshots: [capped('c1', 22), capped('c2', 27), capped('c3', 31), capped('c4', 36), capped('c5', 41)],
      });
      render(<App />);

      const alerts = await screen.findByRole('region', { name: 'Trend alerts' });
      const caption = 'Straight-line estimate from the last 5 measurements of the share of network cap (solid line with dots): 22%, 27%, 31%, 36%, 41%. '
        + 'Continued from the latest share at the fitted +4.7 points per commit (dashed line), it reaches the 80% limit (dotted line) '
        + '8.3 commits after the latest measurement, so in about 9 commits.';
      const chart = within(alerts).getByRole('img', { name: caption });
      expect(alerts).toHaveTextContent(caption);

      const part = (name: string) => chart.querySelector(`[data-part="${name}"]`) as SVGElement;
      expect(part('measured').getAttribute('points')?.split(' ')).toHaveLength(5);
      expect(chart.querySelectorAll('circle')).toHaveLength(5);
      // The dashed line starts at the latest measured point and ends on the limit line.
      const projection = part('projection');
      expect(projection).toHaveAttribute('stroke-dasharray', '5 3');
      expect(part('limit')).toHaveAttribute('stroke-dasharray', '1 3');
      expect(part('measured')).not.toHaveAttribute('stroke-dasharray');
      expect(projection.getAttribute('y2')).toBe(part('limit').getAttribute('y1'));
      expect(`${Number(projection.getAttribute('x1')).toFixed(1)},${Number(projection.getAttribute('y1')).toFixed(1)}`)
        .toBe(part('measured').getAttribute('points')?.split(' ')[4]);
    });

    it('draws no projection when the share is already at the limit', async () => {
      const capped = (commit: string, pct: number) => snapshot(commit, [{ ...fn('mint', 1000), pct_of_network_cap: pct }]);
      fetchHistory.mockResolvedValue({
        snapshots: [capped('c1', 70), capped('c2', 75), capped('c3', 78), capped('c4', 79), capped('c5', 81)],
      });
      render(<App />);

      const alerts = await screen.findByRole('region', { name: 'Trend alerts' });
      const chart = within(alerts).getByRole('img', { name: /already at or above the 80% limit \(dotted line\), so there is nothing to project\.$/ });
      expect(chart.querySelector('[data-part="projection"]')).toBeNull();
      expect(chart.querySelector('[data-part="limit"]')).not.toBeNull();
      expect(alerts).toHaveTextContent('Straight-line estimate from the last 5 measurements of the share of network cap (solid line with dots): 70%, 75%, 78%, 79%, 81%.');
    });

    it('draws no chart for a creep alert', async () => {
      fetchHistory.mockResolvedValue({
        snapshots: [
          snapshot('c000001', [fn('mint', 1000)]),
          snapshot('c000002', [fn('mint', 1040)]),
          snapshot('c000003', [fn('mint', 1080)]),
          snapshot('c000004', [fn('mint', 1142)]),
        ],
      });
      render(<App />);

      const alerts = await screen.findByRole('region', { name: 'Trend alerts' });
      expect(within(alerts).getByRole('button', { name: 'Show history of mint' })).toBeInTheDocument();
      expect(within(alerts).queryByRole('img')).not.toBeInTheDocument();
    });

    describe('muting', () => {
      const crept = () => ({
        snapshots: [
          snapshot('c000001', [fn('mint', 1000), fn('burn', 500)]),
          snapshot('c000002', [fn('mint', 1040), fn('burn', 550)]),
          snapshot('c000003', [fn('mint', 1080), fn('burn', 600)]),
          snapshot('c000004', [fn('mint', 1142), fn('burn', 660)]),
        ],
      });
      const stored = () => JSON.parse(window.localStorage.getItem(MUTED_ALERTS_KEY) ?? 'null');

      it('mutes an alert until it changes, counts it, and restores it', async () => {
        fetchHistory.mockResolvedValue(crept());
        render(<App />);

        const alerts = await screen.findByRole('region', { name: 'Trend alerts' });
        expect(alerts).toHaveTextContent('Muted alerts are kept only in this browser, for this data source.');
        fireEvent.click(within(alerts).getByRole('button', { name: 'Mute the alert on CPU instructions of mint until its value changes' }));

        expect(within(alerts).queryByRole('button', { name: 'Show history of mint' })).not.toBeInTheDocument();
        expect(within(alerts).getByRole('button', { name: 'Show history of burn' })).toBeInTheDocument();
        expect(alerts).toHaveTextContent('1 muted alert.');
        expect(stored()).toEqual({ 'sample-data': { 'creep:cpu_instructions:mint': { mode: 'until-change', value: 1142 } } });

        const show = within(alerts).getByRole('button', { name: 'Show muted' });
        expect(show).toHaveAttribute('aria-expanded', 'false');
        fireEvent.click(show);
        const list = within(alerts).getByRole('list', { name: 'Muted alerts' });
        expect(list).toHaveTextContent('mint: CPU instructions at 1,142, muted until it changes.');

        fireEvent.click(within(list).getByRole('button', { name: 'Restore the alert on CPU instructions of mint' }));
        expect(within(alerts).getByRole('button', { name: 'Show history of mint' })).toBeInTheDocument();
        expect(alerts).not.toHaveTextContent('1 muted alert.');
        expect(within(alerts).queryByRole('button', { name: 'Show muted' })).not.toBeInTheDocument();
        expect(window.localStorage.getItem(MUTED_ALERTS_KEY)).toBeNull();
      });

      it('says when every alert is muted', async () => {
        fetchHistory.mockResolvedValue(crept());
        render(<App />);

        const alerts = await screen.findByRole('region', { name: 'Trend alerts' });
        fireEvent.click(within(alerts).getByRole('button', { name: 'Mute the alert on CPU instructions of mint for good, unless it gets worse' }));
        fireEvent.click(within(alerts).getByRole('button', { name: 'Mute the alert on CPU instructions of burn until its value changes' }));

        expect(alerts).toHaveTextContent('Every alert here is muted.');
        expect(alerts).toHaveTextContent('2 muted alerts.');
        expect(alerts).not.toHaveTextContent('No function is trending');
        fireEvent.click(within(alerts).getByRole('button', { name: 'Show muted' }));
        expect(within(alerts).getByRole('list', { name: 'Muted alerts' })).toHaveTextContent('mint: CPU instructions at 1,142, muted for good, back if it gets worse.');
      });

      it('keeps a mute across visits and leaves other data sources alone', async () => {
        window.localStorage.setItem(MUTED_ALERTS_KEY, JSON.stringify({
          'sample-data': { 'creep:cpu_instructions:mint': { mode: 'always', value: 1142 } },
          'https://example.test/other.json': { 'creep:cpu_instructions:burn': { mode: 'always', value: 660 } },
        }));
        fetchHistory.mockResolvedValue(crept());
        render(<App />);

        const alerts = await screen.findByRole('region', { name: 'Trend alerts' });
        expect(within(alerts).queryByRole('button', { name: 'Show history of mint' })).not.toBeInTheDocument();
        expect(within(alerts).getByRole('button', { name: 'Show history of burn' })).toBeInTheDocument();
        expect(alerts).toHaveTextContent('1 muted alert.');
      });

      it('brings an alert back when its value gets worse, and forgets that mute', async () => {
        window.localStorage.setItem(MUTED_ALERTS_KEY, JSON.stringify({
          'sample-data': {
            'creep:cpu_instructions:mint': { mode: 'always', value: 1100 },
            'creep:cpu_instructions:burn': { mode: 'always', value: 700 },
          },
        }));
        fetchHistory.mockResolvedValue(crept());
        render(<App />);

        const alerts = await screen.findByRole('region', { name: 'Trend alerts' });
        // mint is at 1,142, worse than the 1,100 it was muted at; burn is at 660, better than 700.
        expect(within(alerts).getByRole('button', { name: 'Show history of mint' })).toBeInTheDocument();
        expect(within(alerts).queryByRole('button', { name: 'Show history of burn' })).not.toBeInTheDocument();
        await waitFor(() => expect(stored()).toEqual({ 'sample-data': { 'creep:cpu_instructions:burn': { mode: 'always', value: 700 } } }));
      });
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
    const chartTitles = () => screen.getAllByRole('region').map(r => r.getAttribute('aria-label')).filter(n => !/^(History of|History range|Functions|Function changes|Release summary|Top movers|Trend alerts|Compare projects)/.test(n ?? ''));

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
      expect(rows[0]).toHaveTextContent('150150 instructions+50%');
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
      expect(rows[0]).toHaveTextContent('150150 instructions+50%');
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
      // The sign, the number (with its whole value for screen readers) and the percent change.
      const items = within(movers).getAllByRole('listitem').map(li => li.textContent);
      expect(items).toEqual(['mint+5050 instructions (+50%)', 'burn-5050 instructions (-25%)']);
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

  describe('chosen commit across charts, tables and details', () => {
    const history = (): SnapshotHistory => ({
      snapshots: [
        snapshot('aaaaaaa1111', [fn('mint', 100), fn('burn', 50)]),
        { ...snapshot('bbbbbbb2222', [fn('mint', 150), fn('burn', 50)]), network: '' },
        snapshot('ccccccc3333', [fn('mint', 120)]),
      ],
    });

    async function openMintHistory() {
      fetchHistory.mockResolvedValue(history());
      render(<App />);
      const functions = await screen.findByRole('region', { name: 'Functions' });
      fireEvent.click(within(functions).getByRole('button', { name: 'Show history of mint' }));
      return screen.getByRole('region', { name: 'History of mint' });
    }

    it('opens a snapshot from its history row, marks the row and lists every function', async () => {
      const table = await openMintHistory();
      const opener = within(table).getByRole('button', { name: 'Open details of commit bbbbbbb' });
      opener.focus();
      fireEvent.click(opener);

      const panel = screen.getByRole('dialog', { name: /Snapshot bbbbbbb/ });
      expect(panel).toHaveTextContent('2 of 3');
      expect(panel).toHaveTextContent('bbbbbbb2222');
      // A missing network is shown as not recorded, never left blank.
      expect(within(panel).getByText('Network').nextElementSibling).toHaveTextContent('not recorded');
      const mint = within(panel).getByRole('row', { name: /mint/ });
      expect(mint).toHaveTextContent('150150 instructions+50%');
      expect(within(panel).getByRole('row', { name: /burn/ })).toHaveTextContent('5050 instructions±0%');
      // Values the snapshot does not report are not shown as 0.
      expect(mint).toHaveTextContent('not reported');
      expect(screen.getByRole('heading', { name: /Snapshot bbbbbbb/ })).toHaveFocus();

      const marked = within(table).getAllByRole('row').find(r => r.getAttribute('aria-current') === 'true');
      expect(marked).toHaveTextContent('bbbbbbb');
    });

    it('moves through the history with previous and next', async () => {
      const table = await openMintHistory();
      fireEvent.click(within(table).getByRole('button', { name: 'Open details of commit ccccccc' }));
      expect(screen.getByRole('button', { name: 'Next snapshot' })).toBeDisabled();

      fireEvent.click(screen.getByRole('button', { name: 'Previous snapshot' }));
      fireEvent.click(screen.getByRole('button', { name: 'Previous snapshot' }));
      const panel = screen.getByRole('dialog', { name: /Snapshot aaaaaaa/ });
      expect(panel).toHaveTextContent('1 of 3');
      expect(screen.getByRole('button', { name: 'Previous snapshot' })).toBeDisabled();
      // The table follows the chosen commit.
      const marked = within(table).getAllByRole('row').find(r => r.getAttribute('aria-current') === 'true');
      expect(marked).toHaveTextContent('aaaaaaa');
    });

    it('closes with Escape, releases the commit and returns focus to the opener', async () => {
      const table = await openMintHistory();
      const opener = within(table).getByRole('button', { name: 'Open details of commit aaaaaaa' });
      opener.focus();
      fireEvent.click(opener);

      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(opener).toHaveFocus();
      expect(within(table).getAllByRole('row').some(r => r.hasAttribute('aria-current'))).toBe(false);
    });

    it('opens the latest snapshot without a mouse and returns focus to the charts when there was no opener', async () => {
      fetchHistory.mockResolvedValue(history());
      render(<App />);
      fireEvent.click(await screen.findByRole('button', { name: 'Snapshot details' }));
      expect(screen.getByRole('dialog', { name: /Snapshot ccccccc/ })).toHaveTextContent('3 of 3');

      fireEvent.click(screen.getByRole('button', { name: 'Close snapshot details' }));
      // fireEvent.click does not move focus, so nothing was focused when the panel opened.
      expect(screen.getByLabelText('Charts')).toHaveFocus();
    });

    it('announces the chosen commit once with its main values', async () => {
      fetchHistory.mockResolvedValue(history());
      render(<App />);
      const status = await screen.findByRole('status', { name: 'Selected commit' });
      expect(status).toBeEmptyDOMElement();

      fireEvent.click(screen.getByRole('button', { name: 'Snapshot details' }));
      expect(status).toHaveTextContent(
        'Commit ccccccc selected. CPU instructions 120; read bytes 0; write bytes 0; all entries not reported; read-write entries not reported.'
      );
    });

    it('opens a commit while comparing functions and leaves their values to the details panel', async () => {
      fetchHistory.mockResolvedValue(history());
      render(<App />);
      fireEvent.click(await screen.findByRole('checkbox', { name: 'mint' }));
      fireEvent.click(screen.getByRole('checkbox', { name: 'burn' }));
      fireEvent.click(screen.getByRole('button', { name: 'Snapshot details' }));

      // A single total would misstate a comparison, so only the commit is read out.
      expect(screen.getByRole('status', { name: 'Selected commit' })).toHaveTextContent(/^Commit ccccccc selected\.$/);
      const panel = screen.getByRole('dialog', { name: /Snapshot ccccccc/ });
      expect(within(panel).getByRole('row', { name: /mint/ })).toHaveTextContent('120');
    });

    it('re-renders each chart once when a commit is chosen or released, and not for the table marks', async () => {
      await openMintHistory();
      const before = chartRender.mock.calls.length;
      fireEvent.click(screen.getByRole('button', { name: 'Open details of commit aaaaaaa' }));
      // Two charts are drawn: these schema 1.0 snapshots report no entries, so that chart is left out.
      expect(chartRender).toHaveBeenCalledTimes(before + 2);

      fireEvent.click(screen.getByRole('button', { name: 'Close snapshot details' }));
      expect(chartRender).toHaveBeenCalledTimes(before + 4);
    });
  });

  describe('network filter', () => {
    const mixedHistory: SnapshotHistory = {
      snapshots: [
        { ...snapshot('t111111', [fn('mint', 100)]), network: 'testnet', generated_at: '2026-08-01T12:00:00Z' },
        { ...snapshot('t222222', [fn('mint', 110), fn('onlyTestnet', 50)]), network: 'testnet', generated_at: '2026-08-02T12:00:00Z' },
        { ...snapshot('m111111', [fn('mint', 200), fn('onlyMainnet', 300)]), network: 'mainnet', generated_at: '2026-08-03T12:00:00Z' },
      ],
    };

    it('hides the network filter when only one network is present', async () => {
      fetchHistory.mockResolvedValue({ snapshots: [snapshot('abc1234', [fn('mint', 100)])] });
      render(<App />);
      await screen.findByText('RESOURCE_TELEMETRY');
      expect(screen.queryByLabelText(/^NETWORK:/i)).not.toBeInTheDocument();
    });

    it('selects the newest network first, states omitted snapshots, and explains single-snapshot networks', async () => {
      fetchHistory.mockResolvedValue(mixedHistory);
      render(<App />);

      const networkSelect = await screen.findByLabelText(/^NETWORK:/i);
      expect(networkSelect).toHaveValue('mainnet');
      expect(screen.getByText(/2 snapshots on other networks hidden/i)).toBeInTheDocument();
      expect(screen.getByText('Needs two snapshots to compare.')).toBeInTheDocument();
      expect(screen.getByText('SYS.LATEST_COMMIT').parentElement?.parentElement).toHaveTextContent('m111111');
      expect(screen.getByRole('option', { name: /testnet \(2 snapshots, last/i })).toBeInTheDocument();
      expect(screen.getByRole('option', { name: /mainnet \(1 snapshot, last/i })).toBeInTheDocument();

      fireEvent.change(networkSelect, { target: { value: 'testnet' } });
      expect(networkSelect).toHaveValue('testnet');
      expect(screen.getByText(/1 snapshot on other networks hidden/i)).toBeInTheDocument();
      expect(screen.getByText('SYS.LATEST_COMMIT').parentElement?.parentElement).toHaveTextContent('t222222');
      expect(screen.queryByText('Needs two snapshots to compare.')).not.toBeInTheDocument();
    });

    it('does not treat a snapshot without a recorded network as another network', async () => {
      fetchHistory.mockResolvedValue({
        snapshots: [
          { ...snapshot('a111111', [fn('mint', 100)]), network: 'testnet' },
          { ...snapshot('b222222', [fn('mint', 110)]), network: '' },
        ],
      });
      render(<App />);
      await screen.findByText('RESOURCE_TELEMETRY');
      expect(screen.queryByLabelText(/^NETWORK:/i)).not.toBeInTheDocument();
    });

    it('hides snapshots without a recorded network once two networks are present', async () => {
      fetchHistory.mockResolvedValue({ snapshots: [...mixedHistory.snapshots, { ...snapshot('u333333', [fn('mint', 1)]), network: '' }] });
      render(<App />);
      const networkSelect = await screen.findByLabelText(/^NETWORK:/i);
      expect(networkSelect).toHaveValue('mainnet');
      expect(screen.queryByRole('option', { name: /unknown/i })).not.toBeInTheDocument();
      expect(screen.getByText(/3 snapshots on other networks hidden/i)).toBeInTheDocument();
    });

    it('handles a selected function that does not exist on the chosen network', async () => {
      fetchHistory.mockResolvedValue(mixedHistory);
      render(<App />);

      const networkSelect = await screen.findByLabelText(/^NETWORK:/i);
      fireEvent.change(networkSelect, { target: { value: 'testnet' } });
      fireEvent.click(screen.getByRole('checkbox', { name: 'onlyTestnet' }));
      expect(screen.getByRole('region', { name: 'History of onlyTestnet' })).toBeInTheDocument();

      fireEvent.change(networkSelect, { target: { value: 'mainnet' } });
      expect(screen.getByText(/Function "onlyTestnet" is not present on mainnet; showing all functions\./i)).toBeInTheDocument();
      expect(screen.queryByRole('checkbox', { name: 'onlyTestnet' })).not.toBeInTheDocument();
      expect(screen.getByRole('region', { name: 'Functions' })).toBeInTheDocument();
    });

    it('keeps the selected network on reload and resets it when opening a new source', async () => {
      fetchHistory.mockResolvedValue(mixedHistory);
      render(<App />);

      const networkSelect = await screen.findByLabelText(/^NETWORK:/i);
      fireEvent.change(networkSelect, { target: { value: 'testnet' } });
      expect(networkSelect).toHaveValue('testnet');

      // Reloading the same source keeps testnet selected.
      fireEvent.click(screen.getByRole('button', { name: 'Refresh Data' }));
      await screen.findByText('RESOURCE_TELEMETRY');
      expect(screen.getByLabelText(/^NETWORK:/i)).toHaveValue('testnet');

      // Opening a new source resets to the newest snapshot's network (mainnet).
      fireEvent.change(screen.getByPlaceholderText('DATASOURCE_URL'), { target: { value: 'https://example.test/other.json' } });
      fireEvent.click(screen.getByRole('button', { name: 'Refresh Data' }));
      await screen.findByText('RESOURCE_TELEMETRY');
      expect(screen.getByLabelText(/^NETWORK:/i)).toHaveValue('mainnet');
    });
  });
});

describe('copying tables', () => {
  const writeText = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  });
  afterEach(() => {
    Reflect.deleteProperty(navigator, 'clipboard');
  });

  const twoCommits = () => ({
    snapshots: [
      snapshot('c000001', [fn('mint', 1000), fn('token_burn', 500)]),
      snapshot('c000002', [fn('mint', 1100), fn('token_burn', 500)]),
    ],
  });

  it('copies the Functions table as Markdown and announces it', async () => {
    writeText.mockResolvedValue(undefined);
    fetchHistory.mockResolvedValue(twoCommits());
    render(<App />);

    const table = await screen.findByRole('region', { name: 'Functions' });
    fireEvent.click(within(table).getByRole('button', { name: 'Copy the All functions table as Markdown' }));

    expect(await within(table).findByRole('status')).toHaveTextContent('Copied as Markdown.');
    const text = writeText.mock.calls[0][0] as string;
    expect(text.split('\n').slice(0, 3)).toEqual([
      '**All functions**',
      '',
      'Source: built-in sample data (example numbers, not measurements), testnet, latest commit c000002, generated 2026-08-01T12:00:00Z.',
    ]);
    expect(text).toContain('| mint | c000002 | 1,100 +10% |');
    expect(text).toContain('| token\\_burn | c000002 | 500 ±0% |');
  });

  it('copies CSV and plain text from the same rows', async () => {
    writeText.mockResolvedValue(undefined);
    fetchHistory.mockResolvedValue(twoCommits());
    render(<App />);

    const table = await screen.findByRole('region', { name: 'Functions' });
    fireEvent.click(within(table).getByRole('button', { name: 'Copy the All functions table as CSV' }));
    expect(await within(table).findByRole('status')).toHaveTextContent('Copied as CSV.');
    expect((writeText.mock.calls[0][0] as string).split('\r\n')[1]).toBe('mint,c000002,1100,+10%,0,,0,,not reported,,not reported,,not recorded');

    fireEvent.click(within(table).getByRole('button', { name: 'Copy the All functions table as plain text' }));
    await waitFor(() => expect(within(table).getByRole('status')).toHaveTextContent('Copied as Text.'));
    expect(writeText.mock.calls[1][0] as string).toMatch(/^All functions\nSource: built-in sample data/);
  });

  it('gives the text to copy by hand when the clipboard is blocked', async () => {
    writeText.mockRejectedValue(new DOMException('denied', 'NotAllowedError'));
    fetchHistory.mockResolvedValue(twoCommits());
    render(<App />);

    const table = await screen.findByRole('region', { name: 'Functions' });
    fireEvent.click(within(table).getByRole('button', { name: 'Copy the All functions table as Markdown' }));

    expect(await within(table).findByRole('status')).toHaveTextContent('The clipboard is blocked here. Select the Markdown text below and copy it by hand.');
    const box = within(table).getByRole('textbox', { name: 'Markdown text to copy' });
    expect((box as HTMLTextAreaElement).value).toMatch(/^\*\*All functions\*\*/);
  });

  it('works without a Clipboard API at all', async () => {
    Reflect.deleteProperty(navigator, 'clipboard');
    fetchHistory.mockResolvedValue(twoCommits());
    render(<App />);

    const table = await screen.findByRole('region', { name: 'Functions' });
    fireEvent.click(within(table).getByRole('button', { name: 'Copy the All functions table as CSV' }));
    expect(await within(table).findByRole('status')).toHaveTextContent('The clipboard is blocked here.');
    expect(within(table).getByRole('textbox', { name: 'CSV text to copy' })).toBeInTheDocument();
  });

  it('copies only the rows of one group when grouping is on', async () => {
    writeText.mockResolvedValue(undefined);
    fetchHistory.mockResolvedValue(twoCommits());
    render(<App />);

    const table = await screen.findByRole('region', { name: 'Functions' });
    fireEvent.change(within(table).getByLabelText('Group by contract'), { target: { value: '_' } });
    fireEvent.click(within(table).getByRole('button', { name: 'Copy the Functions in token table as Markdown' }));

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const text = writeText.mock.calls[0][0] as string;
    expect(text.startsWith('**Functions in token**')).toBe(true);
    expect(text).toContain('token\\_burn');
    expect(text).not.toContain('| mint |');
  });

  it('copies a function\'s history with a one-sentence summary above it', async () => {
    writeText.mockResolvedValue(undefined);
    fetchHistory.mockResolvedValue(twoCommits());
    render(<App />);

    const table = await screen.findByRole('region', { name: 'Functions' });
    fireEvent.click(within(table).getByRole('button', { name: 'Show history of mint' }));
    const history = screen.getByRole('region', { name: 'History of mint' });
    fireEvent.click(within(history).getByRole('button', { name: 'Copy the History of mint table as Markdown' }));

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const lines = (writeText.mock.calls[0][0] as string).split('\n');
    expect(lines[0]).toBe('**History of mint**');
    expect(lines[4]).toBe('mint was measured in 2 of 2 snapshots: CPU instructions went from 1,000 at c000001 to 1,100 at c000002 (+10%).');
    expect(lines[8].startsWith('| c000002 |')).toBe(true);
    expect(lines[9].startsWith('| c000001 |')).toBe(true);
  });
});

describe('release summary', () => {
  const writeText = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  });
  afterEach(() => {
    Reflect.deleteProperty(navigator, 'clipboard');
  });

  const threeReleases = () => ({
    snapshots: [
      snapshot('aaa1111', [fn('mint', 1000), fn('old_burn', 10)]),
      snapshot('bbb2222', [fn('mint', 1200), fn('old_burn', 10)]),
      snapshot('ccc3333', [fn('mint', 900), fn('swap', 50)]),
    ],
  });

  it('summarises the first to the latest snapshot by default', async () => {
    fetchHistory.mockResolvedValue(threeReleases());
    render(<App />);

    const section = await screen.findByRole('region', { name: 'Release summary' });
    expect(within(section).getByLabelText('Release summary start')).toHaveDisplayValue('#1 · aaa1111 · 2026-08-01');
    expect(within(section).getByLabelText('Release summary end')).toHaveDisplayValue('#3 · ccc3333 · 2026-08-01');
    const text = within(section).getByLabelText('Release summary text').textContent ?? '';
    expect(text).toContain('**Contract cost from aaa1111 (2026-08-01) to ccc3333 (2026-08-01)**');
    expect(text).toContain('Network: testnet. Values come from Budget Gate, which simulates each call');
    expect(text).toContain('Source: the built-in sample data (example numbers, not measurements).');
    expect(text).toContain('cheaper: mint −10% (1,000 → 900)');
    expect(text).toContain('- **Added:** swap.');
    expect(text).toContain('- **Removed:** old\\_burn.');
  });

  it('follows the picked ends and refuses a start that is not older', async () => {
    fetchHistory.mockResolvedValue(threeReleases());
    render(<App />);

    const section = await screen.findByRole('region', { name: 'Release summary' });
    fireEvent.change(within(section).getByLabelText('Release summary end'), { target: { value: '1' } });
    expect(within(section).getByLabelText('Release summary text')).toHaveTextContent('dearer: mint +20% (1,000 → 1,200)');
    expect(within(section).getByLabelText('Release summary text')).toHaveTextContent('- **Added:** none.');

    fireEvent.change(within(section).getByLabelText('Release summary start'), { target: { value: '1' } });
    expect(within(section).getByRole('alert')).toHaveTextContent('Pick two different snapshots.');
    expect(within(section).queryByRole('button', { name: 'Copy the release summary as Markdown' })).not.toBeInTheDocument();

    fireEvent.change(within(section).getByLabelText('Release summary start'), { target: { value: '2' } });
    expect(within(section).getByRole('alert')).toHaveTextContent('The start is newer than the end. Pick an older start.');
  });

  it('copies the text shown, or offers it to copy by hand', async () => {
    writeText.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError'));
    fetchHistory.mockResolvedValue(threeReleases());
    render(<App />);

    const section = await screen.findByRole('region', { name: 'Release summary' });
    const shown = within(section).getByLabelText('Release summary text').textContent;
    fireEvent.click(within(section).getByRole('button', { name: 'Copy the release summary as Markdown' }));
    expect(await within(section).findByRole('status')).toHaveTextContent('Copied as Markdown.');
    expect(writeText).toHaveBeenCalledWith(shown);

    fireEvent.click(within(section).getByRole('button', { name: 'Copy the release summary as Markdown' }));
    await waitFor(() => expect(within(section).getByRole('status')).toHaveTextContent('The clipboard is blocked here.'));
    expect((within(section).getByRole('textbox', { name: 'Markdown text to copy' }) as HTMLTextAreaElement).value).toBe(shown);
  });

  it('is not shown for a single snapshot', async () => {
    fetchHistory.mockResolvedValue({ snapshots: [snapshot('aaa1111', [fn('mint', 1000)])] });
    render(<App />);

    await screen.findByRole('region', { name: 'Functions' });
    expect(screen.queryByRole('region', { name: 'Release summary' })).not.toBeInTheDocument();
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

describe('times in local time or UTC', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.mocked(api.githubFetchInfo).mockReturnValue(null);
  });

  // "How long ago" follows the reader's language; the time module's own tests pin the language.
  const ago = (value: number, unit: Intl.RelativeTimeFormatUnit) => new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }).format(value, unit);

  function applyUrl(url: string) {
    fireEvent.change(screen.getByPlaceholderText('DATASOURCE_URL'), { target: { value: url } });
    fireEvent.click(screen.getByRole('button', { name: 'Refresh Data' }));
  }

  const history = () => ({
    snapshots: [
      { ...snapshot('c000001', [fn('mint', 1000)]), generated_at: '2026-10-25T00:30:00Z' },
      { ...snapshot('c000002', [fn('mint', 1100)]), generated_at: 'not a time' },
      { ...snapshot('c000003', [fn('mint', 1200)]), generated_at: '2026-10-25T01:30:00Z' },
    ],
  });

  async function openMintHistory() {
    const table = await screen.findByRole('region', { name: 'Functions' });
    fireEvent.click(within(table).getByRole('button', { name: 'Show history of mint' }));
    return screen.getByRole('region', { name: 'History of mint' });
  }

  it('starts in the reader\'s own zone, names it, and gives each time its exact instant', async () => {
    fetchHistory.mockResolvedValue(history());
    render(<App />);

    const zone = screen.getByRole('group', { name: 'Time zone' });
    expect(within(zone).getByRole('button', { name: /^Local \(.+\)$/ })).toHaveAttribute('aria-pressed', 'true');
    expect(within(zone).getByRole('button', { name: 'UTC' })).toHaveAttribute('aria-pressed', 'false');

    const rows = within(await openMintHistory()).getAllByRole('row').slice(1);
    const times = rows.map(r => r.querySelector('time'));
    expect(times.map(t => t?.getAttribute('datetime') ?? null)).toEqual(['2026-10-25T01:30:00.000Z', null, '2026-10-25T00:30:00.000Z']);
    // An invalid time reads "not recorded", not a date or 0.
    expect(rows[1]).toHaveTextContent('not recorded');
  });

  it('switches every time to UTC and to the sortable form, and keeps the choice', async () => {
    fetchHistory.mockResolvedValue(history());
    const { unmount } = render(<App />);
    const historyRegion = await openMintHistory();

    fireEvent.click(screen.getByRole('button', { name: 'UTC' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sortable' }));

    const rows = within(historyRegion).getAllByRole('row').slice(1);
    expect(rows[0]).toHaveTextContent('2026-10-25 01:30:00 UTC');
    expect(rows[2]).toHaveTextContent('2026-10-25 00:30:00 UTC');
    expect(JSON.parse(window.localStorage.getItem(TIME_SETTINGS_KEY)!)).toEqual({ zone: 'utc', style: 'sortable' });

    unmount();
    render(<App />);
    expect(screen.getByRole('button', { name: 'UTC' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Sortable' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('uses the same form in the single-snapshot note', async () => {
    window.localStorage.setItem(TIME_SETTINGS_KEY, JSON.stringify({ zone: 'utc', style: 'sortable' }));
    fetchHistory.mockResolvedValue({ snapshots: [{ ...snapshot('c000001', [fn('mint', 1)]), generated_at: '2026-08-01T12:00:00Z' }] });
    render(<App />);
    expect(await screen.findByRole('note', { name: 'Single snapshot' })).toHaveTextContent('(generated 2026-08-01 12:00:00 UTC)');
  });

  it('says "not recorded" in the single-snapshot note for a missing time', async () => {
    fetchHistory.mockResolvedValue({ snapshots: [{ ...snapshot('c000001', [fn('mint', 1)]), generated_at: '' }] });
    render(<App />);
    expect(await screen.findByRole('note', { name: 'Single snapshot' })).toHaveTextContent('(generated not recorded)');
  });

  it('keeps "how long ago" current without drawing the charts again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-12-03T12:00:00Z'));
    window.localStorage.setItem(TIME_SETTINGS_KEY, JSON.stringify({ zone: 'utc', style: 'sortable' }));
    const fetchedAt = new Date('2026-12-03T11:58:00Z');
    vi.mocked(api.githubFetchInfo).mockReturnValue({ fetchedAt, freshUntil: fetchedAt });
    fetchHistory.mockResolvedValue({ snapshots: [snapshot('c000001', [fn('mint', 1)]), snapshot('c000002', [fn('mint', 2)])] });
    render(<App />);
    await screen.findByRole('region', { name: 'CPU instructions' });
    applyUrl('github://o/r/budgetgate-history/history.json');

    const status = await screen.findByRole('status', { name: 'Fetch time' });
    expect(status).toHaveTextContent(`Fetched from GitHub at 2026-12-03 11:58:00 UTC (${ago(-2, 'minute')}).`);
    const chartsDrawn = chartRender.mock.calls.length;

    act(() => {
      vi.advanceTimersByTime(120_000);
    });
    expect(status).toHaveTextContent(`(${ago(-4, 'minute')})`);
    expect(chartRender.mock.calls.length).toBe(chartsDrawn);
  });

  it('shows the rate limit\'s retry time in the chosen form, with how long until then', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-12-03T12:00:00Z'));
    window.localStorage.setItem(TIME_SETTINGS_KEY, JSON.stringify({ zone: 'utc', style: 'sortable' }));
    fetchHistory.mockRejectedValue(new api.RateLimitError('Rate limited.', new Date('2026-12-03T12:10:00Z')));
    render(<App />);

    expect((await screen.findByText('RATE_LIMITED')).parentElement).toHaveTextContent(`Try again after 2026-12-03 12:10:00 UTC (${ago(10, 'minute')}).`);
    fireEvent.click(screen.getByRole('button', { name: /^Local/ }));
    expect(screen.getByText('RATE_LIMITED').parentElement?.querySelector('time')).toHaveAttribute('datetime', '2026-12-03T12:10:00.000Z');
  });
});

describe('the latest commit card', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
  });

  it('shows its generation time in the chosen form, or not recorded', async () => {
    window.localStorage.setItem(TIME_SETTINGS_KEY, JSON.stringify({ zone: 'utc', style: 'sortable' }));
    fetchHistory.mockResolvedValue({ snapshots: [snapshot('c000001', [fn('mint', 1)]), { ...snapshot('c000002', [fn('mint', 2)]), generated_at: '2026-08-02T09:30:00Z' }] });
    const { unmount } = render(<App />);
    expect(await screen.findByText(/^GEN_TIME:/)).toHaveTextContent('GEN_TIME: 2026-08-02 09:30:00 UTC');
    unmount();

    fetchHistory.mockResolvedValue({ snapshots: [snapshot('c000001', [fn('mint', 1)]), { ...snapshot('c000002', [fn('mint', 2)]), generated_at: 'garbage' }] });
    render(<App />);
    expect(await screen.findByText(/^GEN_TIME:/)).toHaveTextContent('GEN_TIME: not recorded');
  });
});

describe('the time switch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
  });

  it('keeps both choices when they are made in quick succession', async () => {
    fetchHistory.mockResolvedValue({ snapshots: [snapshot('c000001', [fn('mint', 1)])] });
    render(<App />);
    const utcButton = screen.getByRole('button', { name: 'UTC' });
    const sortable = screen.getByRole('button', { name: 'Sortable' });
    act(() => {
      utcButton.click();
      sortable.click();
    });
    expect(JSON.parse(window.localStorage.getItem(TIME_SETTINGS_KEY)!)).toEqual({ zone: 'utc', style: 'sortable' });
    expect(utcButton).toHaveAttribute('aria-pressed', 'true');
    expect(sortable).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('readable numbers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
  });

  // The visible text of every number in an element (the exact value is for screen readers).
  const shown = (el: HTMLElement) => [...el.querySelectorAll('[data-copy] [aria-hidden="true"]')].map(n => n.textContent);

  const big = () => ({
    snapshots: [
      snapshot('c000001', [{ ...fn('swap', 38_000_000), read_bytes: 1_536, write_bytes: 80 }, fn('mint', 3_821_455)]),
      snapshot('c000002', [{ ...fn('swap', 38_214_556), read_bytes: 2_048, write_bytes: 80 }, { ...fn('mint', 38_219_999), read_bytes: 1_536 }]),
    ],
  });

  it('shows compact numbers by default, with more digits where two would look the same', async () => {
    fetchHistory.mockResolvedValue(big());
    render(<App />);

    const table = await screen.findByRole('region', { name: 'Functions' });
    const rows = within(table).getAllByRole('row').slice(1);
    // 38,214,556 and 38,219,999 would both read 38.2M.
    expect(shown(rows[0])[0]).toBe('38.21M');
    expect(shown(rows[1])[0]).toBe('38.22M');
    // Bytes keep their unit.
    expect(shown(rows[0]).slice(1, 3)).toEqual(['2,048 B', '80 B']);
    // Screen readers get the whole value and its unit.
    expect(within(rows[0]).getByText('38,214,556 instructions')).toHaveClass('sr-only');
    expect(within(rows[0]).getByText('38,214,556 instructions').parentElement).toHaveAttribute('title', '38,214,556 instructions');
  });

  it('shows exact numbers and KiB on request, and keeps the choice', async () => {
    fetchHistory.mockResolvedValue(big());
    const { unmount } = render(<App />);
    const table = await screen.findByRole('region', { name: 'Functions' });

    fireEvent.click(screen.getByRole('button', { name: 'Exact (38,214,556)' }));
    fireEvent.click(screen.getByRole('button', { name: 'KiB' }));
    const row = within(table).getAllByRole('row')[1];
    expect(shown(row).slice(0, 3)).toEqual(['38,214,556', '2 KiB', '0.08 KiB']);
    expect(JSON.parse(window.localStorage.getItem(NUMBER_SETTINGS_KEY)!)).toEqual({ compact: false, kib: true });

    unmount();
    render(<App />);
    expect(await screen.findByRole('button', { name: 'KiB' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Exact (38,214,556)' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('copies the exact numbers, laid out for a spreadsheet', async () => {
    fetchHistory.mockResolvedValue(big());
    render(<App />);
    const table = await screen.findByRole('region', { name: 'Functions' });
    const row = within(table).getAllByRole('row')[1];

    const range = document.createRange();
    range.selectNode(row);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    const setData = vi.fn();
    const copy = createEvent.copy(row, { clipboardData: { setData } });
    fireEvent(row, copy);

    expect(copy.defaultPrevented).toBe(true);
    const [type, text] = setData.mock.calls[0];
    expect(type).toBe('text/plain');
    expect((text as string).split('\t').slice(2, 5)).toEqual(['38,214,556+0.6%', '2,048 B+33.3%', '80 B±0%']);
    window.getSelection()!.removeAllRanges();
  });

  it('leaves copying alone where no number is selected', async () => {
    fetchHistory.mockResolvedValue(big());
    render(<App />);
    const heading = await screen.findByText('RESOURCE_TELEMETRY');
    const range = document.createRange();
    range.selectNodeContents(heading);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    const copy = createEvent.copy(heading, { clipboardData: { setData: vi.fn() } });
    fireEvent(heading, copy);
    expect(copy.defaultPrevented).toBe(false);
    window.getSelection()!.removeAllRanges();
  });

  it('explains the network-cap share next to the tables', async () => {
    fetchHistory.mockResolvedValue(big());
    render(<App />);
    expect(await screen.findByRole('region', { name: 'Functions' })).toHaveTextContent(
      'Of network cap: the largest share of any per-transaction network limit (CPU, read and write bytes, footprint entries) the function used',
    );
  });

  it('describes the charts with whole values and units for screen readers', async () => {
    fetchHistory.mockResolvedValue(big());
    render(<App />);
    const summary = await screen.findByRole('list', { name: 'CPU instructions summary' });
    expect(summary).toHaveTextContent('41,821,455 instructions at c000001, 76,434,555 instructions at c000002.');
  });

  it('uses the same numbers in the top movers and keeps a small change visible', async () => {
    fetchHistory.mockResolvedValue({
      snapshots: [snapshot('c000001', [fn('swap', 38_214_556)]), snapshot('c000002', [fn('swap', 38_229_556)])],
    });
    render(<App />);
    const movers = await screen.findByRole('region', { name: 'Top movers' });
    // +15,000 on 38 million is +0.04%, which one decimal would show as ±0%.
    expect(within(movers).getAllByRole('listitem')[0]).toHaveTextContent('swap+15K15,000 instructions (+0.04%)');
  });
});

describe('comparing two projects', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
  });

  const SECOND = 'https://example.test/token-b/history.json';
  const projectA: SnapshotHistory = {
    snapshots: [snapshot('a000001', [fn('transfer', 1000)]), snapshot('a000002', [fn('transfer', 1200), fn('mint', 500), fn('burn', 300)])],
  };
  const projectB: SnapshotHistory = {
    snapshots: [{ ...snapshot('b000001', [{ ...fn('transfer', 900), read_bytes: 144 }, fn('mint', 750), fn('approve', 0)]), schema_version: '2.0' }],
  };

  // The page's own source loads project A; the second source loads whatever `second` gives.
  const sources = (second: () => Promise<SnapshotHistory>) =>
    fetchHistory.mockImplementation(source => (source === SECOND ? second() : Promise.resolve(projectA)));

  const loadSecond = async () => {
    const section = await screen.findByRole('region', { name: 'Compare projects' });
    fireEvent.change(within(section).getByLabelText('Second data source'), { target: { value: `  ${SECOND} ` } });
    fireEvent.click(within(section).getByRole('button', { name: 'Compare' }));
    return section;
  };

  // The rows of one pair: metric, A, B and the difference.
  const pairRows = (section: HTMLElement, name: string) => {
    const group = within(section).getByRole('rowheader', { name: new RegExp(`^${name}`) }).closest('tbody')!;
    return within(group).getAllByRole('row').map(row => [...row.querySelectorAll('th[scope="row"], td')].map(c => c.textContent));
  };

  it('compares the latest values of functions with the same name', async () => {
    sources(() => Promise.resolve(projectB));
    render(<App />);
    const section = await loadSecond();

    expect(fetchHistory).toHaveBeenCalledWith(SECOND);
    expect(await within(section).findByRole('table')).toBeInTheDocument();
    expect(within(section).getByRole('group', { name: 'Project A' })).toHaveTextContent('A: Sample data');
    expect(within(section).getByRole('group', { name: 'Project B' })).toHaveTextContent('B: example.test/…/history.json');
    expect(within(section).getByRole('group', { name: 'Project B' })).toHaveTextContent('testnet · schema 2.0 · latest snapshot b000001');

    expect(pairRows(section, 'mint')[0]).toEqual(['CPU instructions', '500', '750', '+50%']);
    expect(pairRows(section, 'transfer')).toEqual([
      ['CPU instructions', '1,200', '900', '-25%'],
      // From 0 there is no percentage.
      ['Read bytes', '0', '144', 'no % of 0'],
      ['Write bytes', '0', '0', '±0%'],
      // Schema 1.0 has no entry counts: unknown, never 0.
      ['All entries', 'not reported', 'not reported', 'not comparable'],
      ['Read-write entries', 'not reported', 'not reported', 'not comparable'],
    ]);
    expect(section).toHaveTextContent('Only in A: burn. Only in B: approve.');
    expect(section).toHaveTextContent('Different snapshot versions: A is schema 1.0, B is schema 2.0.');
    expect(section).toHaveTextContent('Snapshots do not record the protocol version');
    // The page's own view is unchanged.
    expect(screen.getByRole('region', { name: 'Functions' })).toBeInTheDocument();
  });

  it('pairs other functions by hand, and unpairs them', async () => {
    sources(() => Promise.resolve(projectB));
    render(<App />);
    const section = await loadSecond();
    await within(section).findByRole('table');

    fireEvent.click(within(section).getByRole('button', { name: 'Pair by hand' }));
    expect(pairRows(section, 'burn ↔ approve')[0]).toEqual(['CPU instructions', '300', '0', '-100%']);
    expect(within(section).getByRole('rowheader', { name: /^burn ↔ approve/ })).toHaveTextContent('paired by hand');
    expect(within(section).queryByRole('button', { name: 'Pair by hand' })).not.toBeInTheDocument();
    expect(section).not.toHaveTextContent('Only in');

    fireEvent.click(within(section).getByRole('button', { name: 'Unpair burn and approve' }));
    expect(within(section).queryByRole('rowheader', { name: /^burn ↔ approve/ })).not.toBeInTheDocument();
    expect(section).toHaveTextContent('Only in A: burn. Only in B: approve.');
  });

  it('offers pairing by hand when no names match', async () => {
    sources(() => Promise.resolve({ snapshots: [snapshot('b000001', [fn('deposit', 2000), fn('relay', 100)])] }));
    render(<App />);
    const section = await loadSecond();

    expect(await within(section).findByText('No functions have the same name. Pair them by hand below.')).toBeInTheDocument();
    fireEvent.change(within(section).getByLabelText('Function in A'), { target: { value: 'transfer' } });
    fireEvent.change(within(section).getByLabelText('Function in B'), { target: { value: 'deposit' } });
    fireEvent.click(within(section).getByRole('button', { name: 'Pair by hand' }));
    expect(pairRows(section, 'transfer ↔ deposit')[0]).toEqual(['CPU instructions', '1,200', '2,000', '+66.7%']);
  });

  it('warns clearly when the projects were measured on different networks', async () => {
    sources(() => Promise.resolve({ snapshots: [{ ...snapshot('b000001', [fn('mint', 500)]), network: 'mainnet' }] }));
    render(<App />);
    const section = await loadSecond();

    const alerts = await within(section).findAllByRole('alert');
    expect(alerts[0]).toHaveTextContent('Different networks: A was measured on testnet, B on mainnet.');
  });

  it('keeps the page as it is when the second source fails', async () => {
    sources(() => Promise.reject(new Error('Failed to fetch history: HTTP 404')));
    render(<App />);
    const section = await loadSecond();

    expect(await within(section).findByRole('alert')).toHaveTextContent('Could not be loaded: Failed to fetch history: HTTP 404');
    expect(within(section).queryByRole('table')).not.toBeInTheDocument();
    expect(within(section).getByRole('group', { name: 'Project A' })).toHaveTextContent('3 functions');
    expect(screen.getByRole('region', { name: 'Functions' })).toBeInTheDocument();
    expect(screen.queryByText(/SYSTEM_ERROR|Something went wrong/i)).not.toBeInTheDocument();
  });

  it('still loads the second source when the page\'s own source fails', async () => {
    fetchHistory.mockImplementation(source => (source === SECOND ? Promise.resolve(projectB) : Promise.reject(new Error('Failed to fetch history: HTTP 500'))));
    render(<App />);
    const section = await loadSecond();

    expect(await within(section).findByRole('group', { name: 'Project B' })).toHaveTextContent('3 functions');
    expect(within(section).getByRole('group', { name: 'Project A' })).toHaveTextContent('Could not be loaded: Failed to fetch history: HTTP 500');
    expect(within(section).queryByRole('table')).not.toBeInTheDocument();
  });

  it('removes the second source', async () => {
    sources(() => Promise.resolve(projectB));
    render(<App />);
    const section = await loadSecond();
    await within(section).findByRole('table');

    fireEvent.click(within(section).getByRole('button', { name: 'Remove second source' }));
    expect(within(section).queryByRole('table')).not.toBeInTheDocument();
    expect(within(section).getByLabelText('Second data source')).toHaveValue('');
    expect(within(section).getByRole('button', { name: 'Compare' })).toBeDisabled();
  });
});

describe('comparing two projects: details', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
  });

  it('shortens the commit and counts one function', async () => {
    const long = '7de6fca98dba5d16f33f5193b203fcfcfe919348';
    fetchHistory.mockImplementation(source => Promise.resolve(source ? { snapshots: [snapshot(long, [fn('bump', 1)])] } : { snapshots: [snapshot('a1', [fn('bump', 2)])] }));
    render(<App />);
    const section = await screen.findByRole('region', { name: 'Compare projects' });
    fireEvent.change(within(section).getByLabelText('Second data source'), { target: { value: 'https://example.test/h.json' } });
    fireEvent.click(within(section).getByRole('button', { name: 'Compare' }));
    expect(await within(section).findByRole('group', { name: 'Project B' })).toHaveTextContent('latest snapshot 7de6fca, measured 2026-08-01T12:00:00Z · 1 function');
    expect(within(section).getByRole('group', { name: 'Project B' })).not.toHaveTextContent(long);
  });
});
