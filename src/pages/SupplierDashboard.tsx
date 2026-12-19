import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Package, Boxes, Inbox, Bot, FileText, ShoppingBag, ArrowUpRight, PhoneCall, ShieldCheck, AlertCircle, CheckCircle2, RefreshCw, XCircle } from 'lucide-react';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { StatsCard } from '../components/StatsCard';
import { GlassCard } from '../components/GlassCard';
import { SupplierLocationBar } from '../components/SupplierLocationBar';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import {
  getSupplierCallConsent,
  listSupplierInventory,
  listTenantRecords,
  respondToOrder,
  respondToSupplierOrderRequest,
  updateSupplierCallConsent,
  type SupplierCallConsentRecord,
  type TenantRecord,
} from '../firebase/functions';
import { DEFAULT_LANGUAGE, LANGUAGE_OPTIONS, normalizeAppLanguage, type AppLanguage } from '../utils/languages';
import { getCallStatusMeta, getProcurementStatusMeta } from '../utils/orderWorkflow';
import { respondToLiveRfq, subscribeSupplierRfqs, type RfqRecord } from '../services/partbridgeBackend';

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
  deliveryAddress?: string;
  supplierResponseStatus?: string;
  callId?: string;
  callStatus?: string;
  createdAt?: number;
};

