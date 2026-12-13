import React, { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ClipboardList,
  Network,
  MessageSquare,
  FileText,
  Sparkles,
  Upload,
  Send,
  ArrowUpRight,
  CheckCircle2,
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { StatsCard } from '../components/StatsCard';
import { GlassCard } from '../components/GlassCard';
import { ActivityFeed } from '../components/ActivityFeed';
import { SupplierCard } from '../components/SupplierCard';
import { Modal } from '../components/Modal';
import { useApp } from '../context/AppContext';
import { PROCUREMENT_ANALYTICS_DATA } from '../data/demoData';
import { SupplierResponseItem } from '../types';

export const BuyerDashboard: React.FC = () => {
  const {
    user,
    enquiries,
    supplierAgents,
    responses,
    quotations,
    activities,
    submitBuyerEnquiry,
    requestQuotationFromResponse,
  } = useApp();

  const navigate = useNavigate();
  const fileRef = useRef<HTMLInputElement>(null);

  const [partQuery, setPartQuery] = useState(
    'Need 20 SKF 6205 bearings for an industrial motor.'
  );
  const [partNumber, setPartNumber] = useState('SKF-6205');
  const [quantity, setQuantity] = useState(20);
  const [specs, setSpecs] = useState('25x52x15mm, 2RS dual seals, C3 clearance');
  const [imageName, setImageName] = useState<string | undefined>(undefined);
  const [isSearching, setIsSearching] = useState(false);

  const [selectedResponse, setSelectedResponse] = useState<SupplierResponseItem | null>(null);
  const [contactModalResp, setContactModalResp] = useState<SupplierResponseItem | null>(null);
  const [contactMessage, setContactMessage] = useState('');
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 3500);
  };

  const handleAskBuyerAI = (e: React.FormEvent) => {
    e.preventDefault();
    if (!partQuery.trim() || isSearching) return;
    setIsSearching(true);
    setTimeout(() => {
      submitBuyerEnquiry({
        partQuery,
        partNumber: partNumber || 'SKF-6205',
        quantity,
        specifications: specs,
        imageAttachmentName: imageName,
      });
      setIsSearching(false);
      showToast('Buyer AI Agent dispatched enquiry & collected simulated supplier responses.');
    }, 900);
  };

  const handleRequestQuote = (resp: SupplierResponseItem) => {
    const q = requestQuotationFromResponse(resp);
    showToast(`Simulated quotation ${q.id} requested from ${resp.supplierName}.`);
  };

  const activeSuppliersCount = supplierAgents.filter((s) => s.status === 'online').length;
  const pendingQuotesCount = quotations.filter(
    (q) => q.status === 'Requested' || q.status === 'Submitted'
  ).length;

  return (
    <DashboardLayout forcedRole="buyer" title="Buyer AI Command Center">
      {toastMsg && (
        <div className="rounded-xl border border-[#22C98A]/40 bg-[#22C98A]/15 px-4 py-3 text-xs font-medium text-[#22C98A] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{toastMsg}</span>
        </div>
      )}

      {/* Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="text-[11px] font-mono-tech uppercase tracking-wider text-[#00D5FF]">
            {user?.companyName || 'Apex Precision Manufacturing Ltd.'} • Demo Mode
          </span>
          <h2 className="text-2xl font-bold font-display text-[#F5F7FF] mt-0.5">
            Buyer Procurement Command Center
          </h2>
        </div>
        <Link
          to="/buyer/agent"
          className="glow-button inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#397BFF] to-[#00D5FF] px-4 py-2.5 text-xs font-semibold text-white self-start"
        >
          <Sparkles className="w-4 h-4" />
          Open Dedicated Buyer AI Agent
          <ArrowUpRight className="w-4 h-4" />
        </Link>
      </div>

      {/* Dashboard Statistics */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatsCard
          label="Total Enquiries"
          value={enquiries.length}
          icon={ClipboardList}
          accent="blue"
          helper="Demo procurement requests"
        />
        <StatsCard
          label="Active Suppliers"
          value={activeSuppliersCount}
          icon={Network}
          accent="cyan"
          helper="Online supplier AI agents"
        />
        <StatsCard
          label="Responses Received"
          value={responses.length}
          icon={MessageSquare}
          accent="emerald"
          helper="Simulated agent responses"
        />
        <StatsCard
          label="Pending Quotations"
          value={pendingQuotesCount}
          icon={FileText}
          accent="amber"
          helper="Awaiting buyer/supplier action"
        />
      </div>

      {/* Main Row: AI Search Panel + Agent Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* A. AI SEARCH PANEL */}
        <GlassCard glowColor="cyan" className="lg:col-span-7 p-6">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="text-lg font-bold font-display text-[#F5F7FF]">
                What spare part are you looking for?
              </h3>
              <p className="text-xs text-[#9AA9C2] mt-0.5">
                Buyer AI parses part numbers, technical specs & reference photos to query supplier agents.
              </p>
            </div>
            <span className="rounded-full bg-[#397BFF]/15 border border-[#397BFF]/35 px-2.5 py-0.5 text-[10px] font-mono-tech text-[#00D5FF]">
              AI SEARCH
            </span>
          </div>

          <form onSubmit={handleAskBuyerAI} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-[#9AA9C2] mb-1">
                Spare Part Requirement / Description
              </label>
              <textarea
                rows={2}
                value={partQuery}
                onChange={(e) => setPartQuery(e.target.value)}
                placeholder="Need 20 SKF 6205 bearings for an industrial motor."
                className="w-full rounded-xl border border-white/15 bg-[#0C1324] px-3.5 py-2.5 text-sm text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#9AA9C2] mb-1">
                  Model / Part Number
                </label>
                <input
                  type="text"
                  value={partNumber}
                  onChange={(e) => setPartNumber(e.target.value)}
                  placeholder="SKF-6205"
                  className="w-full rounded-xl border border-white/15 bg-[#0C1324] px-3 py-2 text-xs font-mono-tech text-[#00D5FF] focus:border-[#00D5FF] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#9AA9C2] mb-1">Quantity</label>
                <input
                  type="number"
                  min={1}
                  value={quantity}
                  onChange={(e) => setQuantity(Math.max(1, Number(e.target.value)))}
                  className="w-full rounded-xl border border-white/15 bg-[#0C1324] px-3 py-2 text-xs text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#9AA9C2] mb-1">
                  Image Upload (Optional)
                </label>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => setImageName(e.target.files?.[0]?.name)}
                />
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-dashed border-[#397BFF]/45 bg-[#0C1324] px-3 py-2 text-xs text-[#9AA9C2] hover:text-white hover:border-[#00D5FF] cursor-pointer truncate"
                >
                  <Upload className="w-3.5 h-3.5 text-[#00D5FF]" />
                  {imageName || 'Upload Part Photo'}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#9AA9C2] mb-1">
                Technical Specifications
              </label>
              <input
                type="text"
                value={specs}
                onChange={(e) => setSpecs(e.target.value)}
                placeholder="Bore diameter, voltage, seal type, clearance..."
                className="w-full rounded-xl border border-white/15 bg-[#0C1324] px-3.5 py-2 text-xs text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <button
                type="submit"
                disabled={isSearching}
                className="glow-button inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#397BFF] to-[#00D5FF] px-5 py-2.5 text-sm font-semibold text-white cursor-pointer disabled:opacity-60"
              >
                <Send className="w-4 h-4" />
                {isSearching ? 'Contacting Supplier Agents...' : 'Ask Buyer AI Agent'}
              </button>
              <button
                type="button"
                onClick={() => navigate(`/buyer/agent?q=${encodeURIComponent(partQuery)}`)}
                className="text-xs text-[#00D5FF] hover:underline cursor-pointer"
              >
                Continue in Agent Chat →
              </button>
            </div>
          </form>
        </GlassCard>

        {/* B. AGENT ACTIVITY */}
        <div className="lg:col-span-5">
          <ActivityFeed activities={activities} title="Buyer Agent Activity" limit={5} />
        </div>
      </div>

      {/* C. SUPPLIER RESPONSE CARDS */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-lg font-bold font-display text-[#F5F7FF]">
              Supplier Response Comparison
            </h3>
            <p className="text-xs text-[#9AA9C2]">
              Simulated responses from supplier AI agents. Compatibility & stock reflect demo data state only.
            </p>
          </div>
          <span className="rounded-full border border-[#FFB547]/35 bg-[#FFB547]/10 px-3 py-1 text-[10px] font-mono-tech text-[#FFB547]">
            DEMO SUPPLIER RESPONSES
          </span>
        </div>

        {isSearching ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-56 rounded-2xl border border-white/10 bg-[#111B30]/60 animate-pulse p-5"
              />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {responses.slice(0, 6).map((resp) => (
              <SupplierCard
                key={resp.id}
                response={resp}
                onViewDetails={setSelectedResponse}
                onRequestQuotation={handleRequestQuote}
                onContactSupplier={(r) => {
                  setContactModalResp(r);
                  setContactMessage(
                    `Hello ${r.supplierName}, requesting confirmation on ${r.partNumber} (${r.requestedQuantity} pcs).`
                  );
                }}
              />
            ))}
          </div>
        )}
      </div>

      {/* Bottom Row: Recent Enquiries Table + Analytics Chart */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* D. RECENT ENQUIRIES */}
        <GlassCard className="lg:col-span-7 p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-base font-bold font-display text-[#F5F7FF]">Recent Enquiries</h3>
            <Link to="/buyer/enquiries" className="text-xs text-[#00D5FF] hover:underline">
              View all
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 text-[11px] font-mono-tech uppercase text-[#9AA9C2]">
                  <th className="py-2.5 pr-3">Request ID</th>
                  <th className="py-2.5 pr-3">Part</th>
                  <th className="py-2.5 pr-3">Qty</th>
                  <th className="py-2.5 pr-3">Responses</th>
                  <th className="py-2.5 pr-3">Status</th>
                  <th className="py-2.5">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {enquiries.slice(0, 6).map((enq) => (
                  <tr key={enq.id} className="hover:bg-white/[0.03]">
                    <td className="py-3 pr-3 font-mono-tech text-[#00D5FF]">{enq.id}</td>
                    <td className="py-3 pr-3">
                      <p className="font-medium text-[#F5F7FF]">{enq.partNumber}</p>
                      <p className="text-[11px] text-[#9AA9C2] line-clamp-1">{enq.partQuery}</p>
                    </td>
                    <td className="py-3 pr-3 text-[#F5F7FF]">{enq.quantity}</td>
                    <td className="py-3 pr-3 text-[#22C98A] font-semibold">{enq.responsesCount}</td>
                    <td className="py-3 pr-3">
                      <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] text-[#F5F7FF]">
                        {enq.status}
                      </span>
                    </td>
                    <td className="py-3 text-[11px] text-[#9AA9C2] whitespace-nowrap">
                      {enq.createdAt.split(' ')[0]}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </GlassCard>

        {/* Analytics Chart */}
        <GlassCard className="lg:col-span-5 p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-base font-bold font-display text-[#F5F7FF]">
                Agent Throughput (Demo)
              </h3>
              <p className="text-xs text-[#9AA9C2]">Weekly enquiries vs automated supplier replies</p>
            </div>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={PROCUREMENT_ANALYTICS_DATA}>
                <defs>
                  <linearGradient id="buyerBlue" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#397BFF" stopOpacity={0.45} />
                    <stop offset="95%" stopColor="#397BFF" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="buyerCyan" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#00D5FF" stopOpacity={0.4} />
                    <stop offset="95%" stopColor="#00D5FF" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                <XAxis dataKey="day" stroke="#9AA9C2" fontSize={11} />
                <YAxis stroke="#9AA9C2" fontSize={11} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0C1324',
                    borderColor: 'rgba(57,123,255,0.35)',
                    borderRadius: '12px',
                    fontSize: '12px',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="autoResponses"
                  name="Supplier AI Replies"
                  stroke="#00D5FF"
                  fill="url(#buyerCyan)"
                />
                <Area
                  type="monotone"
                  dataKey="enquiries"
                  name="Buyer Enquiries"
                  stroke="#397BFF"
                  fill="url(#buyerBlue)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </GlassCard>
      </div>

      {/* Supplier Response Details Modal */}
      <Modal
        isOpen={Boolean(selectedResponse)}
        onClose={() => setSelectedResponse(null)}
        title={`Response Details — ${selectedResponse?.supplierName || ''}`}
        subtitle={`${selectedResponse?.partNumber} • Agent ${selectedResponse?.agentId}`}
      >
        {selectedResponse && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 rounded-xl bg-[#070B16] p-4 border border-white/10">
              <div>
                <span className="text-[#9AA9C2]">Available Stock (Demo)</span>
                <p className="text-sm font-bold text-[#22C98A] mt-0.5">
                  {selectedResponse.availableQuantity} units
                </p>
              </div>
              <div>
                <span className="text-[#9AA9C2]">Demo Unit Price</span>
                <p className="text-sm font-bold text-[#F5F7FF] mt-0.5">
                  ₹{selectedResponse.unitPrice.toLocaleString()}
                </p>
              </div>
              <div>
                <span className="text-[#9AA9C2]">Compatibility Status</span>
                <p className="text-[#F5F7FF] font-medium mt-0.5">
                  {selectedResponse.compatibilityStatus}
                </p>
              </div>
              <div>
                <span className="text-[#9AA9C2]">Verification Status</span>
                <p className="text-[#00D5FF] font-medium mt-0.5">
                  {selectedResponse.verificationStatus}
                </p>
              </div>
            </div>
            <p className="text-[#9AA9C2] leading-relaxed">{selectedResponse.notes}</p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => {
                  handleRequestQuote(selectedResponse);
                  setSelectedResponse(null);
                }}
                className="rounded-xl bg-[#397BFF] px-4 py-2 text-xs font-semibold text-white cursor-pointer"
              >
                Request Simulated Quotation
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Contact Supplier Modal */}
      <Modal
        isOpen={Boolean(contactModalResp)}
        onClose={() => setContactModalResp(null)}
        title={`Contact ${contactModalResp?.supplierName || 'Supplier'}`}
        subtitle="Routed via PARTBRIDGE AI Demo Messaging"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            showToast(`Simulated message sent to ${contactModalResp?.supplierName}.`);
            setContactModalResp(null);
          }}
          className="space-y-4"
        >
          <textarea
            rows={4}
            value={contactMessage}
            onChange={(e) => setContactMessage(e.target.value)}
            className="w-full rounded-xl border border-white/15 bg-[#070B16] p-3 text-xs text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setContactModalResp(null)}
              className="rounded-xl border border-white/15 px-4 py-2 text-xs text-[#9AA9C2] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-xl bg-[#397BFF] px-4 py-2 text-xs font-semibold text-white cursor-pointer"
            >
              Send Demo Message
            </button>
          </div>
        </form>
      </Modal>
    </DashboardLayout>
  );
};
