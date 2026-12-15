import React from 'react';
import { User } from 'lucide-react';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { GlassCard } from '../components/GlassCard';
import { useAuth } from '../context/AuthContext';

export const SettingsPage: React.FC = () => {
  const { profile } = useAuth();
  return (
    <DashboardLayout title="Account Settings">
      <div><span className="text-[11px] font-mono-tech uppercase tracking-wider text-[#00D5FF]">Account information</span><h2 className="mt-0.5 text-2xl font-bold font-display text-[#F5F7FF]">Account Settings</h2></div>
      <GlassCard className="max-w-2xl space-y-4 p-6">
        <h3 className="flex items-center gap-2 text-base font-bold text-[#F5F7FF]"><User className="h-4 w-4 text-[#00D5FF]"/> Verified account profile</h3>
        <div className="space-y-3 rounded-xl border border-white/10 bg-[#0C1324] p-4 text-xs">
          <p><span className="text-[#9AA9C2]">Name:</span> {profile?.name || '—'}</p>
          <p><span className="text-[#9AA9C2]">Company:</span> {profile?.companyName || '—'}</p>
          <p><span className="text-[#9AA9C2]">Role:</span> <span className="uppercase text-[#00D5FF]">{profile?.role || '—'}</span></p>
          <p><span className="text-[#9AA9C2]">Email:</span> {profile?.email || '—'}</p>
          <p><span className="text-[#9AA9C2]">Authentication:</span> Firebase Authentication</p>
        </div>
        <p className="text-xs leading-6 text-[#9AA9C2]">Profile editing and persistent workspace preferences are not enabled in this release. No local-only save action is presented as a server update.</p>
      </GlassCard>
    </DashboardLayout>
  );
};
