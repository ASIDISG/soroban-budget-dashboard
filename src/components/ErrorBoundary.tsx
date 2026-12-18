import { Component, createRef } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, Copy, ExternalLink, RefreshCw } from 'lucide-react';

const REPORT_ISSUE_URL = 'https://github.com/BudgetGate/soroban-budget-dashboard/issues/new';

const CHUNK_ERROR_RE = /ChunkLoadError|Loading chunk|Failed to fetch dynamically imported module|Importing a module script failed/i;
const URL_RE = /(?:https?|github):\/\/[^\s"'`<>)]+/gi;

export function isChunkLoadError(error: Error): boolean {
  return CHUNK_ERROR_RE.test(`${error.name} ${error.message}`);
}

export function sanitizeTechnicalDetails(text: string): string {
  return text.replace(URL_RE, '[redacted-url]');
}

function formatDetails(error: Error, componentStack: string): string {
  const parts = [`${error.name}: ${error.message}`];
  if (error.stack) {
    parts.push(error.stack);
  }
  if (componentStack) {
    parts.push(`Component stack:${componentStack}`);
  }
  return sanitizeTechnicalDetails(parts.join('\n\n'));
}

export interface ErrorBoundaryProps {
  level: 'page' | 'section';
  sectionName?: string;
  resetKey?: unknown;
  onReload?: () => void;
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
  componentStack: string;
  copied: boolean;
}

export default class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  private readonly alertRef = createRef<HTMLDivElement>();

  state: ErrorBoundaryState = {
    error: null,
    componentStack: '',
    copied: false,
  };

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { error, copied: false };
  }

  componentDidCatch(_error: Error, info: ErrorInfo): void {
    this.setState({ componentStack: info.componentStack ?? '' });
  }

  componentDidMount(): void {
    // A child that throws on the first render mounts this boundary already showing the error,
    // so componentDidUpdate never sees the change.
    if (this.state.error !== null) {
      this.alertRef.current?.focus();
    }
    if (this.props.level === 'page') {
      window.addEventListener('unhandledrejection', this.handleUnhandledRejection);
      window.addEventListener('error', this.handleWindowError);
      window.addEventListener('vite:preloadError', this.handlePreloadError);
    }
  }

  componentWillUnmount(): void {
    if (this.props.level === 'page') {
      window.removeEventListener('unhandledrejection', this.handleUnhandledRejection);
      window.removeEventListener('error', this.handleWindowError);
      window.removeEventListener('vite:preloadError', this.handlePreloadError);
    }
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps, prevState: ErrorBoundaryState): void {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error !== null) {
      this.setState({ error: null, componentStack: '', copied: false });
      return;
    }
    if (prevState.error === null && this.state.error !== null) {
      this.alertRef.current?.focus();
    }
  }

  private captureError(error: Error): void {
    this.setState((prev) => (prev.error ? null : { error, componentStack: '', copied: false }));
  }

  private handleUnhandledRejection = (event: PromiseRejectionEvent): void => {
    event.preventDefault();
    const error = event.reason instanceof Error
      ? event.reason
      : new Error(typeof event.reason === 'string' ? event.reason : 'An unexpected background error occurred.');
    this.captureError(error);
  };

  private handleWindowError = (event: ErrorEvent): void => {
    const error = event.error instanceof Error
      ? event.error
      : new Error(event.message || 'An unexpected error occurred.');
    this.captureError(error);
  };

  private handlePreloadError = (event: Event): void => {
    event.preventDefault();
    this.captureError(new Error('Failed to fetch dynamically imported module'));
  };

  private handleReload = (): void => {
    if (this.props.onReload) {
      this.props.onReload();
    } else {
      window.location.reload();
    }
  };

  private handleCopy = async (details: string): Promise<void> => {
    try {
      await navigator.clipboard?.writeText(details);
      this.setState({ copied: true });
    } catch {
      // Clipboard API may be unavailable in restricted contexts.
    }
  };

  render(): ReactNode {
    const { error, componentStack, copied } = this.state;
    if (!error) {
      return this.props.children;
    }

    const { level, sectionName } = this.props;
    const chunkError = isChunkLoadError(error);
    const details = formatDetails(error, componentStack);

    const heading = chunkError
      ? 'Page files could not be loaded'
      : level === 'page'
        ? 'Something went wrong'
        : `${sectionName ?? 'This section'} could not be displayed`;

    const description = chunkError
      ? 'A newer version of the dashboard may have been deployed. Reload the page to load the latest files.'
      : level === 'page'
        ? 'An unexpected error stopped the dashboard from rendering. Reload the page to try again.'
        : 'An unexpected error occurred in this section. The rest of the dashboard is still available.';

    const containerClass = level === 'page'
      ? 'min-h-screen flex items-center justify-center p-6 bg-[#030303] font-mono'
      : 'p-6 border-t border-[#ff0080]/30 bg-[#ff0080]/5 font-mono';

    const panelClass = level === 'page'
      ? 'max-w-xl w-full bg-[#ff0080]/10 border border-[#ff0080] p-8 text-[#ff0080] backdrop-blur-xl shadow-[0_0_30px_rgba(255,0,128,0.2)] outline-none'
      : 'bg-[#ff0080]/10 border border-[#ff0080]/60 p-6 text-[#ff0080] outline-none';

    return (
      <div className={containerClass}>
        <div ref={this.alertRef} role="alert" tabIndex={-1} className={panelClass}>
          <div className="flex items-start gap-3 mb-3">
            <AlertTriangle className="w-6 h-6 text-[#ff0080] shrink-0 mt-0.5" />
            <div>
              <h2 className="text-base font-bold tracking-wider uppercase">{heading}</h2>
              <p className="text-sm text-[#ff0080]/85 mt-1">{description}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 mt-4">
            {(level === 'page' || chunkError) && (
              <button
                type="button"
                onClick={this.handleReload}
                className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-bold uppercase tracking-wider bg-[#ff0080] text-black hover:bg-[#ff0080]/90 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Reload page
              </button>
            )}

            <button
              type="button"
              onClick={() => void this.handleCopy(details)}
              className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-bold uppercase tracking-wider border border-[#ff0080] text-[#ff0080] hover:bg-[#ff0080]/15 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              {copied ? 'Details copied' : 'Copy details'}
            </button>

            <a
              href={REPORT_ISSUE_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold uppercase tracking-wider border border-[#ff0080]/60 text-[#ff0080] hover:bg-[#ff0080]/15"
            >
              Report problem
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>

          <details className="mt-4 text-xs text-[#ff0080]/80">
            <summary className="cursor-pointer uppercase tracking-wider font-bold">Technical details</summary>
            <pre className="mt-2 p-3 bg-black/60 border border-[#ff0080]/30 overflow-x-auto whitespace-pre-wrap break-words text-[11px]">
              {details}
            </pre>
          </details>
        </div>
      </div>
    );
  }
}
