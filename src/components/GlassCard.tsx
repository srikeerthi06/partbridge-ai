import React, { useRef, useState } from 'react';
import { motion } from 'framer-motion';

interface GlassCardProps {
  children: React.ReactNode;
  className?: string;
  tilt?: boolean;
  glowColor?: 'blue' | 'cyan' | 'violet' | 'emerald' | 'amber' | 'danger' | 'none';
  onClick?: () => void;
}

const glowBorders: Record<NonNullable<GlassCardProps['glowColor']>, string> = {
  blue: 'border-[#397BFF]/25 hover:border-[#397BFF]/55',
  cyan: 'border-[#00D5FF]/25 hover:border-[#00D5FF]/55',
  violet: 'border-[#875BFF]/25 hover:border-[#875BFF]/55',
  emerald: 'border-[#22C98A]/25 hover:border-[#22C98A]/55',
  amber: 'border-[#FFB547]/25 hover:border-[#FFB547]/55',
  danger: 'border-[#FF5368]/30 hover:border-[#FF5368]/60',
  none: 'border-white/10 hover:border-white/20',
};

export const GlassCard: React.FC<GlassCardProps> = ({
  children,
  className = '',
  tilt = false,
  glowColor = 'blue',
  onClick,
}) => {
  const cardRef = useRef<HTMLDivElement>(null);
  const [transform, setTransform] = useState({ rotateX: 0, rotateY: 0 });

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!tilt || !cardRef.current) return;
    const rect = cardRef.current.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width - 0.5;
    const y = (e.clientY - rect.top) / rect.height - 0.5;
    setTransform({ rotateX: -y * 7, rotateY: x * 7 });
  };

  const handleMouseLeave = () => {
    if (tilt) setTransform({ rotateX: 0, rotateY: 0 });
  };

  return (
    <motion.div
      ref={cardRef}
      onClick={onClick}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      animate={tilt ? { rotateX: transform.rotateX, rotateY: transform.rotateY } : undefined}
      transition={{ type: 'spring', stiffness: 260, damping: 24 }}
      style={tilt ? { transformPerspective: 900 } : undefined}
      className={`rounded-2xl bg-[#111B30]/75 backdrop-blur-xl border transition-colors duration-300 shadow-[0_12px_36px_-14px_rgba(0,0,0,0.65)] ${glowBorders[glowColor]} ${
        onClick ? 'cursor-pointer' : ''
      } ${className}`}
    >
      {children}
    </motion.div>
  );
};
