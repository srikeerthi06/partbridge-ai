import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FileText, ShoppingBag, CheckCircle2, Info, PackageCheck, XCircle } from 'lucide-react';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { GlassCard } from '../components/GlassCard';
import { Modal } from '../components/Modal';
import { UserRole } from '../types';
import {
  listTenantRecords,
  placeOrder,
  respondToOrder,
  respondToQuotation,
  type TenantRecord,
} from '../firebase/functions';

interface QuotationsPageProps {
  role: UserRole;
  defaultTab?: 'quotations' | 'orders';
}

type QuoteRecord = TenantRecord & {
  quoteId?: string;
  productName?: string;
  partNumber?: string;
  requestedQuantity?: number;
  quotedQuantity?: number;
  quotedUnitPrice?: number;
  currency?: string;
  supplierCompanyName?: string;
  buyerCompanyName?: string;
  requirementSummary?: string;
  deliveryLocation?: string;
  leadTimeDays?: number;
  validUntilMs?: number;
  notes?: string;
  createdAt?: number;
};

type OrderRecord = TenantRecord & {
  orderId?: string;
  quoteId?: string;
  productName?: string;
  partNumber?: string;
  quantity?: number;
  unitPrice?: number;
  totalAmount?: number;
  currency?: string;
  supplierCompanyName?: string;
  buyerCompanyName?: string;
  status: string;
  paymentStatus?: string;
  deliveryAddress?: string;
  createdAt?: number;
};

const money = (amount?: number, currency = 'INR') => {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return 'Not quoted';
  try {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: 2 }).format(amount);
  } catch {
    return `${currency} ${amount.toLocaleString()}`;
  }
};

const dateLabel = (value?: number) => value ? new Date(value).toLocaleString() : '—';

