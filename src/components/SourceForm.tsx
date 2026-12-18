import { useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { RefreshCw, X } from 'lucide-react';

interface SourceFormProps {
  onApply: (url: string) => void;
  // Sources that loaded before, newest first; offered as a list when the field has focus.
  recentSources: string[];
  onRemoveRecent: (url: string) => void;
  onClearRecent: () => void;
}

// Keeps the URL being typed to itself, so typing re-renders nothing but this form.
function SourceForm({ onApply, recentSources, onRemoveRecent, onClearRecent }: SourceFormProps) {
  const [url, setUrl] = useState('');
  const [recentOpen, setRecentOpen] = useState(false);
  const [activeRecent, setActiveRecent] = useState(-1);
  const containerRef = useRef<HTMLDivElement>(null);

  const recentListOpen = recentOpen && recentSources.length > 0;

  const closeRecent = () => {
    setRecentOpen(false);
    setActiveRecent(-1);
  };

  const selectRecentSource = (next: string) => {
    setUrl(next);
    closeRecent();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const key = event.key;
    if (key === 'Escape') {
      if (recentListOpen) {
        event.preventDefault();
        closeRecent();
      }
      return;
    }
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      if (recentSources.length === 0) return;
      event.preventDefault();
      if (!recentListOpen) {
        setRecentOpen(true);
        setActiveRecent(key === 'ArrowDown' ? 0 : recentSources.length - 1);
        return;
      }
      const delta = key === 'ArrowDown' ? 1 : -1;
      setActiveRecent(index => {
        if (index < 0) return key === 'ArrowDown' ? 0 : recentSources.length - 1;
        return (index + delta + recentSources.length) % recentSources.length;
      });
      return;
    }
    if (key === 'Enter' && recentListOpen && activeRecent >= 0) {
      event.preventDefault();
      selectRecentSource(recentSources[activeRecent]);
    }
  };

  return (
    <div ref={containerRef} className="relative w-full md:w-64">
      <div className="flex overflow-hidden glass-input w-full shadow-inner">
        <input
          type="text"
          placeholder="DATASOURCE_URL"
          role="combobox"
          aria-expanded={recentListOpen}
          aria-controls="recent-data-sources-listbox"
          aria-autocomplete="list"
          aria-activedescendant={recentListOpen && activeRecent >= 0 ? `recent-source-${activeRecent}` : undefined}
          autoComplete="off"
          className="bg-transparent px-4 py-3 outline-none text-xs w-full text-[#00ff9d] placeholder:text-[#00ff9d]/30 font-mono"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onFocus={() => {
            if (recentSources.length > 0) {
              setRecentOpen(true);
              setActiveRecent(-1);
            }
          }}
          onBlur={(event) => {
            const next = event.relatedTarget;
            if (!(next instanceof Node) || !containerRef.current?.contains(next)) closeRecent();
          }}
          onKeyDown={handleKeyDown}
        />
        <button
          onClick={() => onApply(url)}
          className="glass-button px-4 py-3 flex items-center justify-center font-medium border-l border-[#00ff9d]/40"
          aria-label="Refresh Data"
        >
          <RefreshCw className="w-4 h-4" />
        </button>
      </div>
      {recentListOpen && (
        <div className="absolute left-0 right-0 mt-2 z-50 border border-[#00ff9d]/40 p-2 font-mono shadow-[0_0_20px_rgba(0,255,157,0.15)]" style={{ backgroundColor: '#030303' }}>
          <div className="flex items-center justify-between gap-2 px-2 py-1">
            <p id="recent-sources-heading" className="text-[10px] uppercase tracking-widest text-[#00ff9d]/70">Recent data sources</p>
            <button
              type="button"
              onClick={() => {
                onClearRecent();
                closeRecent();
              }}
              onMouseDown={(event) => event.preventDefault()}
              className="text-[10px] uppercase tracking-widest text-[#ff0080] hover:underline"
            >
              Clear all
            </button>
          </div>
          <ul
            id="recent-data-sources-listbox"
            role="listbox"
            aria-labelledby="recent-sources-heading"
            aria-describedby="recent-sources-note"
            className="mt-1 max-h-64 overflow-y-auto"
          >
            {recentSources.map((item, index) => (
              <li key={item} role="presentation" className={`flex items-center gap-1 ${index === activeRecent ? 'bg-[#00ff9d]/15' : ''}`}>
                <button
                  type="button"
                  id={`recent-source-${index}`}
                  role="option"
                  aria-selected={index === activeRecent}
                  onClick={() => selectRecentSource(item)}
                  onMouseDown={(event) => event.preventDefault()}
                  title={item}
                  className="min-w-0 flex-1 truncate text-left px-2 py-2 text-xs text-[#00ff9d] hover:text-white"
                >
                  {item}
                </button>
                <button
                  type="button"
                  aria-label={`Remove ${item}`}
                  onClick={() => {
                    onRemoveRecent(item);
                    setActiveRecent(-1);
                  }}
                  onMouseDown={(event) => event.preventDefault()}
                  className="shrink-0 p-2 text-[#00ff9d]/60 hover:text-[#ff0080]"
                >
                  <X className="w-3 h-3" />
                </button>
              </li>
            ))}
          </ul>
          <p id="recent-sources-note" className="text-[10px] text-[#00ff9d]/50 px-2 pt-2 border-t border-[#00ff9d]/10 leading-relaxed">
            Stored only in this browser. Sources with a user name, password or token-like query are not saved.
          </p>
        </div>
      )}
    </div>
  );
}

export default SourceForm;
