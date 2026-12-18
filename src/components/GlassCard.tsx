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
  blue: 'border-white/[0.08] hover:border-white/[0.16]',
  cyan: 'border-white/[0.08] hover:border-[#38BDF8]/35',
  violet: 'border-white/[0.08] hover:border-white/[0.16]',
  emerald: 'border-white/[0.08] hover:border-emerald-500/35',
  amber: 'border-white/[0.08] hover:border-amber-400/35',
  danger: 'border-rose-500/30 hover:border-rose-500/50',
  none: 'border-white/[0.08] hover:border-white/[0.14]',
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
      className={`glass-card rounded-xl bg-[#111827] border transition-colors duration-200 shadow-sm ${glowBorders[glowColor]} ${
        onClick ? 'cursor-pointer' : ''
      } ${className}`}
    >
      {children}
    </motion.div>
  );
};
