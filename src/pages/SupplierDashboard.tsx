import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Package,
  Boxes,
  Inbox,
  Bot,
  AlertTriangle,
  Sliders,
  CheckCircle2,
  ArrowUpRight,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { StatsCard } from '../components/StatsCard';
import { GlassCard } from '../components/GlassCard';
import { AgentOrb } from '../components/AgentOrb';
import { InventoryTable } from '../components/InventoryTable';
import { EnquiryCard } from '../components/EnquiryCard';
import { ActivityFeed } from '../components/ActivityFeed';
import { Modal } from '../components/Modal';
import { useApp } from '../context/AppContext';
import { PROCUREMENT_ANALYTICS_DATA } from '../data/demoData';
import { EnquiryItem } from '../types';

export const SupplierDashboard: React.FC = () => {
  const {
    user,
    inventory,
    enquiries,
    activities,
    agentConfig,
    approveIncomingEnquiry,
    escalateEnquiryToHuman,
  } = useApp();

  const [selectedEnquiry, setSelectedEnquiry] = useState<EnquiryItem | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const totalUnits = inventory.reduce((sum, i) => sum + i.availableQuantity, 0);
  const escalatedCount = enquiries.filter((e) => e.status === 'Escalated to Human').length;
  const autoHandledCount = enquiries.length * 3 + 12;

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3200);
  };

  return (
    <DashboardLayout forcedRole="supplier" title="Supplier AI Command Center">
      {toast && (
        <div className="rounded-xl border border-[#22C98A]/40 bg-[#22C98A]/15 px-4 py-3 text-xs font-medium text-[#22C98A] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="text-[11px] font-mono-tech uppercase tracking-wider text-[#B197FF]">
            {user?.companyName || 'Bharat Industrial Bearings & Drives'} • Demo Mode
          </span>
          <h2 className="text-2xl font-bold font-display text-[#F5F7FF] mt-0.5">
            Supplier Operations & AI Sales Agent
          </h2>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <Link
            to="/supplier/inventory"
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-xs font-semibold text-[#F5F7FF] hover:bg-white/10"
          >
            <Package className="w-4 h-4 text-[#00D5FF]" />
            Manage Inventory
          </Link>
          <Link
            to="/supplier/agent"
            className="glow-button inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#875BFF] to-[#397BFF] px-4 py-2 text-xs font-semibold text-white"
          >
            <Sliders className="w-4 h-4" />
            Configure AI Agent
            <ArrowUpRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </div>

      {/* 5 Supplier KPI Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <StatsCard label="Total Products" value={inventory.length} icon={Package} accent="blue" />
        <StatsCard label="Available Stock" value={totalUnits} icon={Boxes} accent="cyan" />
        <StatsCard label="Incoming Enquiries" value={enquiries.length} icon={Inbox} accent="violet" />
        <StatsCard label="Automated Responses" value={autoHandledCount} icon={Bot} accent="emerald" />
        <StatsCard label="Human Escalations" value={escalatedCount} icon={AlertTriangle} accent="amber" />
      </div>

      {/* A. SUPPLIER AI AGENT STATUS + Analytics */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <GlassCard glowColor="emerald" className="lg:col-span-7 p-6">
          <div className="flex flex-col sm:flex-row items-center gap-6">
            <div className="shrink-0">
              <AgentOrb status="Online" accent="emerald" size="md" />
            </div>
            <div className="flex-1 w-full">
              <div className="inline-flex items-center gap-2 rounded-full border border-[#22C98A]/35 bg-[#22C98A]/10 px-3 py-1 text-[11px] font-mono-tech text-[#22C98A]">
                <span className="h-2 w-2 rounded-full bg-[#22C98A] animate-pulse" />
                YOUR AI SALES AGENT IS ONLINE
              </div>
              <h3 className="mt-2.5 text-xl font-bold font-display text-[#F5F7FF]">
                {agentConfig.agentName}
              </h3>
              <p className="text-xs text-[#9AA9C2] mt-0.5">{agentConfig.businessIdentity}</p>

              <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-xl border border-white/10 bg-[#0C1324]/80 p-3 text-xs">
                <div>
                  <span className="text-[10px] text-[#9AA9C2] block">Agent ID</span>
                  <span className="font-mono-tech text-[#00D5FF]">SUP-AGT-101</span>
                </div>
                <div>
                  <span className="text-[10px] text-[#9AA9C2] block">Enquiries Handled</span>
                  <span className="font-bold text-[#F5F7FF]">{autoHandledCount}</span>
                </div>
                <div>
                  <span className="text-[10px] text-[#9AA9C2] block">Auto Response Rate</span>
                  <span className="font-bold text-[#22C98A]">92% (Demo)</span>
                </div>
                <div>
                  <span className="text-[10px] text-[#9AA9C2] block">Escalation Count</span>
                  <span className="font-bold text-[#FFB547]">{escalatedCount}</span>
                </div>
              </div>
            </div>
          </div>
        </GlassCard>

        <GlassCard className="lg:col-span-5 p-5">
          <h3 className="text-sm font-bold font-display text-[#F5F7FF] mb-1">
            Automated vs Escalated Enquiries
          </h3>
          <p className="text-xs text-[#9AA9C2] mb-3">Simulated weekly agent handling mix</p>
          <div className="h-44 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={PROCUREMENT_ANALYTICS_DATA}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                <XAxis dataKey="day" stroke="#9AA9C2" fontSize={11} />
                <YAxis stroke="#9AA9C2" fontSize={11} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0C1324',
                    borderColor: 'rgba(135,91,255,0.4)',
                    borderRadius: '12px',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="autoResponses" name="Auto Replied" fill="#22C98A" radius={[4, 4, 0, 0]} />
                <Bar dataKey="escalations" name="Human Escalated" fill="#FFB547" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </GlassCard>
      </div>

      {/* C. INCOMING ENQUIRIES + D. AGENT ACTIVITY FEED */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold font-display text-[#F5F7FF]">
              Incoming Buyer Agent Enquiries
            </h3>
            <Link to="/supplier/enquiries" className="text-xs text-[#00D5FF] hover:underline">
              Manage all
            </Link>
          </div>
          <div className="grid grid-cols-1 gap-3.5">
            {enquiries.slice(0, 3).map((enq) => (
              <EnquiryCard
                key={enq.id}
                enquiry={enq}
                mode="supplier"
                onView={setSelectedEnquiry}
                onApprove={(id) => {
                  approveIncomingEnquiry(id);
                  notify(`Approved automated demo response for ${id}.`);
                }}
                onEscalate={(id) => {
                  escalateEnquiryToHuman(id);
                  notify(`Escalated ${id} to human sales team for special review.`);
                }}
              />
            ))}
          </div>
        </div>

        <div className="lg:col-span-5">
          <ActivityFeed
            activities={activities}
            title="Supplier Agent Activity Feed"
            limit={6}
          />
        </div>
      </div>

      {/* B. INVENTORY SUMMARY */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold font-display text-[#F5F7FF]">Inventory Summary</h3>
            <p className="text-xs text-[#9AA9C2]">
              Isolated supplier demo snapshot accessed by {agentConfig.agentName}
            </p>
          </div>
          <Link to="/supplier/inventory" className="text-xs text-[#00D5FF] hover:underline">
            Full Inventory CRUD →
          </Link>
        </div>
        <InventoryTable items={inventory.slice(0, 5)} compact />
      </div>

      <Modal
        isOpen={Boolean(selectedEnquiry)}
        onClose={() => setSelectedEnquiry(null)}
        title={`Enquiry ${selectedEnquiry?.id || ''}`}
        subtitle={selectedEnquiry?.buyerCompany}
      >
        {selectedEnquiry && (
          <div className="space-y-3 text-xs">
            <p className="text-[#F5F7FF] font-semibold text-sm">{selectedEnquiry.partQuery}</p>
            <div className="rounded-xl border border-white/10 bg-[#070B16] p-3.5 space-y-1.5">
              <p>
                <span className="text-[#9AA9C2]">Part Number:</span>{' '}
                <span className="font-mono-tech text-[#00D5FF]">{selectedEnquiry.partNumber}</span>
              </p>
              <p>
                <span className="text-[#9AA9C2]">Requested Quantity:</span>{' '}
                {selectedEnquiry.quantity} units
              </p>
              <p>
                <span className="text-[#9AA9C2]">Specifications:</span>{' '}
                {selectedEnquiry.specifications}
              </p>
              <p>
                <span className="text-[#9AA9C2]">Current Status:</span> {selectedEnquiry.status}
              </p>
            </div>
          </div>
        )}
      </Modal>
    </DashboardLayout>
  );
};
