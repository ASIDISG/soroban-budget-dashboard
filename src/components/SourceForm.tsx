import { useState } from 'react';
import { RefreshCw } from 'lucide-react';

interface SourceFormProps {
  onApply: (url: string) => void;
}

// Keeps the URL being typed to itself, so typing re-renders nothing but this form.
function SourceForm({ onApply }: SourceFormProps) {
  const [url, setUrl] = useState('');

  return (
    <div className="flex overflow-hidden glass-input w-full md:w-64 shadow-inner">
      <input
        type="text"
        placeholder="DATASOURCE_URL"
        className="bg-transparent px-4 py-3 outline-none text-xs w-full text-[#00ff9d] placeholder:text-[#00ff9d]/30 font-mono"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
      />
      <button
        onClick={() => onApply(url)}
        className="glass-button px-4 py-3 flex items-center justify-center font-medium border-l border-[#00ff9d]/40"
        aria-label="Refresh Data"
      >
        <RefreshCw className="w-4 h-4" />
      </button>
    </div>
  );
}

export default SourceForm;
