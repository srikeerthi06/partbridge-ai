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
  blue: 'bg-[#397BFF]/15 text-[#397BFF] border-[#397BFF]/30',
  cyan: 'bg-[#00D5FF]/15 text-[#00D5FF] border-[#00D5FF]/30',
  violet: 'bg-[#875BFF]/15 text-[#875BFF] border-[#875BFF]/30',
  emerald: 'bg-[#22C98A]/15 text-[#22C98A] border-[#22C98A]/30',
  amber: 'bg-[#FFB547]/15 text-[#FFB547] border-[#FFB547]/30',
  danger: 'bg-[#FF5368]/15 text-[#FF5368] border-[#FF5368]/30',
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
    <GlassCard glowColor={accent} className="p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-[#9AA9C2]">{label}</p>
          <p className="mt-2 text-2xl sm:text-3xl font-bold font-display text-[#F5F7FF]">
            <AnimatedCounter value={value} prefix={prefix} suffix={suffix} />
          </p>
          {helper && <p className="mt-1.5 text-xs text-[#9AA9C2]">{helper}</p>}
        </div>
        <div className={`rounded-xl border p-2.5 ${iconStyles[accent]}`}>
          <Icon className="w-5 h-5" />
        </div>
      </div>
    </GlassCard>
  );
};
