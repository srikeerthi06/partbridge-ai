import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Package, Boxes, Inbox, Bot, FileText, ShoppingBag, ArrowUpRight } from 'lucide-react';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { StatsCard } from '../components/StatsCard';
import { GlassCard } from '../components/GlassCard';
import { useAuth } from '../context/AuthContext';
import { listSupplierInventory, listTenantRecords, type TenantRecord } from '../firebase/functions';
import { getProcurementStatusMeta } from '../utils/orderWorkflow';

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
  const [orders, setOrders] = useState<SupplierOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError('');
      try {
        const [inventoryResult, quotationResult, orderResult] = await Promise.all([
          listSupplierInventory({ limit: 200 }),
          listTenantRecords({ kind: 'quotations', limit: 50 }),
          listTenantRecords({ kind: 'orders', limit: 50 }),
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
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to load supplier workspace records.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => { cancelled = true; };
  }, []);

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
        <StatsCard label="Pending RFQs" value={pendingRfqs.length} icon={Inbox} accent="violet" helper="Awaiting your response"/>
        <StatsCard label="Issued Offers" value={issuedQuotes.length} icon={FileText} accent="emerald" helper={`${expiredQuotes.length} expired`}/>
        <StatsCard label="Pending Orders" value={pendingOrders.length} icon={ShoppingBag} accent="amber" helper="Awaiting supplier acceptance"/>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <GlassCard className="p-5 space-y-3">
          <div className="flex items-center justify-between"><h3 className="text-sm font-bold text-[#F5F7FF]">Recent quotation requests</h3><Link to="/supplier/quotations" className="text-xs text-[#00D5FF] hover:underline">View all</Link></div>
          {pendingRfqs.slice(0, 4).map((item) => <div key={item.id} className="rounded-xl border border-white/10 bg-[#0C1324] p-3"><div className="flex justify-between gap-2"><span className="text-xs font-semibold text-[#F5F7FF]">{item.productName || 'Spare part request'}</span><span className="text-[10px] text-amber-200">REQUESTED</span></div><p className="text-[11px] text-[#9AA9C2] mt-1">{item.partNumber || '—'} • Qty {item.requestedQuantity ?? '—'} • {item.buyerCompanyName || 'Buyer'}</p></div>)}
          {pendingRfqs.length === 0 && <p className="text-xs text-[#9AA9C2] py-4">No pending quotation requests.</p>}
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
    </DashboardLayout>
  );
};
