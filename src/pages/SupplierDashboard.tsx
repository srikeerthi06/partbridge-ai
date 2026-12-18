import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Package, Boxes, Inbox, Bot, FileText, ShoppingBag, ArrowUpRight, PhoneCall, ShieldCheck, AlertCircle, CheckCircle2 } from 'lucide-react';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { StatsCard } from '../components/StatsCard';
import { GlassCard } from '../components/GlassCard';
import { useAuth } from '../context/AuthContext';
import {
  getSupplierCallConsent,
  listSupplierInventory,
  listTenantRecords,
  updateSupplierCallConsent,
  type SupplierCallConsentRecord,
  type TenantRecord,
} from '../firebase/functions';
import { DEFAULT_LANGUAGE, LANGUAGE_OPTIONS, normalizeAppLanguage, type AppLanguage } from '../utils/languages';
import { getProcurementStatusMeta } from '../utils/orderWorkflow';
import { subscribeSupplierRfqs, type RfqRecord } from '../services/partbridgeBackend';

const CONSENT_POLICY_VERSION = '2026-stage10-v1';

type SupplierQuote = TenantRecord & {
  quoteId?: string;
  productName?: string;
  partNumber?: string;
  requestedQuantity?: number;
  buyerCompanyName?: string;
  requirementSummary?: string;
  createdAt?: number;
};

type SupplierOrder = TenantRecord & {
  orderId?: string;
  buyerOrderRef?: string;
  productName?: string;
  partNumber?: string;
  quantity?: number;
  totalAmount?: number;
  currency?: string;
  buyerCompanyName?: string;
  createdAt?: number;
};

