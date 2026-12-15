import React from 'react';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { AgentChat } from '../components/AgentChat';
import { useAuth } from '../context/AuthContext';

export const SupplierAgentPage: React.FC = () => {
  const { profile } = useAuth();
  return (
    <DashboardLayout title="Supplier AI Agent">
      <div className="space-y-2">
        <span className="text-[11px] font-mono-tech uppercase tracking-wider text-[#B197FF]">Authenticated supplier workspace</span>
        <h2 className="text-2xl font-bold font-display text-[#F5F7FF]">Supplier AI Agent</h2>
        <p className="max-w-3xl text-sm leading-7 text-[#9AA9C2]">The agent request is authenticated and the server determines your supplier role. Only inventory and business data authorized for {profile?.companyName || 'this account'} may be used. Configuration changes are not offered here because persistent supplier-agent settings are not yet implemented.</p>
      </div>
      <AgentChat title="Supplier AI Sales Agent" />
    </DashboardLayout>
  );
};
