import React, { useEffect, useState } from 'react';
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
import { useAuth } from '../context/AuthContext';
import { listMyEnquiries, listTenantRecords } from '../firebase/functions';

export const BuyerDashboard: React.FC = () => {
  const { profile } = useAuth();
  const navigate = useNavigate();
  const [quickPrompt, setQuickPrompt] = useState('');
  const [metrics, setMetrics] = useState({ enquiries: 0, suppliers: 0, quotations: 0, orders: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError('');
      try {
        const [enquiryResult, quotationResult, orderResult] = await Promise.all([
          listMyEnquiries({ limit: 50 }),
          listTenantRecords({ kind: 'quotations', limit: 50 }),
          listTenantRecords({ kind: 'orders', limit: 50 }),
        ]);
        if (cancelled) return;
        const supplierNames = new Set(
          quotationResult.records
            .map((record) => record.supplierCompanyName)
            .filter((name): name is string => typeof name === 'string' && name.length > 0),
        );
        setMetrics({
          enquiries: enquiryResult.records.length,
          suppliers: supplierNames.size,
          quotations: quotationResult.records.filter((record) => record.status === 'issued').length,
          orders: orderResult.records.length,
        });
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to load buyer workspace records.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => { cancelled = true; };
  }, []);

  const handleStartEnquiry = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = quickPrompt.trim();
    navigate(trimmed ? `/buyer/agent?q=${encodeURIComponent(trimmed)}` : '/buyer/agent');
  };

  return (
    <DashboardLayout title="Buyer Overview">
      <div>
        <span className="text-[11px] font-mono-tech uppercase tracking-wider text-[#00D5FF]">
          {profile?.companyName || 'Buyer Workspace'} • AUTHENTICATED BUYER
        </span>
        <h2 className="text-2xl font-bold font-display text-[#F5F7FF] mt-0.5">Procurement Overview</h2>
      </div>

      {error && <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">{error}</div>}
      {loading && <p className="text-xs text-[#9AA9C2]">Loading your live Firebase records…</p>}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatsCard label="Total Enquiries" value={metrics.enquiries} icon={ClipboardList} accent="blue" helper="Your submitted requirements" />
        <StatsCard label="Suppliers Contacted" value={metrics.suppliers} icon={Network} accent="cyan" helper="Suppliers with an RFQ record" />
        <StatsCard label="Issued Quotations" value={metrics.quotations} icon={FileText} accent="violet" helper="Supplier-confirmed offers" />
        <StatsCard label="Orders" value={metrics.orders} icon={ShoppingBag} accent="emerald" helper="Purchase order requests" />
      </div>

      <GlassCard glowColor="cyan" className="relative overflow-hidden p-6 sm:p-8 lg:p-10">
        <div aria-hidden="true" className="pointer-events-none absolute -top-24 -right-24 h-64 w-64 rounded-full bg-[#00D5FF]/10 blur-3xl" />
        <div className="relative max-w-3xl space-y-5">
          <div className="inline-flex items-center gap-2 rounded-full border border-[#00D5FF]/30 bg-[#00D5FF]/10 px-3 py-1 text-[11px] font-mono-tech text-[#00D5FF]"><Bot className="w-3.5 h-3.5"/><span>BUYER AI ASSISTANT</span></div>
          <div className="space-y-2">
            <h3 className="text-2xl sm:text-3xl font-bold font-display text-[#F5F7FF]">Ask Buyer AI Agent</h3>
            <p className="text-sm sm:text-base text-[#9AA9C2] leading-relaxed">Enter a part number or machine model, add a description and optionally attach a reference photo. The secure backend stores your requirement; catalogue search and supplier quotation requests are separate explicit actions.</p>
          </div>
          <form onSubmit={handleStartEnquiry} className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
            <input type="text" value={quickPrompt} onChange={(e) => setQuickPrompt(e.target.value)} placeholder="Enter model number or part name (optional)…" aria-label="Spare part model number or quick request" className="flex-1 rounded-xl border border-white/15 bg-[#0C1324] px-4 py-3 text-sm text-[#F5F7FF] placeholder-[#9AA9C2]/70 focus:border-[#00D5FF] focus:outline-none" />
            <button type="submit" className="glow-button inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#397BFF] to-[#00D5FF] px-6 py-3 text-sm font-semibold text-white cursor-pointer shrink-0"><Sparkles className="w-4 h-4"/><span>Ask AI Agent</span><ArrowRight className="w-4 h-4"/></button>
          </form>
        </div>
      </GlassCard>
    </DashboardLayout>
  );
};
