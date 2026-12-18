import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useLanguage } from '../context/LanguageContext';
import { SITE_UI_STRINGS } from '../utils/siteTranslations';

export const INTRO_SESSION_KEY = 'partbridge.introCompleted.v1';

interface IntroLoaderProps {
  active: boolean;
  onPhaseChange: (phase: 'partbridge' | 'ai' | 'complete') => void;
  onComplete: () => void;
}

export const IntroLoader: React.FC<IntroLoaderProps> = ({
  active,
  onPhaseChange,
  onComplete,
}) => {
  const { language } = useLanguage();
  const t = SITE_UI_STRINGS[language] ?? SITE_UI_STRINGS['en-IN'];
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    if (!active) return;

    onPhaseChange('partbridge');
    const start = performance.now();
    const duration = 3500;
    let rafId = 0;
    let switchedToAi = false;

    const tick = (now: number) => {
      const elapsed = now - start;
      const pct = Math.min(100, (elapsed / duration) * 100);
      setProgress(pct);

      if (elapsed >= 1650 && !switchedToAi) {
        switchedToAi = true;
        onPhaseChange('ai');
      }

      if (elapsed >= duration) {
        try {
          window.sessionStorage.setItem(INTRO_SESSION_KEY, '1');
        } catch {
          // Ignore private storage errors.
        }
        onPhaseChange('complete');
        onComplete();
        return;
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [active, onComplete, onPhaseChange]);

  const handleSkip = () => {
    try {
      window.sessionStorage.setItem(INTRO_SESSION_KEY, '1');
    } catch {
      // Ignore private storage errors.
    }
    onPhaseChange('complete');
    onComplete();
  };

  return (
    <AnimatePresence>
      {active && (
        <motion.div
          role="dialog"
          aria-modal="false"
          aria-label="PARTBRIDGE AI Particle Introduction"
          initial={{ opacity: 1 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.45, ease: 'easeOut' } }}
          className="fixed inset-0 z-50 flex flex-col justify-between bg-[#080E1A]/60 backdrop-blur-[2px] p-5 sm:p-8"
        >
          {/* Top-left telemetry coordinates */}
          <div className="flex items-center justify-between gap-4">
            <p className="font-mono-tech text-xs sm:text-sm text-[#06B6D4] tracking-wide">
              {t.intro.coords}
            </p>
          </div>

          {/* Bottom Controls */}
          <div className="space-y-4">
            <p className="text-center font-display text-sm sm:text-base font-semibold tracking-wide text-slate-200">
              {t.intro.caption}
            </p>

            <div className="flex items-center justify-between gap-4">
              {/* Thin Amber Progress Bar (bottom-left) */}
              <div className="w-44 sm:w-64 h-1 rounded-full bg-white/15 overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#F97316] transition-[width] duration-75"
                  style={{ width: `${Math.round(progress)}%` }}
                />
              </div>

              {/* Crisp Skip Intro Pill Button (bottom-right) */}
              <button
                type="button"
                onClick={handleSkip}
                className="rounded-full border border-white/20 bg-slate-900/80 px-4 py-1.5 text-xs font-semibold text-white hover:border-[#F97316] hover:text-[#F97316] transition-colors cursor-pointer"
              >
                {t.intro.skip}
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
