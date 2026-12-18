import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ClipboardList,
  Network,
  FileText,
  ShoppingBag,
  Sparkles,
  ArrowRight,
  Bot,
  ImagePlus,
  X,
} from 'lucide-react';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { StatsCard } from '../components/StatsCard';
import { GlassCard } from '../components/GlassCard';
import { BuyerLocationBar } from '../components/BuyerLocationBar';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { listMyEnquiries, listTenantRecords } from '../firebase/functions';
import { SITE_UI_STRINGS } from '../utils/siteTranslations';

export const BuyerDashboard: React.FC = () => {
  const { profile } = useAuth();
  const { language } = useLanguage();
  const t = SITE_UI_STRINGS[language] ?? SITE_UI_STRINGS['en-IN'];
  const navigate = useNavigate();

  const [quickPrompt, setQuickPrompt] = useState('');
  const [attachedPhoto, setAttachedPhoto] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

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
    const target = trimmed ? `/buyer/agent?q=${encodeURIComponent(trimmed)}` : '/buyer/agent';
    navigate(target, attachedPhoto ? { state: { prefillPhoto: attachedPhoto } } : undefined);
  };

  return (
    <DashboardLayout title={t.buyerDashboard.title}>
      <div className="space-y-1">
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#64748B]">
          {profile?.companyName || 'Buyer Workspace'} · Authenticated Buyer
        </p>
        <h2 className="text-2xl font-bold font-display text-[#F8FAFC]">
          {t.buyerDashboard.overviewHeading}
        </h2>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          {error}
        </div>
      )}

      {/* Slim Dynamic Location Toolbar */}
      <BuyerLocationBar />

      {/* 4 Uniform-Height Monochrome KPI Cards (with Skeleton Loader while fetching) */}
      {loading ? (
        <div
          aria-label="Loading workspace metrics"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
        >
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="surface-card h-[126px] p-5 flex flex-col justify-between animate-pulse"
            >
              <div className="flex items-start justify-between">
                <div className="space-y-3">
                  <div className="h-3 w-24 rounded bg-white/[0.08]" />
                  <div className="h-7 w-14 rounded bg-white/[0.1]" />
                </div>
                <div className="h-9 w-9 rounded-lg bg-white/[0.06]" />
              </div>
              <div className="h-2.5 w-32 rounded bg-white/[0.06]" />
            </div>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <StatsCard
            label={t.buyerDashboard.kpiEnquiries}
            value={metrics.enquiries}
            icon={ClipboardList}
            helper={t.buyerDashboard.kpiEnquiriesHelper}
          />
          <StatsCard
            label={t.buyerDashboard.kpiSuppliers}
            value={metrics.suppliers}
            icon={Network}
            helper={t.buyerDashboard.kpiSuppliersHelper}
          />
          <StatsCard
            label={t.buyerDashboard.kpiQuotations}
            value={metrics.quotations}
            icon={FileText}
            helper={t.buyerDashboard.kpiQuotationsHelper}
          />
          <StatsCard
            label={t.buyerDashboard.kpiOrders}
            value={metrics.orders}
            icon={ShoppingBag}
            helper={t.buyerDashboard.kpiOrdersHelper}
          />
        </div>
      )}

      {/* Clean Buyer AI Agent Prompt Section (Full-Width Input + Photo + Single Ask AI Agent CTA) */}
      <GlassCard glowColor="none" className="p-6 sm:p-8">
        <div className="max-w-4xl space-y-5">
          <div className="inline-flex items-center gap-2 rounded-md border border-white/[0.08] bg-[#0B1220] px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-[#38BDF8]">
            <Bot className="w-3.5 h-3.5" />
            <span>BUYER AI ASSISTANT</span>
          </div>

          <div className="space-y-1.5">
            <h3 className="text-xl sm:text-2xl font-bold font-display text-[#F8FAFC]">
              {t.buyerDashboard.agentHeading}
            </h3>
            <p className="text-sm text-[#94A3B8] leading-relaxed">
              {t.buyerDashboard.agentDesc}
            </p>
          </div>

          <form onSubmit={handleStartEnquiry} className="space-y-3 pt-1">
            <input
              type="text"
              value={quickPrompt}
              onChange={(e) => setQuickPrompt(e.target.value)}
              placeholder={t.buyerDashboard.agentPlaceholder}
              aria-label="Enter model number or part requirement"
              className="input-slate w-full px-4 py-3 text-sm"
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0] ?? null;
                    setAttachedPhoto(file);
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs cursor-pointer"
                >
                  <ImagePlus className="w-3.5 h-3.5 text-[#94A3B8]" />
                  <span>{t.buyerDashboard.attachPhoto}</span>
                </button>
                {attachedPhoto && (
                  <span className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#0B1220] px-2.5 py-1 text-xs text-[#F8FAFC]">
                    <span className="truncate max-w-[180px]">{attachedPhoto.name}</span>
                    <button
                      type="button"
                      aria-label="Remove attached photo"
                      onClick={() => {
                        setAttachedPhoto(null);
                        if (fileInputRef.current) fileInputRef.current.value = '';
                      }}
                      className="text-[#64748B] hover:text-[#F8FAFC] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </span>
                )}
              </div>

              <button
                type="submit"
                className="btn-primary inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm cursor-pointer"
              >
                <Sparkles className="w-4 h-4" />
                <span>{t.buyerDashboard.askAiButton}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </form>
        </div>
      </GlassCard>
    </DashboardLayout>
  );
};
