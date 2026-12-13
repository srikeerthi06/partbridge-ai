import React from 'react';
import { motion } from 'framer-motion';
import { Bot, ShieldCheck, Factory, AlertTriangle, Ban } from 'lucide-react';

interface SecurityGatewayVisualProps {
  highlightMode?: 'normal' | 'blocked' | 'suspicious';
}

export const SecurityGatewayVisual: React.FC<SecurityGatewayVisualProps> = ({
  highlightMode = 'normal',
}) => {
  return (
    <div className="relative rounded-2xl border border-[#397BFF]/20 bg-[#080E1D]/90 p-5 sm:p-7 overflow-hidden">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-center relative z-10">
        {/* Left: Buyer Agents */}
        <div className="space-y-3">
          <p className="text-[11px] font-mono-tech uppercase tracking-wider text-[#00D5FF]">
            Requesting Agents
          </p>
          <div className="rounded-xl border border-[#397BFF]/35 bg-[#111B30]/90 p-3.5 flex items-center gap-3">
            <div className="rounded-lg bg-[#397BFF]/20 p-2 text-[#00D5FF]">
              <Bot className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs font-semibold text-[#F5F7FF]">Buyer Agent A</p>
              <p className="text-[11px] text-[#22C98A]">Authenticated • BUY-AGT-001</p>
            </div>
          </div>
          <div className="rounded-xl border border-[#FF5368]/40 bg-[#FF5368]/10 p-3.5 flex items-center gap-3">
            <div className="rounded-lg bg-[#FF5368]/20 p-2 text-[#FF5368]">
              <Ban className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs font-semibold text-[#F5F7FF]">External Probe</p>
              <p className="text-[11px] text-[#FF5368]">Blocked • Prompt Injection</p>
            </div>
          </div>
        </div>

        {/* Center: Security Gateway */}
        <div className="flex flex-col items-center justify-center text-center">
          <div className="relative flex items-center justify-center">
            <motion.div
              animate={{ scale: [1, 1.08, 1], opacity: [0.45, 0.9, 0.45] }}
              transition={{ duration: 2.4, repeat: Infinity }}
              className={`absolute w-32 h-32 rounded-full border-2 ${
                highlightMode === 'blocked'
                  ? 'border-[#FF5368]/60'
                  : highlightMode === 'suspicious'
                  ? 'border-[#FFB547]/60'
                  : 'border-[#22C98A]/50'
              }`}
            />
            <div className="relative w-24 h-24 rounded-2xl border border-[#00D5FF]/50 bg-gradient-to-br from-[#111B30] to-[#0C1324] flex flex-col items-center justify-center shadow-[0_0_35px_rgba(0,213,255,0.25)]">
              <ShieldCheck className="w-8 h-8 text-[#22C98A]" />
              <span className="mt-1 text-[10px] font-mono-tech text-[#00D5FF]">GATEWAY</span>
            </div>
          </div>
          <div className="mt-5 flex flex-wrap justify-center gap-2 text-[10px] font-mono-tech">
            <span className="rounded-full bg-[#22C98A]/15 border border-[#22C98A]/40 px-2.5 py-0.5 text-[#22C98A]">
              ● Allowed
            </span>
            <span className="rounded-full bg-[#FFB547]/15 border border-[#FFB547]/40 px-2.5 py-0.5 text-[#FFB547]">
              ● Suspicious
            </span>
            <span className="rounded-full bg-[#FF5368]/15 border border-[#FF5368]/40 px-2.5 py-0.5 text-[#FF5368]">
              ● Blocked
            </span>
          </div>
        </div>

        {/* Right: Supplier Agents */}
        <div className="space-y-3">
          <p className="text-[11px] font-mono-tech uppercase tracking-wider text-[#875BFF]">
            Protected Supplier Nodes
          </p>
          <div className="rounded-xl border border-[#22C98A]/35 bg-[#111B30]/90 p-3.5 flex items-center gap-3">
            <div className="rounded-lg bg-[#22C98A]/15 p-2 text-[#22C98A]">
              <Factory className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs font-semibold text-[#F5F7FF]">Supplier Agent B (SUP-101)</p>
              <p className="text-[11px] text-[#22C98A]">Allowed • Isolated Inventory</p>
            </div>
          </div>
          <div className="rounded-xl border border-[#FFB547]/40 bg-[#FFB547]/10 p-3.5 flex items-center gap-3">
            <div className="rounded-lg bg-[#FFB547]/20 p-2 text-[#FFB547]">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs font-semibold text-[#F5F7FF]">Supplier Agent G (SUP-107)</p>
              <p className="text-[11px] text-[#FFB547]">Rate Limited • Under Review</p>
            </div>
          </div>
        </div>
      </div>

      {/* Animated connection bars */}
      <div className="mt-6 grid grid-cols-3 gap-2 text-[11px] font-mono-tech text-[#9AA9C2]">
        <div className="h-1.5 rounded-full bg-[#22C98A]/30 overflow-hidden">
          <motion.div
            animate={{ x: ['-100%', '100%'] }}
            transition={{ duration: 1.8, repeat: Infinity, ease: 'linear' }}
            className="h-full w-1/2 bg-[#22C98A]"
          />
        </div>
        <div className="h-1.5 rounded-full bg-[#FFB547]/30 overflow-hidden">
          <motion.div
            animate={{ x: ['-100%', '100%'] }}
            transition={{ duration: 2.6, repeat: Infinity, ease: 'linear' }}
            className="h-full w-1/3 bg-[#FFB547]"
          />
        </div>
        <div className="h-1.5 rounded-full bg-[#FF5368]/40 flex items-center justify-center">
          <span className="h-1.5 w-full bg-[#FF5368]/70" />
        </div>
      </div>
    </div>
  );
};
