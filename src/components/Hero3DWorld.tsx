import React, { Suspense, lazy } from 'react';
import type { ThemeMode } from '../context/ThemeContext';

const LazyIndustrialScrollStory3D = lazy(() =>
  import('./three/IndustrialScrollStory3D').then((m) => ({
    default: m.IndustrialScrollStory3D,
  })),
);

interface Hero3DWorldProps {
  scrollProgress: number;
  activeStage: number;
  theme: ThemeMode;
  introPhase: 'partbridge' | 'ai' | 'complete';
}

export const Hero3DWorld: React.FC<Hero3DWorldProps> = ({
  scrollProgress,
  activeStage,
  theme,
  introPhase,
}) => {
  const isDay = theme === 'day';

  return (
    <div
      aria-hidden="true"
      className={`fixed inset-0 z-0 pointer-events-none transition-colors duration-500 ${
        isDay ? 'bg-[#E2E8F0]' : 'bg-[#080E1A]'
      }`}
    >
      <Suspense
        fallback={
          <div
            className={`absolute inset-0 ${
              isDay
                ? 'bg-[radial-gradient(ellipse_at_65%_25%,rgba(234,88,12,0.12),transparent_50%),#E2E8F0]'
                : 'bg-[radial-gradient(ellipse_at_65%_25%,rgba(6,182,212,0.12),transparent_50%),#080E1A]'
            }`}
          />
        }
      >
        <LazyIndustrialScrollStory3D
          scrollProgress={scrollProgress}
          activeStage={activeStage}
          theme={theme}
          introPhase={introPhase}
        />
      </Suspense>
    </div>
  );
};