export const QuotationsPage: React.FC<QuotationsPageProps> = ({ role, defaultTab = 'quotations' }) => {
  const navigate = useNavigate();
  const [tab, setTab] = useState<'quotations' | 'orders'>(defaultTab);
  const [records, setRecords] = useState<TenantRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');
  const [toast, setToast] = useState('');

  const [quoteToIssue, setQuoteToIssue] = useState<QuoteRecord | null>(null);
  const [quoteNotes, setQuoteNotes] = useState('');
  const [leadTimeDays, setLeadTimeDays] = useState(2);

  const [quoteToOrder, setQuoteToOrder] = useState<QuoteRecord | null>(null);
  const [orderQuantity, setOrderQuantity] = useState(1);
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [buyerConfirmed, setBuyerConfirmed] = useState(false);

  useEffect(() => setTab(defaultTab), [defaultTab]);
  const activeView = role === 'buyer' ? defaultTab : tab;

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const result = await listTenantRecords({ kind: activeView, limit: 50 });
      setRecords(result.records);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load commercial records.');
    } finally {
      setLoading(false);
    }
  }, [activeView]);

  useEffect(() => { void refresh(); }, [refresh]);

  const notify = (message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(''), 3500);
  };

  const issueSupplierOffer = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!quoteToIssue) return;
    const quoteId = quoteToIssue.quoteId || quoteToIssue.id;
    setBusyId(quoteId);
    try {
      const result = await respondToQuotation({
        quoteId,
        decision: 'quote',
        validUntilMs: Date.now() + 3 * 24 * 60 * 60 * 1000,
        leadTimeDays,
        notes: quoteNotes.trim(),
      });
      setQuoteToIssue(null);
      setQuoteNotes('');
      notify(`Supplier-confirmed offer ${result.status}. Price and stock were read by the backend.`);
      await refresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to issue the quotation.');
    } finally {
      setBusyId('');
    }
  };

  const declineSupplierRequest = async (record: QuoteRecord) => {
    const quoteId = record.quoteId || record.id;
    setBusyId(quoteId);
    try {
      await respondToQuotation({ quoteId, decision: 'decline', notes: 'Supplier is unable to fulfil this request.' });
      notify('Quotation request declined.');
      await refresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to decline the request.');
    } finally {
      setBusyId('');
    }
  };

  const confirmBuyerOrder = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!quoteToOrder || !buyerConfirmed || !deliveryAddress.trim()) return;
    const quoteId = quoteToOrder.quoteId || quoteToOrder.id;
    setBusyId(quoteId);
    try {
      const result = await placeOrder({
        idempotencyKey: crypto.randomUUID(),
        quoteId,
        quantity: orderQuantity,
        deliveryAddress: deliveryAddress.trim(),
        buyerConfirmation: true,
      });
      setQuoteToOrder(null);
      setBuyerConfirmed(false);
      setDeliveryAddress('');
      notify(`Order ${result.orderId} created. It is awaiting supplier acceptance; payment has not started.`);
      navigate('/buyer/orders', { replace: true });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to place the order.');
    } finally {
      setBusyId('');
    }
  };

  const supplierOrderDecision = async (record: OrderRecord, decision: 'accept' | 'reject') => {
    const orderId = record.orderId || record.id;
    setBusyId(orderId);
    try {
      const result = await respondToOrder({ orderId, decision });
      notify(`Order ${result.status.replaceAll('_', ' ')}.`);
      await refresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to update the order.');
    } finally {
      setBusyId('');
    }
  };

  const quoteRecords = records as QuoteRecord[];
  const orderRecords = records as OrderRecord[];

  return (
    <DashboardLayout title={activeView === 'quotations' ? 'Quotations' : 'Orders'}>
      {toast && <div role="status" className="rounded-xl border border-[#22C98A]/40 bg-[#22C98A]/15 px-4 py-3 text-xs text-[#22C98A] flex items-center gap-2"><CheckCircle2 className="w-4 h-4" />{toast}</div>}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="text-[11px] font-mono-tech uppercase tracking-wider text-[#00D5FF]">{role.toUpperCase()} • FIREBASE COMMERCIAL RECORDS</span>
          <h2 className="text-2xl font-bold font-display text-[#F5F7FF] mt-0.5">{role === 'buyer' ? (activeView === 'quotations' ? 'Supplier Quotations' : 'Purchase Orders') : 'Quotations & Order Pipeline'}</h2>
        </div>
        {role === 'supplier' && <div className="inline-flex rounded-xl border border-white/10 bg-[#0C1324] p-1">
          <button onClick={() => setTab('quotations')} className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold ${tab === 'quotations' ? 'bg-[#397BFF] text-white' : 'text-[#9AA9C2]'}`}><FileText className="w-3.5 h-3.5" />Quotations</button>
          <button onClick={() => setTab('orders')} className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold ${tab === 'orders' ? 'bg-[#397BFF] text-white' : 'text-[#9AA9C2]'}`}><ShoppingBag className="w-3.5 h-3.5" />Orders</button>
        </div>}
      </div>

      <GlassCard className="p-3.5 flex items-start gap-2.5 text-xs text-[#9AA9C2]">
        <Info className="w-4 h-4 text-[#00D5FF] shrink-0 mt-0.5" />
        <span>These records are loaded from the authenticated tenant's Firebase backend. Supplier offers use current private inventory price and stock. Buyers must explicitly confirm order placement; new orders remain pending supplier acceptance and payment is not started.</span>
      </GlassCard>

      {error && <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">{error}</div>}
      {loading ? <p className="py-10 text-center text-sm text-slate-400">Loading secure commercial records…</p> : activeView === 'quotations' ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {quoteRecords.map((record) => {
            const quoteId = record.quoteId || record.id;
            const isSupplierRequest = role === 'supplier' && record.status === 'requested';
            const isBuyerOffer = role === 'buyer' && record.status === 'issued';
            return <GlassCard key={record.id} className="p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div><span className="font-mono-tech text-xs text-[#00D5FF]">{quoteId}</span><h3 className="text-base font-bold text-[#F5F7FF] mt-1">{record.productName || 'Spare part request'}</h3><p className="text-xs text-[#9AA9C2]">{record.partNumber || 'Part number unavailable'}</p><p className="text-xs text-[#9AA9C2] mt-1">{role === 'buyer' ? `Supplier: ${record.supplierCompanyName || 'Supplier'}` : `Buyer: ${record.buyerCompanyName || 'Buyer'}`}</p></div>
                <span className="rounded-full border border-white/15 bg-white/5 px-2.5 py-1 text-[10px] uppercase text-[#9AA9C2]">{record.status.replaceAll('_', ' ')}</span>
              </div>
              <div className="grid grid-cols-2 gap-3 rounded-xl bg-[#0C1324] border border-white/5 p-3 text-xs">
                <div><span className="text-[10px] text-[#9AA9C2] block">Requested quantity</span><span className="text-[#F5F7FF]">{record.requestedQuantity ?? '—'}</span></div>
                <div><span className="text-[10px] text-[#9AA9C2] block">Quoted quantity</span><span className="text-[#F5F7FF]">{record.quotedQuantity ?? 'Pending'}</span></div>
                <div><span className="text-[10px] text-[#9AA9C2] block">Unit price</span><span className="font-semibold text-[#22C98A]">{money(record.quotedUnitPrice, record.currency)}</span></div>
                <div><span className="text-[10px] text-[#9AA9C2] block">Lead time</span><span className="text-[#F5F7FF]">{record.leadTimeDays === undefined ? 'Pending' : `${record.leadTimeDays} days`}</span></div>
              </div>
              {record.requirementSummary && <p className="text-xs text-[#9AA9C2]">{record.requirementSummary}</p>}
              {record.notes && <p className="text-xs text-[#9AA9C2]">Supplier note: {record.notes}</p>}
              <p className="text-[11px] text-[#9AA9C2]">Created: {dateLabel(record.createdAt)}{record.validUntilMs ? ` • Valid until ${new Date(record.validUntilMs).toLocaleString()}` : ''}</p>
              {isSupplierRequest && <div className="flex flex-wrap gap-2"><button disabled={busyId === quoteId} onClick={() => { setQuoteToIssue(record); setQuoteNotes(''); setLeadTimeDays(2); }} className="rounded-xl bg-[#875BFF] px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-50">Issue stock-verified offer</button><button disabled={busyId === quoteId} onClick={() => void declineSupplierRequest(record)} className="rounded-xl border border-rose-400/30 bg-rose-400/10 px-3.5 py-2 text-xs text-rose-200 disabled:opacity-50">Decline</button></div>}
              {isBuyerOffer && <button onClick={() => { setQuoteToOrder(record); setOrderQuantity(Math.min(record.quotedQuantity || record.requestedQuantity || 1, record.requestedQuantity || 1)); setBuyerConfirmed(false); }} className="rounded-xl bg-[#397BFF] px-4 py-2 text-xs font-semibold text-white">Review and place order</button>}
              {role === 'buyer' && record.status === 'requested' && <p className="text-xs text-amber-200">Waiting for supplier to confirm price and stock.</p>}
              {record.status === 'declined' && <p className="text-xs text-rose-200">The supplier declined this request.</p>}
              {record.status === 'ordered' && <p className="text-xs text-[#22C98A]">An order has already been created from this quotation.</p>}
            </GlassCard>;
          })}
          {quoteRecords.length === 0 && <GlassCard className="lg:col-span-2 p-8 text-center"><FileText className="w-8 h-8 mx-auto text-[#00D5FF] mb-2"/><p className="text-sm text-[#F5F7FF]">No quotation records yet.</p><p className="text-xs text-[#9AA9C2] mt-1">Buyer: search the supplier catalogue and request quotes. Supplier: publish inventory so buyers can discover it.</p></GlassCard>}
        </div>
      ) : (
        <div className="space-y-3">
          {orderRecords.map((record) => {
            const orderId = record.orderId || record.id;
            const pendingSupplier = role === 'supplier' && record.status === 'pending_supplier_acceptance';
            return <GlassCard key={record.id} className="p-5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2"><div><span className="font-mono-tech text-xs text-[#00D5FF]">{orderId}</span><h3 className="text-base font-bold text-[#F5F7FF] mt-1">{record.productName || 'Order'} ({record.partNumber || '—'})</h3><p className="text-xs text-[#9AA9C2]">{role === 'buyer' ? `Supplier: ${record.supplierCompanyName || 'Supplier'}` : `Buyer: ${record.buyerCompanyName || 'Buyer'}`}</p></div><span className="rounded-full border border-white/15 bg-white/5 px-2.5 py-1 text-[10px] uppercase text-[#9AA9C2]">{record.status.replaceAll('_', ' ')}</span></div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-xl bg-[#0C1324] border border-white/5 p-3 text-xs"><div><span className="text-[10px] text-[#9AA9C2] block">Quantity</span><span>{record.quantity ?? '—'}</span></div><div><span className="text-[10px] text-[#9AA9C2] block">Unit price</span><span>{money(record.unitPrice, record.currency)}</span></div><div><span className="text-[10px] text-[#9AA9C2] block">Total</span><span className="text-[#22C98A] font-semibold">{money(record.totalAmount, record.currency)}</span></div><div><span className="text-[10px] text-[#9AA9C2] block">Payment</span><span>{record.paymentStatus || 'Not started'}</span></div></div>
              {record.deliveryAddress && <p className="text-xs text-[#9AA9C2]">Delivery: {record.deliveryAddress}</p>}
              <p className="text-[11px] text-[#9AA9C2]">Created: {dateLabel(record.createdAt)}</p>
              {pendingSupplier && <div className="flex flex-wrap gap-2"><button disabled={busyId === orderId} onClick={() => void supplierOrderDecision(record, 'accept')} className="inline-flex items-center gap-1.5 rounded-xl bg-[#22C98A] px-3.5 py-2 text-xs font-semibold text-[#06120D] disabled:opacity-50"><PackageCheck className="w-4 h-4"/>Accept order</button><button disabled={busyId === orderId} onClick={() => void supplierOrderDecision(record, 'reject')} className="inline-flex items-center gap-1.5 rounded-xl border border-rose-400/30 bg-rose-400/10 px-3.5 py-2 text-xs text-rose-200 disabled:opacity-50"><XCircle className="w-4 h-4"/>Reject order</button></div>}
            </GlassCard>;
          })}
          {orderRecords.length === 0 && <GlassCard className="p-8 text-center"><ShoppingBag className="w-8 h-8 mx-auto text-[#00D5FF] mb-2"/><p className="text-sm text-[#F5F7FF]">No orders yet.</p><p className="text-xs text-[#9AA9C2] mt-1">Orders appear here after a buyer explicitly confirms an issued supplier quotation.</p></GlassCard>}
        </div>
      )}

      <Modal isOpen={Boolean(quoteToIssue)} onClose={() => setQuoteToIssue(null)} title="Issue supplier quotation" subtitle="The backend uses your current private inventory price and available stock.">
        <form onSubmit={issueSupplierOffer} className="space-y-4 text-xs">
          <div className="rounded-xl border border-white/10 bg-[#070B16] p-3"><p className="font-semibold text-[#F5F7FF]">{quoteToIssue?.productName}</p><p className="text-[#9AA9C2]">Requested: {quoteToIssue?.requestedQuantity ?? '—'} units</p></div>
          <div><label className="block text-[#9AA9C2] mb-1">Lead time (days)</label><input type="number" min="0" max="365" required value={leadTimeDays} onChange={(e) => setLeadTimeDays(Number(e.target.value))} className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]"/></div>
          <div><label className="block text-[#9AA9C2] mb-1">Notes (optional)</label><textarea maxLength={500} value={quoteNotes} onChange={(e) => setQuoteNotes(e.target.value)} className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]" rows={3}/></div>
          <button disabled={Boolean(busyId)} type="submit" className="w-full rounded-xl bg-[#875BFF] py-3 font-semibold text-white disabled:opacity-50">Confirm and issue stock-verified offer</button>
        </form>
      </Modal>

      <Modal isOpen={Boolean(quoteToOrder)} onClose={() => setQuoteToOrder(null)} title="Confirm purchase order" subtitle="This creates a real order request. Supplier acceptance is still required; payment is not started.">
        <form onSubmit={confirmBuyerOrder} className="space-y-4 text-xs">
          <div className="rounded-xl border border-white/10 bg-[#070B16] p-3"><p className="font-semibold text-[#F5F7FF]">{quoteToOrder?.productName}</p><p className="text-[#9AA9C2]">{money(quoteToOrder?.quotedUnitPrice, quoteToOrder?.currency)} per unit • Maximum quoted quantity: {quoteToOrder?.quotedQuantity ?? '—'}</p></div>
          <div><label className="block text-[#9AA9C2] mb-1">Order quantity</label><input type="number" min="1" max={quoteToOrder?.quotedQuantity || 1} required value={orderQuantity} onChange={(e) => setOrderQuantity(Number(e.target.value))} className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]"/></div>
          <div><label className="block text-[#9AA9C2] mb-1">Delivery address</label><textarea required maxLength={500} value={deliveryAddress} onChange={(e) => setDeliveryAddress(e.target.value)} rows={3} className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]"/></div>
          <label className="flex items-start gap-2 rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-amber-100"><input type="checkbox" checked={buyerConfirmed} onChange={(e) => setBuyerConfirmed(e.target.checked)} className="mt-0.5"/><span>I explicitly authorize PARTBRIDGE AI to create this purchase order request. I understand it is pending supplier acceptance and payment is not initiated.</span></label>
          <button disabled={!buyerConfirmed || !deliveryAddress.trim() || Boolean(busyId)} type="submit" className="w-full rounded-xl bg-[#397BFF] py-3 font-semibold text-white disabled:opacity-50">Confirm order request</button>
        </form>
      </Modal>
    </DashboardLayout>
  );
};
