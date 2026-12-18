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
    <div className="relative rounded-xl border border-white/[0.08] bg-[#0B1220] p-5 sm:p-7 overflow-hidden">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-center relative z-10">
        {/* Left: Buyer Agents */}
        <div className="space-y-3">
          <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[#38BDF8]">
            Requesting Agents
          </p>
          <div className="rounded-xl border border-white/[0.08] bg-[#111827] p-3.5 flex items-center gap-3">
            <div className="rounded-lg bg-[#2563EB]/15 p-2 text-[#38BDF8]">
              <Bot className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs font-semibold text-[#F8FAFC]">Buyer Agent A</p>
              <p className="text-[11px] text-[#22C98A]">Authenticated • BUY-AGT-001</p>
            </div>
          </div>
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 flex items-center gap-3">
            <div className="rounded-lg bg-rose-500/15 p-2 text-rose-400">
              <Ban className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs font-semibold text-[#F8FAFC]">External Probe</p>
              <p className="text-[11px] text-rose-400">Blocked • Prompt Injection</p>
            </div>
          </div>
        </div>

        {/* Center: Security Gateway */}
        <div className="flex flex-col items-center justify-center text-center">
          <div className="relative flex items-center justify-center">
            <motion.div
              animate={{ scale: [1, 1.06, 1], opacity: [0.35, 0.75, 0.35] }}
              transition={{ duration: 2.6, repeat: Infinity }}
              className={`absolute w-32 h-32 rounded-full border ${
                highlightMode === 'blocked'
                  ? 'border-rose-500/50'
                  : highlightMode === 'suspicious'
                  ? 'border-amber-400/50'
                  : 'border-[#38BDF8]/40'
              }`}
            />
            <div className="relative w-24 h-24 rounded-2xl border border-white/[0.12] bg-[#111827] flex flex-col items-center justify-center shadow-sm">
              <ShieldCheck className="w-8 h-8 text-[#38BDF8]" />
              <span className="mt-1 text-[10px] font-semibold tracking-wider text-[#94A3B8]">GATEWAY</span>
            </div>
          </div>
          <div className="mt-5 flex flex-wrap justify-center gap-2 text-[10px] font-medium">
            <span className="rounded-full bg-[#22C98A]/10 border border-[#22C98A]/30 px-2.5 py-0.5 text-[#22C98A]">
              Allowed
            </span>
            <span className="rounded-full bg-amber-400/10 border border-amber-400/30 px-2.5 py-0.5 text-amber-300">
              Suspicious
            </span>
            <span className="rounded-full bg-rose-500/10 border border-rose-500/30 px-2.5 py-0.5 text-rose-400">
              Blocked
            </span>
          </div>
        </div>

        {/* Right: Supplier Agents */}
        <div className="space-y-3">
          <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[#94A3B8]">
            Protected Supplier Nodes
          </p>
          <div className="rounded-xl border border-white/[0.08] bg-[#111827] p-3.5 flex items-center gap-3">
            <div className="rounded-lg bg-emerald-500/15 p-2 text-emerald-400">
              <Factory className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs font-semibold text-[#F8FAFC]">Supplier Agent B (SUP-101)</p>
              <p className="text-[11px] text-[#22C98A]">Allowed • Isolated Inventory</p>
            </div>
          </div>
          <div className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-3.5 flex items-center gap-3">
            <div className="rounded-lg bg-amber-400/15 p-2 text-amber-300">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs font-semibold text-[#F8FAFC]">Supplier Agent G (SUP-107)</p>
              <p className="text-[11px] text-amber-300">Rate Limited • Under Review</p>
            </div>
          </div>
        </div>
      </div>

      {/* Animated connection bars */}
      <div className="mt-6 grid grid-cols-3 gap-2 text-[11px] text-[#64748B]">
        <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
          <motion.div
            animate={{ x: ['-100%', '100%'] }}
            transition={{ duration: 1.8, repeat: Infinity, ease: 'linear' }}
            className="h-full w-1/2 bg-[#2563EB]"
          />
        </div>
        <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
          <motion.div
            animate={{ x: ['-100%', '100%'] }}
            transition={{ duration: 2.6, repeat: Infinity, ease: 'linear' }}
            className="h-full w-1/3 bg-[#38BDF8]"
          />
        </div>
        <div className="h-1.5 rounded-full bg-rose-500/30 flex items-center justify-center">
          <span className="h-1.5 w-full bg-rose-500/50" />
        </div>
      </div>
    </div>
  );
};
