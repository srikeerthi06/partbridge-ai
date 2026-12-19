import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, ClipboardList, FileText, RefreshCw, XCircle } from 'lucide-react';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { GlassCard } from '../components/GlassCard';
import { UserRole } from '../types';
import { useAuth } from '../context/AuthContext';
import { listMyEnquiries, listTenantRecords, type BuyerEnquiryRecord, type TenantRecord } from '../firebase/functions';
import { respondToLiveRfq, subscribeSupplierRfqs, type RfqRecord } from '../services/partbridgeBackend';

interface EnquiriesPageProps { role: UserRole; view?: 'enquiries' | 'conversations' | 'activity' | 'network'; }
type SupplierRequest = TenantRecord & { quoteId?: string; productName?: string; partNumber?: string; brand?: string; requestedQuantity?: number; requirementSummary?: string; deliveryLocation?: string; requiredByDate?: string | null; buyerCompanyName?: string; createdAt?: number; };
const formatDate = (value?: number | null) => value ? new Date(value).toLocaleString() : '—';

export const EnquiriesPage: React.FC<EnquiriesPageProps> = ({ role, view = 'enquiries' }) => {
  const { profile } = useAuth();
  const [buyerEnquiries, setBuyerEnquiries] = useState<BuyerEnquiryRecord[]>([]);
  const [supplierRequests, setSupplierRequests] = useState<SupplierRequest[]>([]);
  const [liveRfqs, setLiveRfqs] = useState<RfqRecord[]>([]);
  const [loading, setLoading] = useState(view === 'enquiries');
  const [busyId, setBusyId] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');

  const load = useCallback(async () => {
    if (view !== 'enquiries') return;
    setLoading(true);
    setError('');
    try {
      if (role === 'buyer') {
        const result = await listMyEnquiries({ limit: 50 });
        setBuyerEnquiries(result.records);
      } else {
        const result = await listTenantRecords({ kind: 'quotations', limit: 50 });
        // Show all non-closed supplier quotation requests (not just strictly 'requested').
        setSupplierRequests(
          result.records.filter(
            (record) => record.status === 'requested' || record.status === 'pending' || record.status === 'issued',
          ) as SupplierRequest[],
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load enquiries.';
      console.error('EnquiriesPage load failed:', err);
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, [role, view]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (view !== 'enquiries' || role !== 'supplier') return;
    const unsubscribe = subscribeSupplierRfqs(
      (rows) => setLiveRfqs(rows),
      (err) => {
        console.error('EnquiriesPage subscribeSupplierRfqs failed:', err);
        setError((prev) => prev || err.message || 'Unable to sync live open buyer RFQs.');
      },
    );
    return () => unsubscribe();
  }, [role, view]);

  const handleLiveRfqAction = async (rfq: RfqRecord, status: 'quoted' | 'closed') => {
    if (!profile?.uid) return;
    setBusyId(rfq.id);
    setNotice('');
    setError('');
    try {
      await respondToLiveRfq({
        rfqId: rfq.id,
        status,
        supplierUid: profile.uid,
        supplierCompanyName: profile.companyName || profile.name || 'Supplier',
        supplierNote: status === 'quoted' ? 'Marked available by supplier' : 'Declined by supplier',
      });
      setNotice(`RFQ "${rfq.partName || rfq.query}" marked ${status}.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to update live RFQ.';
      console.error('EnquiriesPage handleLiveRfqAction failed:', err);
      setError(msg);
    } finally {
      setBusyId('');
    }
  };

  const filteredBuyerEnquiries = buyerEnquiries.filter(item => statusFilter === 'All' || item.status === statusFilter);
  const title = role === 'buyer' ? 'My Enquiries' : 'Incoming Buyer RFQs';
  return (
    <DashboardLayout forcedRole={role} title={view === 'enquiries' ? title : 'Conversation History'}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <span className="text-[11px] font-mono-tech uppercase tracking-wider text-[#00D5FF]">{role.toUpperCase()} WORKSPACE</span>
          <h2 className="mt-0.5 text-2xl font-bold font-display text-[#F5F7FF]">{view === 'enquiries' ? title : 'Conversation History'}</h2>
        </div>
        {view === 'enquiries' && (
          <button
            type="button"
            disabled={loading}
            onClick={() => void load()}
            className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh / Sync</span>
          </button>
        )}
      </div>

      {error && <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">{error}</div>}
      {notice && <div role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200">{notice}</div>}
      {view === 'enquiries' && loading && <p className="py-8 text-center text-sm text-slate-400">Loading your enquiries…</p>}

      {view === 'enquiries' && !loading && role === 'buyer' && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {['All','submitted','awaiting_upload'].map(status => (
              <button
                key={status}
                onClick={()=>setStatusFilter(status)}
                className={`rounded-xl border px-3 py-1.5 text-xs ${statusFilter===status?'border-[#00D5FF] bg-[#00D5FF]/15 text-[#00D5FF]':'border-white/10 bg-[#0C1324] text-[#9AA9C2]'}`}
              >
                {status==='All'?'All':status.replace('_',' ')}
              </button>
            ))}
          </div>
          {filteredBuyerEnquiries.map(item => (
            <GlassCard key={item.id} className="space-y-2 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono-tech text-xs text-[#00D5FF]">{item.enquiryId}</span>
                <span className="rounded-full border border-[#22C98A]/30 bg-[#22C98A]/10 px-2.5 py-1 text-[10px] uppercase text-[#22C98A]">{item.status}</span>
              </div>
              <h3 className="text-sm font-semibold text-[#F5F7FF]">{item.modelNumber || 'Part requirement'}</h3>
              <p className="text-xs text-[#9AA9C2]">{item.partNumber ? `Part number: ${item.partNumber} · ` : ''}{item.brand ? `Brand: ${item.brand} · ` : ''}Required quantity: {item.quantity}</p>
              <p className="whitespace-pre-wrap text-xs text-[#9AA9C2]">{item.description}</p>
              <div className="flex flex-wrap justify-between gap-2 text-[11px] text-[#9AA9C2]">
                <span>Created: {formatDate(item.createdAt)}</span>
                <span>{item.photo?.verified ? 'Verified photo attached' : 'No verified photo'}</span>
              </div>
            </GlassCard>
          ))}
          {filteredBuyerEnquiries.length===0 && (
            <GlassCard className="space-y-3 p-8 text-center">
              <ClipboardList className="mx-auto h-8 w-8 text-[#00D5FF]"/>
              <p className="text-sm text-[#F5F7FF]">No enquiries found.</p>
              <Link to="/buyer/agent" className="inline-flex rounded-xl bg-[#397BFF] px-4 py-2 text-xs font-semibold text-white">Create a spare-part enquiry</Link>
            </GlassCard>
          )}
        </div>
      )}

      {view === 'enquiries' && role === 'supplier' && (
        <div className="space-y-3">
          {liveRfqs.length > 0 && (
            <GlassCard className="space-y-3 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-[#F5F7FF]">Live Open Buyer RFQs ({liveRfqs.length})</h3>
                <span className="text-[11px] font-mono-tech text-[#06B6D4]">REAL-TIME FIRESTORE</span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {liveRfqs.slice(0, 20).map((rfq) => (
                  <div key={rfq.id} className="pb-subcard rounded-xl p-3.5 text-xs space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#F5F7FF]">{rfq.partName || rfq.query}</span>
                      <span className="rounded-full border border-cyan-400/30 bg-cyan-500/10 px-2 py-0.5 text-[10px] uppercase text-[#06B6D4]">{rfq.status}</span>
                    </div>
                    <p className="text-[11px] text-slate-400">
                      Qty {rfq.quantity} · {rfq.buyerEmail || 'Buyer'}{rfq.hubAddress ? ` · ${rfq.hubAddress}` : ''}
                    </p>
                    {(rfq.status === 'pending' || rfq.status === 'open' || rfq.status === 'requested' || rfq.status === 'calling') && (
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={busyId === rfq.id}
                          onClick={() => void handleLiveRfqAction(rfq, 'quoted')}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/20 border border-emerald-400/35 px-2.5 py-1 text-[10px] font-semibold text-emerald-200 cursor-pointer disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-3 h-3" /> Available
                        </button>
                        <button
                          type="button"
                          disabled={busyId === rfq.id}
                          onClick={() => void handleLiveRfqAction(rfq, 'closed')}
                          className="inline-flex items-center gap-1 rounded-lg bg-rose-500/15 border border-rose-400/30 px-2.5 py-1 text-[10px] font-semibold text-rose-200 cursor-pointer disabled:opacity-50"
                        >
                          <XCircle className="w-3 h-3" /> Decline
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </GlassCard>
          )}

          {supplierRequests.map(record => (
            <GlassCard key={record.id} className="space-y-2 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono-tech text-xs text-[#00D5FF]">{record.quoteId||record.id}</span>
                <span className="text-[10px] uppercase text-amber-200">{String(record.status || 'requested').toUpperCase()}</span>
              </div>
              <h3 className="text-sm font-semibold text-[#F5F7FF]">{record.productName||'Product request'} {record.partNumber?`(${record.partNumber})`:''} {record.brand?`· ${record.brand}`:''}</h3>
              <p className="text-xs text-[#9AA9C2]">Buyer: {record.buyerCompanyName||'Buyer account'} · Quantity: {record.requestedQuantity??'—'}{record.deliveryLocation?` · Delivery: ${record.deliveryLocation}`:''}{record.requiredByDate?` · Needed by: ${record.requiredByDate}`:''}</p>
              <p className="text-xs text-[#9AA9C2]">{record.requirementSummary||'No additional requirement notes.'}</p>
              <p className="text-[11px] text-[#9AA9C2]">Received: {formatDate(record.createdAt)}</p>
            </GlassCard>
          ))}

          {!loading && supplierRequests.length===0 && liveRfqs.length===0 && (
            <GlassCard className="space-y-2 p-8 text-center">
              <FileText className="mx-auto h-8 w-8 text-[#00D5FF]"/>
              <p className="text-sm text-[#F5F7FF]">No pending quotation requests.</p>
              <Link to="/supplier/quotations" className="text-xs text-[#00D5FF] hover:underline">View quotations and orders</Link>
            </GlassCard>
          )}
        </div>
      )}

      {view !== 'enquiries' && (
        <GlassCard className="space-y-3 p-7 text-center">
          <h3 className="text-sm font-semibold text-[#F5F7FF]">Saved Agent Conversations</h3>
          <p className="text-xs text-[#9AA9C2]">View and continue saved AI Agent conversations directly inside your AI Agent workspace.</p>
          <Link to={role==='buyer'?'/buyer/agent':'/supplier/agent'} className="inline-flex rounded-xl bg-[#397BFF] px-4 py-2 text-xs font-semibold text-white">Open AI Agent</Link>
        </GlassCard>
      )}
    </DashboardLayout>
  );
};
