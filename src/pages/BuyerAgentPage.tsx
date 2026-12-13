import React, { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CheckCircle2, ShieldCheck } from 'lucide-react';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { AgentOrb } from '../components/AgentOrb';
import { ChatInterface } from '../components/ChatInterface';
import { GlassCard } from '../components/GlassCard';
import { AgentStatusStage } from '../types';

const STAGES: AgentStatusStage[] = [
  'Listening',
  'Understanding',
  'Searching',
  'Contacting suppliers',
  'Comparing responses',
  'Completed',
];

export const BuyerAgentPage: React.FC = () => {
  const [params] = useSearchParams();
  const initialQuery = params.get('q') || '';
  const [status, setStatus] = useState<AgentStatusStage>('Listening');

  const currentIdx = STAGES.indexOf(status);

  return (
    <DashboardLayout forcedRole="buyer" title="Buyer AI Agent Interface">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Animated Orb & Pipeline State */}
        <div className="lg:col-span-4 space-y-5">
          <GlassCard glowColor="cyan" className="p-6 text-center">
            <p className="text-[11px] font-mono-tech uppercase tracking-wider text-[#00D5FF] mb-4">
              BUYER AI AGENT • BUY-AGT-001
            </p>
            <AgentOrb status={status} accent="blue" size="lg" />
            <p className="mt-4 text-xs text-[#9AA9C2] leading-relaxed">
              Understands industrial part numbers, dispatches authenticated RFQs through the
              Security Gateway, and compares supplier responses.
            </p>
          </GlassCard>

          <GlassCard className="p-5">
            <h3 className="text-xs font-mono-tech uppercase tracking-wider text-[#9AA9C2] mb-3">
              Autonomous Pipeline Stage
            </h3>
            <div className="space-y-2">
              {STAGES.map((stage, idx) => {
                const active = stage === status;
                const passed = idx < currentIdx || status === 'Completed';
                return (
                  <div
                    key={stage}
                    className={`flex items-center justify-between rounded-xl px-3 py-2 text-xs border transition-all ${
                      active
                        ? 'border-[#00D5FF]/50 bg-[#00D5FF]/15 text-[#F5F7FF] font-semibold'
                        : passed
                        ? 'border-[#22C98A]/30 bg-[#22C98A]/10 text-[#22C98A]'
                        : 'border-white/5 bg-[#0C1324]/60 text-[#9AA9C2]'
                    }`}
                  >
                    <span>{stage}</span>
                    {passed && <CheckCircle2 className="w-3.5 h-3.5 text-[#22C98A]" />}
                  </div>
                );
              })}
            </div>
            <div className="mt-4 rounded-xl border border-[#22C98A]/25 bg-[#22C98A]/10 p-3 flex items-center gap-2 text-[11px] text-[#22C98A]">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>All supplier queries validated by Security Gateway</span>
            </div>
          </GlassCard>
        </div>

        {/* Right: Chat Interface */}
        <div className="lg:col-span-8">
          <ChatInterface initialQuery={initialQuery} onStatusChange={setStatus} />
        </div>
      </div>
    </DashboardLayout>
  );
};
