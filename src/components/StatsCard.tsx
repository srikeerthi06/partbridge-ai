import React from 'react';
import { LucideIcon } from 'lucide-react';
import { GlassCard } from './GlassCard';
import { AnimatedCounter } from './AnimatedCounter';

interface StatsCardProps {
  label: string;
  value: number;
  suffix?: string;
  prefix?: string;
  icon: LucideIcon;
  accent?: 'blue' | 'cyan' | 'violet' | 'emerald' | 'amber' | 'danger';
  helper?: string;
}

const iconStyles = {
  blue: 'bg-[#F97316]/15 text-[#F97316] border-[#F97316]/30',
  cyan: 'bg-[#06B6D4]/15 text-[#06B6D4] border-[#06B6D4]/30',
  violet: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
  emerald: 'bg-[#22C98A]/15 text-[#22C98A] border-[#22C98A]/30',
  amber: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
  danger: 'bg-rose-500/15 text-[#FF5368] border-rose-500/30',
};

export const StatsCard: React.FC<StatsCardProps> = ({
  label,
  value,
  suffix = '',
  prefix = '',
  icon: Icon,
  accent = 'blue',
  helper,
}) => {
  return (
    <GlassCard glowColor="none" className="h-full p-5 flex flex-col justify-between">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#64748B]">{label}</p>
          <p className="mt-2.5 text-2xl sm:text-3xl font-bold font-display text-[#F8FAFC] tabular-nums">
            <AnimatedCounter value={value} prefix={prefix} suffix={suffix} />
          </p>
          {helper && <p className="mt-1.5 text-xs text-[#94A3B8]">{helper}</p>}
        </div>
        <div className={`rounded-lg border p-2.5 shrink-0 ${iconStyles[accent]}`}>
          <Icon className="w-4 h-4" />
        </div>
      </div>
    </GlassCard>
  );
};
