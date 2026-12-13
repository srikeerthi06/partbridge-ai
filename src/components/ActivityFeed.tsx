import React from 'react';
import { Bot, ShieldCheck, Cpu } from 'lucide-react';
import { ActivityItem } from '../types';
import { GlassCard } from './GlassCard';

interface ActivityFeedProps {
  activities: ActivityItem[];
  title?: string;
  limit?: number;
}

export const ActivityFeed: React.FC<ActivityFeedProps> = ({
  activities,
  title = 'Agent Activity Feed',
  limit = 6,
}) => {
  const items = activities.slice(0, limit);

  const actorBadge = (actor: ActivityItem['actor']) => {
    if (actor === 'Security Gateway') {
      return {
        icon: ShieldCheck,
        cls: 'text-[#22C98A] bg-[#22C98A]/10 border-[#22C98A]/30',
      };
    }
    if (actor === 'Supplier AI') {
      return {
        icon: Cpu,
        cls: 'text-[#875BFF] bg-[#875BFF]/10 border-[#875BFF]/30',
      };
    }
    return {
      icon: Bot,
      cls: 'text-[#00D5FF] bg-[#00D5FF]/10 border-[#00D5FF]/30',
    };
  };

  return (
    <GlassCard className="p-5">
      <div className="flex items-center justify-between gap-2 mb-4">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-[#22C98A] animate-pulse" />
          <h3 className="text-sm font-semibold text-[#F5F7FF]">{title}</h3>
        </div>
        <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-[10px] font-mono-tech uppercase tracking-wider text-[#9AA9C2]">
          Simulated Demo Activity
        </span>
      </div>
      <div className="space-y-3">
        {items.map((act) => {
          const badge = actorBadge(act.actor);
          const Icon = badge.icon;
          return (
            <div
              key={act.id}
              className="flex items-start gap-3 rounded-xl border border-white/5 bg-[#0C1324]/70 p-3 transition-colors hover:border-[#397BFF]/25"
            >
              <div className={`mt-0.5 rounded-lg border p-1.5 ${badge.cls}`}>
                <Icon className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#F5F7FF]">{act.actor}</span>
                  <span className="text-[11px] font-mono-tech text-[#9AA9C2]">{act.timestamp}</span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[#9AA9C2]">{act.message}</p>
              </div>
            </div>
          );
        })}
      </div>
    </GlassCard>
  );
};
