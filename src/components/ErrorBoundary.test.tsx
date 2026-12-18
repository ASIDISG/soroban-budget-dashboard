import { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import ErrorBoundary from './ErrorBoundary';
import { sanitizeTechnicalDetails } from '../errorDetails';

function Boom({ message }: { message: string }): never {
  throw new Error(message);
}

describe('ErrorBoundary', () => {
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
  });

  it('isolates section-level errors, focuses the alert, redacts URLs, and resets on source change', () => {
    function Harness() {
      const [broken, setBroken] = useState(true);
      const [resetKey, setResetKey] = useState('source-a');
      return (
        <div>
          <button type="button" onClick={() => { setBroken(false); setResetKey('source-b'); }}>
            Load another source
          </button>
          <ErrorBoundary level="section" sectionName="CPU instructions chart" resetKey={resetKey}>
            {broken ? <Boom message="Chart failed for https://example.test/secret/history.json" /> : <div>Chart recovered</div>}
          </ErrorBoundary>
          <div>Sibling chart still works</div>
        </div>
      );
    }

    render(<Harness />);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('CPU instructions chart could not be displayed');
    expect(alert).toHaveFocus();
    expect(screen.getByText('Sibling chart still works')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Report problem/i })).toHaveAttribute(
      'href',
      'https://github.com/BudgetGate/soroban-budget-dashboard/issues/new',
    );
    expect(alert.textContent).not.toContain('https://example.test/secret/history.json');
    expect(alert.textContent).toContain('[redacted-url]');

    fireEvent.click(screen.getByRole('button', { name: 'Load another source' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('Chart recovered')).toBeInTheDocument();
  });

  it('shows a full-page error with reload button when a page-level error occurs', () => {
    const onReload = vi.fn();
    render(
      <ErrorBoundary level="page" onReload={onReload}>
        <Boom message="Top-level crash with github://owner/repo/main/history.json" />
      </ErrorBoundary>,
    );

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Something went wrong');
    expect(alert).toHaveFocus();
    expect(alert.textContent).not.toContain('github://owner/repo/main/history.json');

    fireEvent.click(screen.getByRole('button', { name: /Reload page/i }));
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it('offers to reload the page on chunk load errors', () => {
    const onReload = vi.fn();
    render(
      <ErrorBoundary level="section" sectionName="Functions table" onReload={onReload}>
        <Boom message="Failed to fetch dynamically imported module: /assets/chunk.js" />
      </ErrorBoundary>,
    );

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Page files could not be loaded');
    fireEvent.click(screen.getByRole('button', { name: /Reload page/i }));
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it('catches unhandled promise rejections outside rendering at the page level', () => {
    render(
      <ErrorBoundary level="page">
        <div>Healthy content</div>
      </ErrorBoundary>,
    );

    const event = new Event('unhandledrejection', { cancelable: true }) as PromiseRejectionEvent;
    Object.defineProperty(event, 'reason', { value: new Error('Async failure') });
    act(() => {
      window.dispatchEvent(event);
    });

    expect(event.defaultPrevented).toBe(true);
    expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong');
  });

  it('redacts http, https, and github URLs from technical details', () => {
    const redacted = sanitizeTechnicalDetails(
      'Failed loading https://user:pass@example.com/a/b.json and github://org/repo/main/h.json',
    );
    expect(redacted).toBe('Failed loading [redacted-url] and [redacted-url]');
  });
});
