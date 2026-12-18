import { Activity, BookOpen } from 'lucide-react';
import SourceForm from './SourceForm';

interface HeaderProps {
  onApplySource: (url: string) => void;
  recentSources: string[];
  onRemoveRecent: (url: string) => void;
  onClearRecent: () => void;
}

function Header({ onApplySource, recentSources, onRemoveRecent, onClearRecent }: HeaderProps) {
  return (
    <header className="mb-10 flex flex-col md:flex-row items-start md:items-center justify-between pb-6 gap-6 glass-panel p-6 relative">
      <div className="flex items-center gap-4 relative z-10 min-w-0 max-w-full md:shrink-0">
        <div className="shrink-0 bg-[#00ff9d]/10 p-3 border border-[#00ff9d]/30 shadow-[0_0_15px_rgba(0,255,157,0.3)]">
          <Activity className="w-8 h-8 text-[#00ff9d]" />
        </div>
        <div className="min-w-0">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-wider sm:tracking-widest break-words text-[#00ff9d] uppercase" style={{ textShadow: '0 0 10px rgba(0,255,157,0.5)' }}>SYS.BudgetGate</h1>
          <p className="text-xs text-[#00ff9d]/70 font-mono tracking-widest uppercase mt-1">Soroban Resource Monitor_v2.0</p>
        </div>
      </div>

      <div className="flex items-center gap-4 text-sm w-full md:w-auto relative z-10 flex-wrap">
        <a
          href="https://budgetgate.github.io/docs/dashboard/"
          target="_blank"
          rel="noopener noreferrer"
          className="glass-button px-4 py-3 flex items-center justify-center gap-2 whitespace-nowrap"
        >
          <BookOpen className="w-4 h-4" />
          READ DOCS
        </a>

        <SourceForm onApply={onApplySource} recentSources={recentSources} onRemoveRecent={onRemoveRecent} onClearRecent={onClearRecent} />
      </div>
    </header>
  );
}

export default Header;
