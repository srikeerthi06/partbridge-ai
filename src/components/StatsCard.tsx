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
  blue: 'bg-[#0B1220] text-[#94A3B8] border-white/[0.08]',
  cyan: 'bg-[#0B1220] text-[#94A3B8] border-white/[0.08]',
  violet: 'bg-[#0B1220] text-[#94A3B8] border-white/[0.08]',
  emerald: 'bg-[#0B1220] text-[#94A3B8] border-white/[0.08]',
  amber: 'bg-[#0B1220] text-[#94A3B8] border-white/[0.08]',
  danger: 'bg-[#0B1220] text-[#FF5368] border-rose-500/25',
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
