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
  blue: 'border-white/[0.09] hover:border-[#F97316]/35',
  cyan: 'border-white/[0.09] hover:border-[#06B6D4]/45',
  violet: 'border-white/[0.09] hover:border-violet-400/40',
  emerald: 'border-white/[0.09] hover:border-emerald-500/40',
  amber: 'border-white/[0.09] hover:border-[#F97316]/50',
  danger: 'border-rose-500/30 hover:border-rose-500/50',
  none: 'border-white/[0.09] hover:border-white/[0.16]',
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
    setTransform({ rotateX: -y * 5, rotateY: x * 5 });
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
      className={`glass-card rounded-2xl border transition-colors duration-200 shadow-lg ${glowBorders[glowColor]} ${
        onClick ? 'cursor-pointer' : ''
      } ${className}`}
    >
      {children}
    </motion.div>
  );
};
