import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ClipboardList,
  Network,
  FileText,
  ShoppingBag,
  Sparkles,
  ArrowRight,
  Bot,
} from 'lucide-react';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { StatsCard } from '../components/StatsCard';
import { GlassCard } from '../components/GlassCard';
import { useApp } from '../context/AppContext';

export const BuyerDashboard: React.FC = () => {
  const { user, enquiries, supplierAgents, quotations, orders } = useApp();
  const navigate = useNavigate();
  const [quickPrompt, setQuickPrompt] = useState('');

  const handleStartEnquiry = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = quickPrompt.trim();
    if (trimmed) {
      navigate(`/buyer/agent?q=${encodeURIComponent(trimmed)}`);
    } else {
      navigate('/buyer/agent');
    }
  };

  return (
    <DashboardLayout forcedRole="buyer" title="Buyer Overview">
      {/* Page Header */}
      <div>
        <span className="text-[11px] font-mono-tech uppercase tracking-wider text-[#00D5FF]">
          {user?.companyName || 'Apex Precision Manufacturing Ltd.'} • Buyer Workspace
        </span>
        <h2 className="text-2xl font-bold font-display text-[#F5F7FF] mt-0.5">
          Procurement Overview
        </h2>
      </div>

      {/* Top Section: Exactly Four Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatsCard
          label="Total Enquiries"
          value={enquiries.length}
          icon={ClipboardList}
          accent="blue"
          helper="Submitted spare-part requests"
        />
        <StatsCard
          label="Total Suppliers"
          value={supplierAgents.length}
          icon={Network}
          accent="cyan"
          helper="Registered industrial suppliers"
        />
        <StatsCard
          label="Total Quotations"
          value={quotations.length}
          icon={FileText}
          accent="violet"
          helper="Received supplier offers"
        />
        <StatsCard
          label="Total Orders"
          value={orders.length}
          icon={ShoppingBag}
          accent="emerald"
          helper="Procurement orders"
        />
      </div>

      {/* Bottom Section: Ask Buyer AI Agent */}
      <GlassCard
        glowColor="cyan"
        className="relative overflow-hidden p-6 sm:p-8 lg:p-10"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-24 h-64 w-64 rounded-full bg-[#00D5FF]/10 blur-3xl"
        />
        <div className="relative max-w-3xl space-y-5">
          <div className="inline-flex items-center gap-2 rounded-full border border-[#00D5FF]/30 bg-[#00D5FF]/10 px-3 py-1 text-[11px] font-mono-tech text-[#00D5FF]">
            <Bot className="w-3.5 h-3.5" />
            <span>BUYER AI ASSISTANT</span>
          </div>

          <div className="space-y-2">
            <h3 className="text-2xl sm:text-3xl font-bold font-display text-[#F5F7FF]">
              Ask Buyer AI Agent
            </h3>
            <p className="text-sm sm:text-base text-[#9AA9C2] leading-relaxed">
              Our Buyer AI Agent helps industrial procurement teams find the right spare parts
              faster. Share your part model number, upload a reference photo, and describe your
              machine specifications to prepare a structured requirement.
            </p>
          </div>

          <form
            onSubmit={handleStartEnquiry}
            className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1"
          >
            <input
              type="text"
              value={quickPrompt}
              onChange={(e) => setQuickPrompt(e.target.value)}
              placeholder="Enter model number or part name (optional)..."
              aria-label="Spare part model number or quick request"
              className="flex-1 rounded-xl border border-white/15 bg-[#0C1324] px-4 py-3 text-sm text-[#F5F7FF] placeholder-[#9AA9C2]/70 focus:border-[#00D5FF] focus:outline-none"
            />
            <button
              type="submit"
              className="glow-button inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#397BFF] to-[#00D5FF] px-6 py-3 text-sm font-semibold text-white cursor-pointer shrink-0"
            >
              <Sparkles className="w-4 h-4" />
              <span>Ask AI Agent</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>
        </div>
      </GlassCard>
    </DashboardLayout>
  );
};
