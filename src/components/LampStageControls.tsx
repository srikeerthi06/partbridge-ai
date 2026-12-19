import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Globe, LampCeiling } from 'lucide-react';
import { ThemeToggle } from './ThemeToggle';
import { useLanguage } from '../context/LanguageContext';
import { AppLanguage, LANGUAGE_OPTIONS } from '../utils/languages';

export type LampAccentKey = 'amber' | 'cyan' | 'violet';

export const LAMP_ACCENT_STYLES: Record<
  LampAccentKey,
  {
    name: string;
    css: string;
    rgb: string;
    gradient: string;
    pillClass: string;
  }
> = {
  amber: {
    name: 'Industrial Amber',
    css: '#F97316',
    rgb: '249, 115, 22',
    gradient: 'linear-gradient(90deg, #F97316, #EA580C)',
    pillClass: 'border-amber-500/35 bg-amber-500/10 text-amber-400 hover:bg-amber-500/20',
  },
  cyan: {
    name: 'Electric Cyan',
    css: '#06B6D4',
    rgb: '6, 182, 212',
    gradient: 'linear-gradient(90deg, #06B6D4, #0284C7)',
    pillClass: 'border-cyan-500/35 bg-cyan-500/10 text-cyan-400 hover:bg-cyan-500/20',
  },
  violet: {
    name: 'Neon Violet',
    css: '#8B5CF6',
    rgb: '139, 92, 246',
    gradient: 'linear-gradient(90deg, #8B5CF6, #6366F1)',
    pillClass: 'border-violet-500/35 bg-violet-500/10 text-violet-400 hover:bg-violet-500/20',
  },
};

export function emitLampControl(action: 'toggle' | 'color', color?: LampAccentKey) {
  window.dispatchEvent(new CustomEvent('pb-lamp-control', { detail: { action, color } }));
}

export const AuthTopBar: React.FC = () => {
  const { language, savingLanguage, setLanguage } = useLanguage();
  return (
    <div className="fixed top-4 inset-x-4 z-30 mx-auto flex max-w-6xl items-center justify-between pointer-events-none">
      <Link
        to="/"
        className="pb-ref-glass pointer-events-auto inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold text-slate-200 hover:border-[#F97316] transition"
      >
        <ArrowLeft className="w-3.5 h-3.5" />
        <span>Home</span>
      </Link>
      <div className="pointer-events-auto flex items-center gap-2">
        <div
          className="pb-ref-glass flex items-center gap-1.5 rounded-full px-2.5 py-1.5"
          title="Select language"
        >
          <Globe className="h-3.5 w-3.5 text-[#06B6D4]" />
          <select
            aria-label="Application language"
            value={language}
            disabled={savingLanguage}
            onChange={(e) => void setLanguage(e.target.value as AppLanguage)}
            className="bg-transparent text-xs font-medium text-slate-200 outline-none cursor-pointer"
          >
            {LANGUAGE_OPTIONS.map((opt) => (
              <option key={opt.code} value={opt.code} className="bg-[#0B1220] text-[#F8FAFC]">
                {opt.nativeLabel}
              </option>
            ))}
          </select>
        </div>
        <ThemeToggle />
      </div>
    </div>
  );
};

interface LampStageControlsProps {
  lampOn: boolean;
  lampColor: LampAccentKey;
  onToggleLamp: () => void;
  onSelectColor: (color: LampAccentKey) => void;
}

export const LampStageControls: React.FC<LampStageControlsProps> = ({
  lampOn,
  lampColor,
  onToggleLamp,
  onSelectColor,
}) => {
  const { t } = useLanguage();
  const active = LAMP_ACCENT_STYLES[lampColor];
  return (
    <div className="relative flex flex-col items-center justify-end min-h-[260px] sm:min-h-[380px] lg:min-h-[460px] py-4">
      <button
        type="button"
        onClick={onToggleLamp}
        aria-label="Pull 3D Workshop Lamp Cord"
        className="group absolute inset-x-6 top-0 bottom-24 rounded-3xl cursor-pointer focus:outline-none"
      >
        <span className="sr-only">{t('auth.lampHint', 'Pull 3D Lamp Cord')}</span>
      </button>

      <div className="pb-ref-glass relative z-10 flex flex-col items-center gap-3 rounded-2xl px-5 py-3.5 shadow-2xl">
        <button
          type="button"
          onClick={onToggleLamp}
          className="inline-flex items-center gap-2 rounded-full border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 px-4 py-1.5 font-mono-tech text-xs font-bold text-[#F97316] transition cursor-pointer"
        >
          <LampCeiling className="w-3.5 h-3.5" />
          <span>{lampOn ? `${active.name}` : t('auth.lampHint', 'Pull lamp cord to turn on light')}</span>
        </button>

        <div className="flex flex-wrap justify-center items-center gap-2">
          {(Object.keys(LAMP_ACCENT_STYLES) as LampAccentKey[]).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => onSelectColor(key)}
              className={`rounded-full border px-3 py-1 text-[11px] font-semibold transition cursor-pointer ${
                LAMP_ACCENT_STYLES[key].pillClass
              } ${lampColor === key ? 'ring-1 ring-white/40' : ''}`}
            >
              {LAMP_ACCENT_STYLES[key].name}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
