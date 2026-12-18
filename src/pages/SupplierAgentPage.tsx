import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Package, Inbox, AlertTriangle, Sparkles, RefreshCw, PhoneCall } from 'lucide-react';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { AgentChat, type ExternalAgentPrompt } from '../components/AgentChat';
import { GlassCard } from '../components/GlassCard';
import { useAuth } from '../context/AuthContext';
import {
  listSupplierCalls,
  listSupplierInventory,
  listTenantRecords,
  type CallRecordView,
  type TenantRecord,
} from '../firebase/functions';

type SupplierInventorySummary = {
  id: string;
  productName: string;
  partNumber: string;
  brand: string;
  quantity: number;
  unitPrice: number;
  currency: string;
  compatibleModels: string[];
  listed: boolean;
};

type SupplierRfqSummary = TenantRecord & {
  quoteId?: string;
  productName?: string;
  partNumber?: string;
  requestedQuantity?: number;
  buyerCompanyName?: string;
  createdAt?: number;
};

const QUICK_PROMPTS = [
  'Show my available inventory.',
  'Show my low-stock items.',
  'Which quotation requests have I received?',
  'Show the details of my latest quotation requests.',
];

export const SupplierAgentPage: React.FC = () => {
  const { profile } = useAuth();
  const [inventory, setInventory] = useState<SupplierInventorySummary[]>([]);
  const [rfqs, setRfqs] = useState<SupplierRfqSummary[]>([]);
  const [incomingCalls, setIncomingCalls] = useState<CallRecordView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [agentPrompt, setAgentPrompt] = useState<ExternalAgentPrompt | null>(null);

  const loadWorkspace = async () => {
    setLoading(true);
    setError('');
    try {
      const [invRes, quoteRes, callsRes] = await Promise.all([
        listSupplierInventory({ limit: 100 }),
        listTenantRecords({ kind: 'quotations', limit: 25 }),
        listSupplierCalls({ limit: 10 }),
      ]);
      setIncomingCalls(callsRes.calls || []);
      setInventory(
        invRes.records
          .filter((r) => r.status === 'active')
          .map((r) => ({
            id: r.id,
            productName: r.productName,
            partNumber: r.partNumber,
            brand: r.brand,
            quantity: r.quantity,
            unitPrice: r.unitPrice,
            currency: r.currency || 'INR',
            compatibleModels: Array.isArray(r.compatibleModels) ? r.compatibleModels : [],
            listed: r.listed !== false,
          })),
      );
      setRfqs((quoteRes.records as SupplierRfqSummary[]).filter((r) => r.status === 'requested'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load supplier workspace records.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadWorkspace();
  }, []);

  const totalUnits = inventory.reduce((sum, item) => sum + item.quantity, 0);
  const lowStockCount = inventory.filter((item) => item.quantity <= 5).length;

  return (
    <DashboardLayout forcedRole="supplier" title="Supplier AI Agent">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <span className="text-[11px] font-mono-tech uppercase tracking-wider text-[#B197FF]">
            {profile?.companyName || 'Supplier Workspace'} · PRIVATE COMPANY ACCOUNT
          </span>
          <h2 className="text-2xl font-bold font-display text-[#F5F7FF]">Supplier AI Agent</h2>
          <p className="max-w-3xl text-sm leading-6 text-[#9AA9C2]">
            Answers use only inventory and quotation records belonging to {profile?.companyName || 'your company'}. Chat assistance never sends quotations or edits stock without your explicit confirmation.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadWorkspace()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3.5 py-2 text-xs font-semibold text-[#F5F7FF] hover:bg-white/10 self-start disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Records
        </button>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <GlassCard className="p-4 flex items-center justify-between">
          <div>
            <p className="text-[11px] text-[#9AA9C2] uppercase font-mono-tech">Active Inventory</p>
            <p className="text-xl font-bold text-[#F5F7FF] mt-1">{loading ? '—' : `${inventory.length} SKUs`}</p>
            <p className="text-xs text-[#9AA9C2]">{loading ? 'Loading…' : `${totalUnits} total units`}</p>
          </div>
          <Package className="w-6 h-6 text-[#00D5FF]" />
        </GlassCard>
        <GlassCard className="p-4 flex items-center justify-between">
          <div>
            <p className="text-[11px] text-[#9AA9C2] uppercase font-mono-tech">Low Stock (≤5)</p>
            <p className="text-xl font-bold text-[#F5F7FF] mt-1">{loading ? '—' : lowStockCount}</p>
            <Link to="/supplier/inventory" className="text-xs text-[#00D5FF] hover:underline">Manage inventory</Link>
          </div>
          <AlertTriangle className="w-6 h-6 text-amber-300" />
        </GlassCard>
        <GlassCard className="p-4 flex items-center justify-between">
          <div>
            <p className="text-[11px] text-[#9AA9C2] uppercase font-mono-tech">Incoming RFQs</p>
            <p className="text-xl font-bold text-[#F5F7FF] mt-1">{loading ? '—' : rfqs.length}</p>
            <Link to="/supplier/enquiries" className="text-xs text-[#00D5FF] hover:underline">View incoming RFQs</Link>
          </div>
          <Inbox className="w-6 h-6 text-[#B197FF]" />
        </GlassCard>
      </div>

      <GlassCard className="p-4 space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-[#F5F7FF]">
          <Sparkles className="w-4 h-4 text-[#B197FF]" />
          <span>Ask your Supplier AI Agent</span>
        </div>
        <div className="flex flex-wrap gap-2">
          {QUICK_PROMPTS.map((prompt) => (
            <button
              key={prompt}
              type="button"
              onClick={() => setAgentPrompt({ id: Date.now(), text: prompt })}
              className="rounded-xl border border-white/10 bg-[#091222] px-3 py-1.5 text-xs text-slate-200 hover:border-[#B197FF]/50 hover:text-white transition-colors cursor-pointer"
            >
              {prompt}
            </button>
          ))}
        </div>
        {!loading && inventory.length === 0 && (
          <p className="text-xs text-[#9AA9C2]">No active inventory items found for your account yet. Add parts in Inventory Management to query stock and prices.</p>
        )}
      </GlassCard>

      <GlassCard className="p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#F5F7FF]">
            <PhoneCall className="w-4 h-4 text-[#00D5FF]" />
            <span>AI Verification Calls to Your Company ({incomingCalls.length})</span>
          </div>
          <Link to="/settings" className="text-[11px] text-[#00D5FF] hover:underline">Manage Call Opt-In Consent</Link>
        </div>
        {incomingCalls.length === 0 ? (
          <p className="text-xs text-[#9AA9C2]">No AI availability calls received yet. Suppliers must opt in under Settings before buyers can initiate AI calls.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {incomingCalls.slice(0, 4).map((call) => (
              <div key={call.callId} className="rounded-xl border border-white/10 bg-[#091222] p-3 text-xs space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-white">{call.buyerCompanyName || 'Buyer'} · {call.partNumber}</span>
                  <span className="rounded-full border border-white/15 px-2 py-0.5 text-[10px] uppercase text-cyan-200">
                    {call.isDemoMode ? 'SIMULATED · ' : ''}{call.status}
                  </span>
                </div>
                <p className="text-slate-300">{call.callSummary || `${call.productName} · Qty ${call.quantity}`}</p>
                <p className="text-[10px] text-slate-500">Advisory call record only — confirm formal quotes in Quotations.</p>
              </div>
            ))}
          </div>
        )}
      </GlassCard>

      <AgentChat title="Supplier AI Sales Agent" externalPrompt={agentPrompt} />
    </DashboardLayout>
  );
};
