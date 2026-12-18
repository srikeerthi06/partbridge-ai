import React from 'react';
import { Moon, Sun } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';

interface ThemeToggleProps {
  compact?: boolean;
}

export const ThemeToggle: React.FC<ThemeToggleProps> = ({ compact = false }) => {
  const { theme, isDay, toggleTheme } = useTheme();

  return (
    <button
      type="button"
      onClick={toggleTheme}
      role="switch"
      aria-checked={isDay}
      aria-label={isDay ? 'Switch to Night Mode' : 'Switch to Day Mode'}
      title={isDay ? 'Night Mode' : 'Day Mode'}
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
        isDay
          ? 'border-slate-900/15 bg-white/85 text-slate-800 hover:bg-white'
          : 'border-white/15 bg-slate-900/70 text-slate-200 hover:bg-slate-800/90'
      }`}
    >
      {theme === 'night' ? (
        <>
          <Moon className="h-3.5 w-3.5 text-[#06B6D4]" />
          {!compact && <span className="hidden sm:inline">Night</span>}
        </>
      ) : (
        <>
          <Sun className="h-3.5 w-3.5 text-[#EA580C]" />
          {!compact && <span className="hidden sm:inline">Day</span>}
        </>
      )}
    </button>
  );
};
