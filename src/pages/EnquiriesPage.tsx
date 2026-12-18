import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ClipboardList, FileText } from 'lucide-react';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { GlassCard } from '../components/GlassCard';
import { UserRole } from '../types';
import { listMyEnquiries, listTenantRecords, type BuyerEnquiryRecord, type TenantRecord } from '../firebase/functions';

interface EnquiriesPageProps { role: UserRole; view?: 'enquiries' | 'conversations' | 'activity' | 'network'; }
type SupplierRequest = TenantRecord & { quoteId?: string; productName?: string; partNumber?: string; brand?: string; requestedQuantity?: number; requirementSummary?: string; deliveryLocation?: string; requiredByDate?: string | null; buyerCompanyName?: string; createdAt?: number; };
const formatDate = (value?: number | null) => value ? new Date(value).toLocaleString() : '—';

export const EnquiriesPage: React.FC<EnquiriesPageProps> = ({ role, view = 'enquiries' }) => {
  const [buyerEnquiries, setBuyerEnquiries] = useState<BuyerEnquiryRecord[]>([]);
  const [supplierRequests, setSupplierRequests] = useState<SupplierRequest[]>([]);
  const [loading, setLoading] = useState(view === 'enquiries');
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  useEffect(() => {
    if (view !== 'enquiries') return;
    let cancelled = false;
    const load = async () => {
      setLoading(true); setError('');
      try {
        if (role === 'buyer') {
          const result = await listMyEnquiries({ limit: 50 });
          if (!cancelled) setBuyerEnquiries(result.records);
        } else {
          const result = await listTenantRecords({ kind: 'quotations', limit: 50 });
          if (!cancelled) setSupplierRequests(result.records.filter(record => record.status === 'requested') as SupplierRequest[]);
        }
      } catch (err) { if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to load enquiries.'); }
      finally { if (!cancelled) setLoading(false); }
    };
    void load(); return () => { cancelled = true; };
  }, [role, view]);
  const filteredBuyerEnquiries = buyerEnquiries.filter(item => statusFilter === 'All' || item.status === statusFilter);
  const title = role === 'buyer' ? 'My Enquiries' : 'Incoming Buyer RFQs';
  return <DashboardLayout forcedRole={role} title={view === 'enquiries' ? title : 'Conversation History'}>
    <div><span className="text-[11px] font-mono-tech uppercase tracking-wider text-[#00D5FF]">{role.toUpperCase()} WORKSPACE</span><h2 className="mt-0.5 text-2xl font-bold font-display text-[#F5F7FF]">{view === 'enquiries' ? title : 'Conversation History'}</h2></div>
    {error && <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">{error}</div>}
    {view === 'enquiries' && loading && <p className="py-8 text-center text-sm text-slate-400">Loading your enquiries…</p>}
    {view === 'enquiries' && !loading && role === 'buyer' && <div className="space-y-3">
      <div className="flex flex-wrap gap-2">{['All','submitted','awaiting_upload'].map(status => <button key={status} onClick={()=>setStatusFilter(status)} className={`rounded-xl border px-3 py-1.5 text-xs ${statusFilter===status?'border-[#00D5FF] bg-[#00D5FF]/15 text-[#00D5FF]':'border-white/10 bg-[#0C1324] text-[#9AA9C2]'}`}>{status==='All'?'All':status.replace('_',' ')}</button>)}</div>
      {filteredBuyerEnquiries.map(item=><GlassCard key={item.id} className="space-y-2 p-5"><div className="flex flex-wrap items-center justify-between gap-2"><span className="font-mono-tech text-xs text-[#00D5FF]">{item.enquiryId}</span><span className="rounded-full border border-[#22C98A]/30 bg-[#22C98A]/10 px-2.5 py-1 text-[10px] uppercase text-[#22C98A]">{item.status}</span></div><h3 className="text-sm font-semibold text-[#F5F7FF]">{item.modelNumber || 'Part requirement'}</h3><p className="text-xs text-[#9AA9C2]">{item.partNumber ? `Part number: ${item.partNumber} · ` : ''}{item.brand ? `Brand: ${item.brand} · ` : ''}Required quantity: {item.quantity}</p><p className="whitespace-pre-wrap text-xs text-[#9AA9C2]">{item.description}</p><div className="flex flex-wrap justify-between gap-2 text-[11px] text-[#9AA9C2]"><span>Created: {formatDate(item.createdAt)}</span><span>{item.photo?.verified ? 'Verified photo attached' : 'No verified photo'}</span></div></GlassCard>)}
      {filteredBuyerEnquiries.length===0 && <GlassCard className="space-y-3 p-8 text-center"><ClipboardList className="mx-auto h-8 w-8 text-[#00D5FF]"/><p className="text-sm text-[#F5F7FF]">No enquiries found.</p><Link to="/buyer/agent" className="inline-flex rounded-xl bg-[#397BFF] px-4 py-2 text-xs font-semibold text-white">Create a spare-part enquiry</Link></GlassCard>}
    </div>}
    {view === 'enquiries' && !loading && role === 'supplier' && <div className="space-y-3"><p className="rounded-xl border border-[#00D5FF]/20 bg-[#00D5FF]/5 px-4 py-3 text-xs text-[#9AA9C2]">These requests are retrieved from your authenticated supplier workspace. Open Quotations to issue a stock-verified offer or decline.</p>
      {supplierRequests.map(record=><GlassCard key={record.id} className="space-y-2 p-5"><div className="flex flex-wrap items-center justify-between gap-2"><span className="font-mono-tech text-xs text-[#00D5FF]">{record.quoteId||record.id}</span><span className="text-[10px] uppercase text-amber-200">REQUESTED</span></div><h3 className="text-sm font-semibold text-[#F5F7FF]">{record.productName||'Product request'} {record.partNumber?`(${record.partNumber})`:''} {record.brand?`· ${record.brand}`:''}</h3><p className="text-xs text-[#9AA9C2]">Buyer: {record.buyerCompanyName||'Buyer account'} · Quantity: {record.requestedQuantity??'—'}{record.deliveryLocation?` · Delivery: ${record.deliveryLocation}`:''}{record.requiredByDate?` · Needed by: ${record.requiredByDate}`:''}</p><p className="text-xs text-[#9AA9C2]">{record.requirementSummary||'No additional requirement notes.'}</p><p className="text-[11px] text-[#9AA9C2]">Received: {formatDate(record.createdAt)}</p></GlassCard>)}
      {supplierRequests.length===0 && <GlassCard className="space-y-2 p-8 text-center"><FileText className="mx-auto h-8 w-8 text-[#00D5FF]"/><p className="text-sm text-[#F5F7FF]">No pending quotation requests.</p><Link to="/supplier/quotations" className="text-xs text-[#00D5FF] hover:underline">View quotations and orders</Link></GlassCard>}
    </div>}
    {view !== 'enquiries' && <GlassCard className="space-y-3 p-7 text-center"><h3 className="text-sm font-semibold text-[#F5F7FF]">Saved Agent Conversations</h3><p className="text-xs text-[#9AA9C2]">View and continue saved AI Agent conversations directly inside your AI Agent workspace.</p><Link to={role==='buyer'?'/buyer/agent':'/supplier/agent'} className="inline-flex rounded-xl bg-[#397BFF] px-4 py-2 text-xs font-semibold text-white">Open AI Agent</Link></GlassCard>}
  </DashboardLayout>;
};
