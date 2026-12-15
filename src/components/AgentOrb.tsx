import React from 'react';
import { motion } from 'framer-motion';
import { AgentStatusStage } from '../types';

interface AgentOrbProps {
  status: AgentStatusStage | 'Online';
  accent?: 'blue' | 'emerald' | 'violet';
  size?: 'sm' | 'md' | 'lg';
}

const colorSchemes = {
  blue: {
    core: 'from-[#397BFF] via-[#00D5FF] to-[#875BFF]',
    ring: 'border-[#00D5FF]/40',
    glow: 'shadow-[0_0_50px_rgba(0,213,255,0.45)]',
  },
  emerald: {
    core: 'from-[#22C98A] via-[#00D5FF] to-[#397BFF]',
    ring: 'border-[#22C98A]/45',
    glow: 'shadow-[0_0_50px_rgba(34,201,138,0.4)]',
  },
  violet: {
    core: 'from-[#875BFF] via-[#397BFF] to-[#00D5FF]',
    ring: 'border-[#875BFF]/45',
    glow: 'shadow-[0_0_50px_rgba(135,91,255,0.45)]',
  },
};

const sizeMap = {
  sm: { box: 'w-16 h-16', core: 'w-9 h-9', outer: 'w-14 h-14' },
  md: { box: 'w-28 h-28', core: 'w-16 h-16', outer: 'w-24 h-24' },
  lg: { box: 'w-40 h-40', core: 'w-22 h-22', outer: 'w-36 h-36' },
};

export const AgentOrb: React.FC<AgentOrbProps> = ({
  status,
  accent = 'blue',
  size = 'lg',
}) => {
  const colors = colorSchemes[accent];
  const dims = sizeMap[size];
  const isActive = status !== 'Listening' && status !== 'Completed' && status !== 'Online';

  return (
    <div className="flex flex-col items-center justify-center">
      <div className={`relative flex items-center justify-center ${dims.box}`}>
        {/* Outer rotating orbit ring */}
        <motion.div
          animate={{ rotate: 360 }}
          transition={{ duration: isActive ? 4 : 10, repeat: Infinity, ease: 'linear' }}
          className={`absolute ${dims.box} rounded-full border border-dashed ${colors.ring}`}
        />
        {/* Inner pulse ring */}
        <motion.div
          animate={{ scale: isActive ? [1, 1.14, 1] : [1, 1.05, 1], opacity: [0.4, 0.85, 0.4] }}
          transition={{ duration: isActive ? 1.4 : 2.8, repeat: Infinity, ease: 'easeInOut' }}
          className={`absolute ${dims.outer} rounded-full border ${colors.ring}`}
        />
        {/* Core glowing orb */}
        <motion.div
          animate={{ scale: isActive ? [0.96, 1.06, 0.96] : [0.99, 1.02, 0.99] }}
          transition={{ duration: isActive ? 1.2 : 3, repeat: Infinity, ease: 'easeInOut' }}
          className={`relative ${dims.core} rounded-full bg-gradient-to-br ${colors.core} ${colors.glow} flex items-center justify-center`}
        >
          <div className="w-2/3 h-2/3 rounded-full bg-white/25 blur-[2px]" />
        </motion.div>
      </div>
      <div className="mt-3 inline-flex items-center gap-2 rounded-full border border-[#00D5FF]/30 bg-[#0C1324]/90 px-3 py-1 text-xs font-medium text-[#00D5FF]">
        <span
          className={`h-2 w-2 rounded-full ${
            isActive ? 'bg-[#00D5FF] animate-ping' : 'bg-[#22C98A]'
          }`}
        />
        <span>{status}</span>
      </div>
    </div>
  );
};
