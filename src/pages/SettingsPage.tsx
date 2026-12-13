import React, { useState } from 'react';
import { RotateCcw, CheckCircle2, Sparkles, User } from 'lucide-react';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { GlassCard } from '../components/GlassCard';
import { useApp } from '../context/AppContext';

export const SettingsPage: React.FC = () => {
  const { user, reducedMotionOverride, setReducedMotionOverride, resetDemoState, switchDemoRole } =
    useApp();
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const notify = (m: string) => {
    setSavedMsg(m);
    setTimeout(() => setSavedMsg(null), 3000);
  };

  return (
    <DashboardLayout
      forcedRole={user?.role === 'supplier' ? 'supplier' : 'buyer'}
      title="Workspace & Demo Settings"
    >
      {savedMsg && (
        <div className="rounded-xl border border-[#22C98A]/40 bg-[#22C98A]/15 px-4 py-3 text-xs font-medium text-[#22C98A] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{savedMsg}</span>
        </div>
      )}

      <div>
        <span className="text-[11px] font-mono-tech uppercase tracking-wider text-[#00D5FF]">
          Preferences & Accessibility
        </span>
        <h2 className="text-2xl font-bold font-display text-[#F5F7FF] mt-0.5">
          Platform Settings
        </h2>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <GlassCard className="p-6 space-y-4">
          <h3 className="text-base font-bold font-display text-[#F5F7FF] flex items-center gap-2">
            <User className="w-4 h-4 text-[#00D5FF]" />
            Active Demo Profile
          </h3>
          <div className="rounded-xl border border-white/10 bg-[#0C1324] p-4 text-xs space-y-2">
            <p>
              <span className="text-[#9AA9C2]">Name:</span> {user?.name || 'Demo Operator'}
            </p>
            <p>
              <span className="text-[#9AA9C2]">Company:</span>{' '}
              {user?.companyName || 'Apex Precision Manufacturing Ltd.'}
            </p>
            <p>
              <span className="text-[#9AA9C2]">Role:</span>{' '}
              <span className="uppercase font-mono-tech text-[#00D5FF]">
                {user?.role || 'buyer'}
              </span>
            </p>
            <p>
              <span className="text-[#9AA9C2]">Auth Mode:</span> Simulated Frontend Session
            </p>
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => {
                switchDemoRole('buyer');
                notify('Switched active demo profile to Buyer.');
              }}
              className="rounded-xl border border-[#397BFF]/40 bg-[#397BFF]/15 px-4 py-2 text-xs font-semibold text-[#F5F7FF] cursor-pointer"
            >
              Switch to Buyer Demo
            </button>
            <button
              onClick={() => {
                switchDemoRole('supplier');
                notify('Switched active demo profile to Supplier.');
              }}
              className="rounded-xl border border-[#875BFF]/40 bg-[#875BFF]/15 px-4 py-2 text-xs font-semibold text-[#F5F7FF] cursor-pointer"
            >
              Switch to Supplier Demo
            </button>
          </div>
        </GlassCard>

        <GlassCard className="p-6 space-y-5">
          <h3 className="text-base font-bold font-display text-[#F5F7FF] flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#22C98A]" />
            Motion & Demo Data Controls
          </h3>

          <label className="flex items-center justify-between rounded-xl border border-white/10 bg-[#0C1324] p-4 cursor-pointer">
            <div>
              <p className="text-xs font-semibold text-[#F5F7FF]">Reduced Motion Mode</p>
              <p className="text-[11px] text-[#9AA9C2] mt-0.5">
                Minimizes background grid movement, 3D animations, and transitions.
              </p>
            </div>
            <input
              type="checkbox"
              checked={reducedMotionOverride}
              onChange={(e) => {
                setReducedMotionOverride(e.target.checked);
                notify(`Reduced motion ${e.target.checked ? 'enabled' : 'disabled'}.`);
              }}
              className="h-4 w-4 accent-[#00D5FF]"
            />
          </label>

          <div className="rounded-xl border border-[#FF5368]/30 bg-[#FF5368]/10 p-4 flex items-center justify-between gap-4">
            <div>
              <p className="text-xs font-semibold text-[#F5F7FF]">Reset Demo Environment</p>
              <p className="text-[11px] text-[#9AA9C2] mt-0.5">
                Restores default sample inventory, enquiries, quotations, and security logs.
              </p>
            </div>
            <button
              onClick={() => {
                resetDemoState();
                notify('Demo data restored to initial defaults.');
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#FF5368] px-3.5 py-2 text-xs font-semibold text-white shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Data
            </button>
          </div>
        </GlassCard>
      </div>
    </DashboardLayout>
  );
};
