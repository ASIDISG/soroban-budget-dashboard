import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Maximize2, X } from 'lucide-react';

interface ChartFullscreenProps {
  // The chart's name, used in the button and the dialog.
  title: string;
  // The heading, usually the title with its unit, shown above the chart and on the full screen.
  heading: ReactNode;
  // False when there is nothing to draw, such as a metric not reported; the button is left out.
  available?: boolean;
  // Draws the chart; large is true on the full screen, for a taller chart and larger labels.
  children: (large: boolean) => ReactNode;
}

/**
 * A chart with a button that shows it on the whole screen. The chart opens in a modal dialog that
 * fills the window, so the page behind it cannot be used, and asks the browser for full screen
 * where the Fullscreen API exists. Escape or the Close button closes it, and focus goes back to
 * where it was.
 */
export default function ChartFullscreen({ title, heading, available = true, children }: ChartFullscreenProps) {
  const [open, setOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    const returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // showModal makes the rest of the page inert; without it the dialog still covers the window.
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialog.querySelector<HTMLElement>('[data-fullscreen-close]')?.focus();

    // Leaving full screen (Escape, or the browser's own control) closes the chart too, so one
    // Escape is enough.
    const onFullscreenChange = () => {
      if (!document.fullscreenElement) setOpen(false);
    };
    if (document.fullscreenEnabled && typeof dialog.requestFullscreen === 'function') {
      document.addEventListener('fullscreenchange', onFullscreenChange);
      dialog.requestFullscreen().catch(() => {
        // Refused: the dialog keeps filling the window.
        document.removeEventListener('fullscreenchange', onFullscreenChange);
      });
    }

    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      if (document.fullscreenElement === dialog) document.exitFullscreen().catch(() => {});
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
      document.body.style.overflow = overflow;
      returnTo?.focus();
    };
  }, [open]);

  return (
    <>
      <div className="flex items-start justify-between gap-4 mb-4">
        <h3 className="text-sm font-bold text-[#00ff9d] uppercase tracking-widest">{heading}</h3>
        {available && (
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-label={`Show the ${title} chart on the full screen`}
            className="glass-button px-2 py-1 text-[10px] uppercase tracking-widest flex items-center gap-1 shrink-0"
          >
            <Maximize2 className="w-3 h-3" aria-hidden /> Full screen
          </button>
        )}
      </div>
      {children(false)}
      {open && (
        <dialog
          ref={dialogRef}
          aria-label={`${title}, full screen`}
          // Escape on a modal dialog fires cancel; close through state so focus is restored.
          onCancel={event => {
            event.preventDefault();
            setOpen(false);
          }}
          onKeyDown={event => {
            if (event.key === 'Escape') {
              event.preventDefault();
              setOpen(false);
            }
          }}
          className="fixed inset-0 m-0 w-screen h-screen max-w-none max-h-none p-6 bg-[#030303] border border-[#00ff9d]/40 text-[#00ff9d] font-mono flex flex-col gap-4 backdrop:bg-black/90"
        >
          <div className="flex items-start justify-between gap-4">
            <h2 className="text-base font-bold uppercase tracking-widest">{heading}</h2>
            <button
              type="button"
              data-fullscreen-close
              onClick={() => setOpen(false)}
              className="glass-button px-3 py-1 text-xs uppercase tracking-widest flex items-center gap-1 shrink-0"
            >
              <X className="w-4 h-4" aria-hidden /> Close (Esc)
            </button>
          </div>
          <div className="flex-1 min-h-0 flex flex-col">{children(true)}</div>
        </dialog>
      )}
    </>
  );
}
