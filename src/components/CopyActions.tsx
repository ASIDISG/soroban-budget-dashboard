import { useId, useState } from 'react';
import { Copy } from 'lucide-react';
import { copyText } from '../copyText';

export interface CopyOption {
  // Button text, e.g. "Markdown".
  label: string;
  // Accessible name of the button, e.g. "Copy the Functions table as Markdown".
  description: string;
  // Built when the button is pressed, so it always reflects what is on the page.
  text: () => string;
}

type Result = { kind: 'copied'; label: string } | { kind: 'blocked'; label: string; text: string };

// One or more copy buttons with a status line. Success is shown and announced; when the
// clipboard is blocked, the text appears in a box to copy by hand.
export default function CopyActions({ options, prefix = 'Copy as' }: { options: CopyOption[]; prefix?: string }) {
  const [result, setResult] = useState<Result | null>(null);
  const boxId = useId();

  const copy = async (option: CopyOption) => {
    const text = option.text();
    setResult((await copyText(text)) ? { kind: 'copied', label: option.label } : { kind: 'blocked', label: option.label, text });
  };

  return (
    <div className="text-xs font-mono">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[10px] text-[#00ff9d]/60 uppercase tracking-widest flex items-center gap-1">
          <Copy className="w-3 h-3" aria-hidden /> {prefix}
        </span>
        {options.map(option => (
          <button
            key={option.label}
            type="button"
            onClick={() => void copy(option)}
            aria-label={option.description}
            className="glass-button px-2 py-1 text-[10px] uppercase tracking-widest"
          >
            {option.label}
          </button>
        ))}
      </div>
      <p role="status" className="mt-1 text-[10px] text-[#00ff9d]/70 min-h-[1em]">
        {result?.kind === 'copied' && `Copied as ${result.label}.`}
        {result?.kind === 'blocked' && `The clipboard is blocked here. Select the ${result.label} text below and copy it by hand.`}
      </p>
      {result?.kind === 'blocked' && (
        <>
          <label htmlFor={boxId} className="sr-only">{`${result.label} text to copy`}</label>
          <textarea
            id={boxId}
            readOnly
            value={result.text}
            onFocus={event => event.currentTarget.select()}
            rows={Math.min(12, result.text.split('\n').length)}
            className="glass-input w-full mt-1 p-2 text-[11px] text-[#00ff9d] font-mono whitespace-pre"
          />
        </>
      )}
    </div>
  );
}