export const SupplierDashboard: React.FC = () => {
  const { profile } = useAuth();
  const [inventory, setInventory] = useState<Array<{ id: string; productName: string; partNumber: string; brand: string; quantity: number; unitPrice: number; currency: string }>>([]);
  const [quotations, setQuotations] = useState<SupplierQuote[]>([]);
  const [liveRfqs, setLiveRfqs] = useState<RfqRecord[]>([]);
  const [orders, setOrders] = useState<SupplierOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // AI Voice Call Consent state (explicit supplier opt-in only; never auto-enabled)
  const [consent, setConsent] = useState<SupplierCallConsentRecord | null>(null);
  const [consentOptedIn, setConsentOptedIn] = useState(false);
  const [consentLang, setConsentLang] = useState<AppLanguage>(DEFAULT_LANGUAGE);
  const [consentPhone, setConsentPhone] = useState('');
  const [consentSaving, setConsentSaving] = useState(false);
  const [consentMsg, setConsentMsg] = useState('');
  const [consentErr, setConsentErr] = useState('');

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError('');
      try {
        const [inventoryResult, quotationResult, orderResult, consentResult] = await Promise.all([
          listSupplierInventory({ limit: 200 }),
          listTenantRecords({ kind: 'quotations', limit: 50 }),
          listTenantRecords({ kind: 'orders', limit: 50 }),
          getSupplierCallConsent().catch(() => null),
        ]);
        if (cancelled) return;
        setInventory(inventoryResult.records.filter((record) => record.status === 'active').map((record) => ({
          id: record.id,
          productName: record.productName,
          partNumber: record.partNumber,
          brand: record.brand,
          quantity: record.quantity,
          unitPrice: record.unitPrice,
          currency: record.currency || 'INR',
        })));
        setQuotations(quotationResult.records as SupplierQuote[]);
        setOrders(orderResult.records as SupplierOrder[]);
        if (consentResult?.consent) {
          setConsent(consentResult.consent);
          setConsentOptedIn(consentResult.consent.optedIn === true);
          setConsentLang(normalizeAppLanguage(consentResult.consent.preferredLanguage, DEFAULT_LANGUAGE));
          setConsentPhone(consentResult.consent.ownPhone || '');
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to load supplier workspace records.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    const unsubscribe = subscribeSupplierRfqs(
      (rows) => setLiveRfqs(rows),
      () => {},
    );
    return () => unsubscribe();
  }, []);

  const handleSaveDashboardConsent = async (e: React.FormEvent) => {
    e.preventDefault();
    setConsentSaving(true);
    setConsentErr('');
    setConsentMsg('');
    try {
      const cleaned = consentPhone.trim().replace(/[\s()-]/g, '');
      const res = await updateSupplierCallConsent({
        optedIn: consentOptedIn,
        preferredLanguage: consentLang,
        policyVersion: CONSENT_POLICY_VERSION,
        recordingConsent: consent?.recordingConsent === true,
        ...(cleaned ? { phone: cleaned } : {}),
      });
      setConsent(res.consent);
      setConsentMsg(
        res.consent.optedIn
          ? `Voice call consent active (${res.consent.preferredLanguage}) on ${res.consent.maskedPhone}.`
          : 'AI voice call consent disabled. Buyers cannot dial your real phone number.',
      );
    } catch (err) {
      setConsentErr(err instanceof Error ? err.message : 'Unable to update AI voice call consent.');
    } finally {
      setConsentSaving(false);
    }
  };

  const totalUnits = inventory.reduce((sum, item) => sum + item.quantity, 0);
  const pendingRfqs = quotations.filter((item) => item.status === 'requested');
  const issuedQuotes = quotations.filter((item) => item.status === 'issued');
  const expiredQuotes = quotations.filter((item) => item.status === 'expired');
  const pendingOrders = orders.filter((item) =>
    item.status === 'pending_supplier_acceptance' ||
    item.status === 'awaiting_approval' ||
    item.status === 'request_submitted' ||
    item.status === 'supplier_contacted',
  );

  return (
    <DashboardLayout title="Supplier Dashboard">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="text-[11px] font-mono-tech uppercase tracking-wider text-[#B197FF]">{profile?.companyName || 'Supplier Workspace'} • SUPPLIER ACCOUNT</span>
          <h2 className="text-2xl font-bold font-display text-[#F5F7FF] mt-0.5">Supplier Operations & Inventory</h2>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <Link to="/supplier/inventory" className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-xs font-semibold text-[#F5F7FF] hover:bg-white/10"><Package className="w-4 h-4 text-[#00D5FF]"/>Manage Inventory</Link>
          <Link to="/supplier/agent" className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#875BFF] to-[#397BFF] px-4 py-2 text-xs font-semibold text-white"><Bot className="w-4 h-4"/>Open Supplier AI Agent<ArrowUpRight className="w-3.5 h-3.5"/></Link>
        </div>
      </div>

      {error && <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">{error}</div>}
      {loading && <p className="text-xs text-[#9AA9C2]">Loading your company records…</p>}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <StatsCard label="Products" value={inventory.length} icon={Package} accent="blue" helper="Your private inventory"/>
        <StatsCard label="Available Stock" value={totalUnits} icon={Boxes} accent="cyan" helper="Units across active records"/>
        <StatsCard label="Pending RFQs" value={pendingRfqs.length + liveRfqs.filter((r) => r.status === 'open' || r.status === 'calling').length} icon={Inbox} accent="violet" helper="Awaiting your response"/>
        <StatsCard label="Issued Offers" value={issuedQuotes.length} icon={FileText} accent="emerald" helper={`${expiredQuotes.length} expired`}/>
        <StatsCard label="Pending Orders" value={pendingOrders.length} icon={ShoppingBag} accent="amber" helper="Awaiting supplier acceptance"/>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <GlassCard className="p-5 space-y-3">
          <div className="flex items-center justify-between"><h3 className="text-sm font-bold text-[#F5F7FF]">Recent quotation requests</h3><Link to="/supplier/quotations" className="text-xs text-[#00D5FF] hover:underline">View all</Link></div>
          {liveRfqs.slice(0, 4).map((rfq) => (
            <div key={rfq.id} className="rounded-xl border border-cyan-400/20 bg-[#0C1324] p-3">
              <div className="flex justify-between gap-2">
                <span className="text-xs font-semibold text-[#F5F7FF]">{rfq.partName || rfq.query}</span>
                <span className="text-[10px] uppercase text-cyan-300">{rfq.status}</span>
              </div>
              <p className="text-[11px] text-[#9AA9C2] mt-1">Qty {rfq.quantity} • {rfq.buyerEmail || 'Buyer'} {rfq.hubAddress ? `• ${rfq.hubAddress}` : ''}</p>
            </div>
          ))}
          {pendingRfqs.slice(0, 4).map((item) => <div key={item.id} className="rounded-xl border border-white/10 bg-[#0C1324] p-3"><div className="flex justify-between gap-2"><span className="text-xs font-semibold text-[#F5F7FF]">{item.productName || 'Spare part request'}</span><span className="text-[10px] text-amber-200">REQUESTED</span></div><p className="text-[11px] text-[#9AA9C2] mt-1">{item.partNumber || '—'} • Qty {item.requestedQuantity ?? '—'} • {item.buyerCompanyName || 'Buyer'}</p></div>)}
          {pendingRfqs.length === 0 && liveRfqs.length === 0 && <p className="text-xs text-[#9AA9C2] py-4">No pending quotation requests.</p>}
        </GlassCard>

        <GlassCard className="p-5 space-y-3">
          <div className="flex items-center justify-between"><h3 className="text-sm font-bold text-[#F5F7FF]">Your latest inventory</h3><Link to="/supplier/inventory" className="text-xs text-[#00D5FF] hover:underline">Manage inventory</Link></div>
          {inventory.slice(0, 4).map((item) => <div key={item.id} className="rounded-xl border border-white/10 bg-[#0C1324] p-3"><div className="flex justify-between gap-2"><span className="text-xs font-semibold text-[#F5F7FF]">{item.productName}</span><span className="text-xs text-[#22C98A]">{item.quantity} units</span></div><p className="text-[11px] text-[#9AA9C2] mt-1">{item.partNumber} • {item.brand}</p></div>)}
          {inventory.length === 0 && <p className="text-xs text-[#9AA9C2] py-4">No inventory items yet. Add your first spare part to publish it to the catalogue.</p>}
        </GlassCard>
      </div>

      <GlassCard className="p-5 space-y-3">
        <div className="flex items-center justify-between"><h3 className="text-sm font-bold text-[#F5F7FF]">Recent orders</h3><Link to="/supplier/orders" className="text-xs text-[#00D5FF] hover:underline">View orders</Link></div>
        {orders.slice(0, 4).map((item) => {
          const statusMeta = getProcurementStatusMeta(item.status);
          return <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#0C1324] p-3"><div><p className="text-xs font-semibold text-[#F5F7FF]">{item.buyerOrderRef ? `${item.buyerOrderRef} · ` : ''}{item.productName || 'Order'} ({item.partNumber || '—'})</p><p className="text-[11px] text-[#9AA9C2] mt-1">{item.buyerCompanyName || 'Buyer'} • Qty {item.quantity ?? '—'}</p></div><span className={`rounded-full border px-2 py-0.5 text-[10px] uppercase ${statusMeta.badgeClass}`}>{statusMeta.label}</span></div>;
        })}
        {orders.length === 0 && <p className="text-xs text-[#9AA9C2] py-4">No orders yet.</p>}
      </GlassCard>

      <GlassCard className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold text-[#F5F7FF]">
              <PhoneCall className="w-4 h-4 text-[#38BDF8]" />
              AI Voice Call Consent &amp; Availability
            </h3>
            <p className="text-xs text-[#9AA9C2] mt-0.5">
              Buyers can call only suppliers who explicitly opt in with a verified E.164 business phone number. Consent is never enabled automatically.
            </p>
          </div>
          <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
            consent?.optedIn
              ? 'border border-emerald-400/35 bg-emerald-500/15 text-emerald-200'
              : 'border border-amber-400/35 bg-amber-500/15 text-amber-200'
          }`}>
            {consent?.optedIn ? 'Opted In (Call Eligible)' : 'Not Opted In'}
          </span>
        </div>

        <form onSubmit={handleSaveDashboardConsent} className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end text-xs">
          <div className="md:col-span-4">
            <label className="block text-[#9AA9C2] mb-1">Verified Business Phone (E.164)</label>
            <input
              type="tel"
              value={consentPhone}
              onChange={(e) => setConsentPhone(e.target.value)}
              disabled={consentSaving}
              placeholder="+919876543210"
              className="input-slate w-full px-3 py-2"
            />
          </div>
          <div className="md:col-span-3">
            <label className="block text-[#9AA9C2] mb-1">Call Language</label>
            <select
              value={consentLang}
              onChange={(e) => setConsentLang(e.target.value as AppLanguage)}
              disabled={consentSaving}
              className="input-slate w-full px-3 py-2"
            >
              {LANGUAGE_OPTIONS.map((opt) => (
                <option key={opt.code} value={opt.code}>{opt.nativeLabel}</option>
              ))}
            </select>
          </div>
          <div className="md:col-span-3">
            <label className="flex items-center gap-2 rounded-lg border border-white/10 bg-[#0B1220] px-3 py-2 text-[#F5F7FF] cursor-pointer">
              <input
                type="checkbox"
                checked={consentOptedIn}
                disabled={consentSaving}
                onChange={(e) => setConsentOptedIn(e.target.checked)}
              />
              <span>Allow AI calls</span>
            </label>
          </div>
          <div className="md:col-span-2">
            <button
              type="submit"
              disabled={consentSaving}
              className="btn-primary w-full px-3 py-2 cursor-pointer disabled:opacity-50"
            >
              {consentSaving ? 'Saving…' : 'Save Consent'}
            </button>
          </div>
        </form>

        {consentErr && (
          <p role="alert" className="flex items-center gap-1.5 text-xs text-rose-300">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" /> {consentErr}
          </p>
        )}
        {consentMsg && (
          <p role="status" className="flex items-center gap-1.5 text-xs text-emerald-300">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> {consentMsg}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#94A3B8]">
          <span className="flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-300" />
            {consent?.optedInAtMs
              ? `Opted in: ${new Date(consent.optedInAtMs).toLocaleString()}`
              : consent?.withdrawnAtMs
                ? `Withdrawn: ${new Date(consent.withdrawnAtMs).toLocaleString()}`
                : 'No active voice consent recorded yet.'}
          </span>
          <Link to="/settings" className="text-[#38BDF8] hover:underline">
            Manage phone &amp; recording options in Settings
          </Link>
        </div>
      </GlassCard>
    </DashboardLayout>
  );
};