export const SupplierDashboard: React.FC = () => {
  const { profile } = useAuth();
  const { t } = useLanguage();
  const [inventory, setInventory] = useState<Array<{ id: string; productName: string; partNumber: string; brand: string; quantity: number; unitPrice: number; currency: string }>>([]);
  const [quotations, setQuotations] = useState<SupplierQuote[]>([]);
  const [liveRfqs, setLiveRfqs] = useState<RfqRecord[]>([]);
  const [orders, setOrders] = useState<SupplierOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyOrderId, setBusyOrderId] = useState('');
  const [orderNotice, setOrderNotice] = useState('');
  const [error, setError] = useState('');

  // AI Voice Call Consent state (explicit supplier opt-in only; never auto-enabled)
  const [consent, setConsent] = useState<SupplierCallConsentRecord | null>(null);
  const [consentOptedIn, setConsentOptedIn] = useState(false);
  const [consentLang, setConsentLang] = useState<AppLanguage>(DEFAULT_LANGUAGE);
  const [consentPhone, setConsentPhone] = useState('');
  const [consentSaving, setConsentSaving] = useState(false);
  const [consentMsg, setConsentMsg] = useState('');
  const [consentErr, setConsentErr] = useState('');

  const loadWorkspace = useCallback(async (silent = false) => {
    if (silent) {
      setRefreshing(true);
    } else {
      setLoading(true);
      setError('');
    }
    try {
      const [invRes, quoteRes, orderRes, consentRes] = await Promise.allSettled([
        listSupplierInventory({ limit: 200 }),
        listTenantRecords({ kind: 'quotations', limit: 50 }),
        listTenantRecords({ kind: 'orders', limit: 50 }),
        silent ? Promise.resolve(null) : getSupplierCallConsent(),
      ]);
      const errors: string[] = [];
      if (invRes.status === 'fulfilled') {
        setInventory(
          invRes.value.records
            .filter((record) => record.status !== 'archived')
            .map((record) => ({
              id: record.id,
              productName: record.productName,
              partNumber: record.partNumber,
              brand: record.brand,
              quantity: Number(record.quantity ?? 0),
              unitPrice: Number(record.unitPrice ?? 0),
              currency: record.currency || 'INR',
            })),
        );
      } else {
        console.error('SupplierDashboard listSupplierInventory failed:', invRes.reason);
        errors.push(`Inventory: ${invRes.reason instanceof Error ? invRes.reason.message : 'Unable to load inventory.'}`);
      }
      if (quoteRes.status === 'fulfilled') {
        setQuotations(quoteRes.value.records as SupplierQuote[]);
      } else {
        console.error('SupplierDashboard quotations failed:', quoteRes.reason);
        errors.push(`Quotations: ${quoteRes.reason instanceof Error ? quoteRes.reason.message : 'Unable to load quotations.'}`);
      }
      if (orderRes.status === 'fulfilled') {
        setOrders(orderRes.value.records as SupplierOrder[]);
      } else {
        console.error('SupplierDashboard orders failed:', orderRes.reason);
        errors.push(`Orders: ${orderRes.reason instanceof Error ? orderRes.reason.message : 'Unable to load orders.'}`);
      }
      if (consentRes.status === 'fulfilled' && consentRes.value?.consent) {
        setConsent(consentRes.value.consent);
        setConsentOptedIn(consentRes.value.consent.optedIn === true);
        setConsentLang(normalizeAppLanguage(consentRes.value.consent.preferredLanguage, DEFAULT_LANGUAGE));
        setConsentPhone(consentRes.value.consent.ownPhone || '');
      }
      if (errors.length > 0) {
        setError(errors.join(' | '));
      } else if (!silent) {
        setError('');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load supplier workspace records.';
      console.error('SupplierDashboard loadWorkspace error:', err);
      setError(msg);
    } finally {
      if (silent) {
        setRefreshing(false);
      } else {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadWorkspace(false);
    const interval = window.setInterval(() => {
      void loadWorkspace(true);
    }, 15_000);
    const handleFocus = () => {
      void loadWorkspace(true);
    };
    window.addEventListener('focus', handleFocus);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', handleFocus);
    };
  }, [loadWorkspace]);

  const handleQuickOrderAction = async (order: SupplierOrder, action: 'available' | 'decline' | 'accept' | 'reject') => {
    const orderId = order.orderId || order.id;
    setBusyOrderId(orderId);
    setOrderNotice('');
    setError('');
    try {
      if (action === 'accept' || action === 'reject') {
        const res = await respondToOrder({
          orderId,
          decision: action,
          ...(action === 'reject' ? { reason: 'Declined from Supplier Dashboard' } : {}),
          supplierConfirmation: true,
        });
        setOrderNotice(`Order ${res.orderId.slice(0, 8)}… updated to ${res.status.replaceAll('_', ' ')}.`);
      } else {
        const res = await respondToSupplierOrderRequest({
          orderId,
          decision: action,
          supplierConfirmation: true,
        });
        setOrderNotice(`Order ${res.orderId.slice(0, 8)}… marked ${res.supplierResponseStatus.replaceAll('_', ' ')}.`);
      }
      await loadWorkspace(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update order status.');
    } finally {
      setBusyOrderId('');
    }
  };

  useEffect(() => {
    const unsubscribe = subscribeSupplierRfqs(
      (rows) => setLiveRfqs(rows),
      (err) => {
        console.error('SupplierDashboard subscribeSupplierRfqs error:', err);
        setError(err.message || 'Unable to sync live buyer requests.');
      },
    );
    return () => unsubscribe();
  }, []);

  const handleLiveRfqAction = async (rfq: RfqRecord, status: 'quoted' | 'closed') => {
    if (!profile?.uid) return;
    setBusyOrderId(rfq.id);
    setOrderNotice('');
    setError('');
    try {
      await respondToLiveRfq({
        rfqId: rfq.id,
        status,
        supplierUid: profile.uid,
        supplierCompanyName: profile.companyName || profile.name || 'Supplier',
        supplierNote: status === 'quoted' ? 'Marked available by supplier' : 'Declined by supplier',
      });
      setOrderNotice(
        status === 'quoted'
          ? `RFQ "${rfq.partName || rfq.query}" marked available and synced to buyer.`
          : `RFQ "${rfq.partName || rfq.query}" closed.`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to update live RFQ.';
      console.error('SupplierDashboard handleLiveRfqAction error:', err);
      setError(msg);
    } finally {
      setBusyOrderId('');
    }
  };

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
    <DashboardLayout title={t('supplier.title', 'Supplier Dashboard')}>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="text-[11px] font-mono-tech uppercase tracking-wider text-[#06B6D4]">{profile?.companyName || 'Supplier Workspace'} • {t('nav.roleSupplier', 'SUPPLIER')}</span>
          <h2 className="text-2xl sm:text-3xl font-extrabold font-display mt-0.5">{t('supplier.heading', 'Supplier Operations & Inventory')}</h2>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <Link to="/supplier/inventory" className="btn-secondary inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold"><Package className="w-4 h-4 text-[#06B6D4]"/>{t('supplier.manageInventory', 'Manage Inventory')}</Link>
          <Link to="/supplier/agent" className="inline-flex items-center gap-1.5 rounded-xl bg-[#06B6D4] hover:bg-cyan-400 px-4 py-2 text-xs font-bold text-slate-950 transition"><Bot className="w-4 h-4"/>{t('supplier.openAgent', 'Open Supplier AI Agent')}<ArrowUpRight className="w-3.5 h-3.5"/></Link>
        </div>
      </div>

      {error && <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">{error}</div>}
      {orderNotice && <div role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200">{orderNotice}</div>}
      {loading && <p className="text-xs text-[#9AA9C2]">Loading your company records…</p>}

      <SupplierLocationBar />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <StatsCard label={t('supplier.products', 'Products')} value={inventory.length} icon={Package} accent="blue" helper={t('supplier.productsHelper', 'Your private inventory')}/>
        <StatsCard label={t('supplier.availableStock', 'Available Stock')} value={totalUnits} icon={Boxes} accent="cyan" helper={t('supplier.availableStockHelper', 'Units across active records')}/>
        <StatsCard label={t('supplier.pendingRfqs', 'Pending RFQs')} value={pendingRfqs.length + liveRfqs.filter((r) => r.status === 'pending' || r.status === 'open' || r.status === 'requested' || r.status === 'calling').length} icon={Inbox} accent="violet" helper={t('supplier.pendingRfqsHelper', 'Awaiting your response')}/>
        <StatsCard label={t('supplier.issuedOffers', 'Issued Offers')} value={issuedQuotes.length} icon={FileText} accent="emerald" helper={`${expiredQuotes.length} expired`}/>
        <StatsCard label={t('supplier.pendingOrders', 'Pending Orders')} value={pendingOrders.length} icon={ShoppingBag} accent="amber" helper={t('supplier.pendingOrdersHelper', 'Awaiting supplier acceptance')}/>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <GlassCard glowColor="cyan" className="p-5 space-y-3">
          <div className="flex items-center justify-between"><h3 className="text-sm font-bold">{t('supplier.recentQuotes', 'Recent quotation requests')}</h3><Link to="/supplier/quotations" className="text-xs font-semibold text-[#06B6D4] hover:underline">{t('supplier.viewAll', 'View all')}</Link></div>
          {liveRfqs.slice(0, 6).map((rfq) => (
            <div key={rfq.id} className="pb-subcard rounded-xl p-3 space-y-2">
              <div className="flex justify-between gap-2">
                <span className="text-xs font-semibold">{rfq.partName || rfq.query}</span>
                <span className="font-mono-tech text-[10px] uppercase text-[#06B6D4]">{rfq.status}</span>
              </div>
              <p className="text-[11px] text-slate-400">Qty {rfq.quantity} • {rfq.buyerEmail || 'Buyer'} {rfq.hubAddress ? `• ${rfq.hubAddress}` : ''}</p>
              {(rfq.status === 'pending' || rfq.status === 'open' || rfq.status === 'requested' || rfq.status === 'calling') && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busyOrderId === rfq.id}
                    onClick={() => void handleLiveRfqAction(rfq, 'quoted')}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/20 border border-emerald-400/35 px-2.5 py-1 text-[10px] font-semibold text-emerald-200 cursor-pointer disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-3 h-3" /> {t('supplier.available', 'Available')}
                  </button>
                  <button
                    type="button"
                    disabled={busyOrderId === rfq.id}
                    onClick={() => void handleLiveRfqAction(rfq, 'closed')}
                    className="inline-flex items-center gap-1 rounded-lg bg-rose-500/15 border border-rose-400/30 px-2.5 py-1 text-[10px] font-semibold text-rose-200 cursor-pointer disabled:opacity-50"
                  >
                    <XCircle className="w-3 h-3" /> {t('supplier.decline', 'Decline')}
                  </button>
                </div>
              )}
            </div>
          ))}
          {pendingRfqs.slice(0, 4).map((item) => <div key={item.id} className="pb-subcard rounded-xl p-3"><div className="flex justify-between gap-2"><span className="text-xs font-semibold">{item.productName || 'Spare part request'}</span><span className="font-mono-tech text-[10px] text-[#F97316]">REQUESTED</span></div><p className="text-[11px] text-slate-400 mt-1">{item.partNumber || '—'} • Qty {item.requestedQuantity ?? '—'} • {item.buyerCompanyName || 'Buyer'}</p></div>)}
          {pendingRfqs.length === 0 && liveRfqs.length === 0 && <p className="text-xs text-slate-400 py-4">{t('supplier.noQuotes', 'No pending quotation requests.')}</p>}
        </GlassCard>

        <GlassCard glowColor="cyan" className="p-5 space-y-3">
          <div className="flex items-center justify-between"><h3 className="text-sm font-bold">{t('supplier.latestInventory', 'Your latest inventory')}</h3><Link to="/supplier/inventory" className="text-xs font-semibold text-[#06B6D4] hover:underline">{t('supplier.manageInventory', 'Manage inventory')}</Link></div>
          {inventory.slice(0, 4).map((item) => <div key={item.id} className="pb-subcard rounded-xl p-3"><div className="flex justify-between gap-2"><span className="text-xs font-semibold">{item.productName}</span><span className="font-mono-tech text-xs text-[#22C98A]">{item.quantity} units</span></div><p className="font-mono-tech text-[11px] text-slate-400 mt-1">{item.partNumber} • {item.brand}</p></div>)}
          {inventory.length === 0 && <p className="text-xs text-slate-400 py-4">{t('supplier.noInventory', 'No inventory items yet.')}</p>}
        </GlassCard>
      </div>

      <GlassCard glowColor="cyan" className="p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold">{t('supplier.recentOrders', 'Recent orders & incoming requests')}</h3>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => void loadWorkspace(true)}
              disabled={refreshing}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#94A3B8] hover:text-[#06B6D4] cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3 h-3 ${refreshing ? 'animate-spin' : ''}`} />
              <span>{refreshing ? t('supplier.syncing', 'Syncing…') : t('supplier.sync', 'Sync')}</span>
            </button>
            <Link to="/supplier/orders" className="text-xs font-semibold text-[#06B6D4] hover:underline">{t('supplier.viewOrders', 'View orders')}</Link>
          </div>
        </div>
        {orders.slice(0, 6).map((item) => {
          const orderId = item.orderId || item.id;
          const statusMeta = getProcurementStatusMeta(item.status);
          const callMeta = item.callStatus ? getCallStatusMeta(item.callStatus) : null;
          const isPendingAcceptance = item.status === 'pending_supplier_acceptance';
          const isIncomingRequest =
            item.status === 'request_submitted' ||
            item.status === 'supplier_contacted';
          return (
            <div key={item.id} className="pb-subcard flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl p-3">
              <div className="space-y-1 min-w-0">
                <p className="text-xs font-semibold">
                  {item.buyerOrderRef ? `${item.buyerOrderRef} · ` : ''}{item.productName || 'Order'} ({item.partNumber || '—'})
                </p>
                <p className="text-[11px] text-slate-400">
                  {item.buyerCompanyName || 'Buyer'} • Qty {item.quantity ?? '—'}
                  {item.deliveryAddress ? ` • ${item.deliveryAddress}` : ''}
                </p>
                {callMeta && (
                  <p className="inline-flex items-center gap-1.5 text-[10px] text-[#06B6D4]">
                    <PhoneCall className="w-3 h-3" />
                    <span>AI Call: {callMeta.label}{item.callId ? ` (${item.callId.slice(0, 8)})` : ''}</span>
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {isIncomingRequest && item.supplierResponseStatus !== 'available' && (
                  <button
                    type="button"
                    disabled={busyOrderId === orderId}
                    onClick={() => void handleQuickOrderAction(item, 'available')}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/20 border border-emerald-400/35 px-2.5 py-1 text-[10px] font-semibold text-emerald-200 cursor-pointer disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-3 h-3" /> Available
                  </button>
                )}
                {isIncomingRequest && (
                  <button
                    type="button"
                    disabled={busyOrderId === orderId}
                    onClick={() => void handleQuickOrderAction(item, 'decline')}
                    className="inline-flex items-center gap-1 rounded-lg bg-rose-500/15 border border-rose-400/30 px-2.5 py-1 text-[10px] font-semibold text-rose-200 cursor-pointer disabled:opacity-50"
                  >
                    <XCircle className="w-3 h-3" /> Decline
                  </button>
                )}
                {isPendingAcceptance && (
                  <>
                    <button
                      type="button"
                      disabled={busyOrderId === orderId}
                      onClick={() => void handleQuickOrderAction(item, 'accept')}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#22C98A] px-2.5 py-1 text-[10px] font-bold text-[#06120D] cursor-pointer disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3 h-3" /> Accept
                    </button>
                    <button
                      type="button"
                      disabled={busyOrderId === orderId}
                      onClick={() => void handleQuickOrderAction(item, 'reject')}
                      className="inline-flex items-center gap-1 rounded-lg bg-rose-500/15 border border-rose-400/30 px-2.5 py-1 text-[10px] font-semibold text-rose-200 cursor-pointer disabled:opacity-50"
                    >
                      <XCircle className="w-3 h-3" /> Reject
                    </button>
                  </>
                )}
                <span className={`rounded-full border px-2 py-0.5 text-[10px] uppercase ${statusMeta.badgeClass}`}>{statusMeta.label}</span>
              </div>
            </div>
          );
        })}
        {orders.length === 0 && <p className="text-xs text-slate-400 py-4">{t('supplier.noOrders', 'No orders yet.')}</p>}
      </GlassCard>

      <GlassCard className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold">
              <PhoneCall className="w-4 h-4 text-[#06B6D4]" />
              {t('supplier.consentTitle', 'AI Voice Call Consent & Availability')}
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              {t('supplier.consentSub', 'Opt-in only with a verified E.164 phone number. Never enabled automatically.')}
            </p>
          </div>
          <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
            consent?.optedIn
              ? 'border border-emerald-400/35 bg-emerald-500/15 text-emerald-200'
              : 'border border-amber-400/35 bg-amber-500/15 text-amber-200'
          }`}>
            {consent?.optedIn ? t('supplier.optedIn', 'Opted In (Call Eligible)') : t('supplier.notOptedIn', 'Not Opted In')}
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
