import React, { useState } from 'react';
import { CheckCircle2, Network, Search, ShieldCheck } from 'lucide-react';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { EnquiryCard } from '../components/EnquiryCard';
import { ActivityFeed } from '../components/ActivityFeed';
import { GlassCard } from '../components/GlassCard';
import { Modal } from '../components/Modal';
import { useApp } from '../context/AppContext';
import { EnquiryItem, UserRole } from '../types';

interface EnquiriesPageProps {
  role: UserRole;
  view?: 'enquiries' | 'network' | 'activity' | 'conversations';
}

export const EnquiriesPage: React.FC<EnquiriesPageProps> = ({ role, view = 'enquiries' }) => {
  const {
    enquiries,
    supplierAgents,
    activities,
    approveIncomingEnquiry,
    escalateEnquiryToHuman,
  } = useApp();

  const [selected, setSelected] = useState<EnquiryItem | null>(null);
  const [statusFilter, setStatusFilter] = useState('All');
  const [supplierSearch, setSupplierSearch] = useState('');
  const [toast, setToast] = useState<string | null>(null);

  const notify = (m: string) => {
    setToast(m);
    setTimeout(() => setToast(null), 3000);
  };

  const titleMap = {
    enquiries: role === 'buyer' ? 'My Enquiries' : 'Incoming Buyer Enquiries',
    network: 'Suppliers Directory (Demo)',
    activity: 'Autonomous Agent Activity Log',
    conversations: 'Supplier Agent Conversations (Demo)',
  };

  const filteredEnquiries = enquiries.filter(
    (e) => statusFilter === 'All' || e.status === statusFilter
  );

  const filteredSuppliers = supplierAgents.filter((agent) => {
    const q = supplierSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      agent.companyName.toLowerCase().includes(q) ||
      agent.location.toLowerCase().includes(q) ||
      agent.specialties.some((sp) => sp.toLowerCase().includes(q))
    );
  });

  return (
    <DashboardLayout forcedRole={role} title={titleMap[view]}>
      {toast && (
        <div className="rounded-xl border border-[#22C98A]/40 bg-[#22C98A]/15 px-4 py-3 text-xs font-medium text-[#22C98A] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      <div>
        <span className="text-[11px] font-mono-tech uppercase tracking-wider text-[#00D5FF]">
          {role.toUpperCase()} PORTAL • SIMULATED DATA
        </span>
        <h2 className="text-2xl font-bold font-display text-[#F5F7FF] mt-0.5">
          {titleMap[view]}
        </h2>
      </div>

      {view === 'network' && (
        <div className="space-y-4">
          <div className="relative max-w-md">
            <Search className="w-4 h-4 text-[#9AA9C2] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={supplierSearch}
              onChange={(e) => setSupplierSearch(e.target.value)}
              placeholder="Search suppliers by company, category, or city..."
              aria-label="Search suppliers"
              className="w-full rounded-xl border border-white/15 bg-[#0C1324] pl-10 pr-4 py-2.5 text-xs text-[#F5F7FF] placeholder-[#9AA9C2]/70 focus:border-[#00D5FF] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredSuppliers.map((agent) => (
              <GlassCard
                key={agent.id}
                glowColor={agent.status === 'online' ? 'emerald' : 'amber'}
                className="p-5 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="font-mono-tech text-[11px] text-[#00D5FF]">{agent.agentId}</span>
                    <h3 className="text-sm font-bold text-[#F5F7FF] mt-0.5">{agent.companyName}</h3>
                    <p className="text-xs text-[#9AA9C2]">{agent.location}</p>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10px] font-mono-tech uppercase border ${
                      agent.status === 'online'
                        ? 'border-[#22C98A]/40 bg-[#22C98A]/10 text-[#22C98A]'
                        : 'border-[#FFB547]/40 bg-[#FFB547]/10 text-[#FFB547]'
                    }`}
                  >
                    {agent.status}
                  </span>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {agent.specialties.map((sp) => (
                    <span
                      key={sp}
                      className="rounded-lg border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] text-[#9AA9C2]"
                    >
                      {sp}
                    </span>
                  ))}
                </div>

                <div className="grid grid-cols-3 gap-2 rounded-xl bg-[#0C1324] p-2.5 text-[11px] border border-white/5">
                  <div>
                    <span className="text-[#9AA9C2] block">Location</span>
                    <span className="text-[#F5F7FF]">{agent.location}</span>
                  </div>
                  <div>
                    <span className="text-[#9AA9C2] block">Latency</span>
                    <span className="text-[#00D5FF]">{agent.responseTimeSec}s</span>
                  </div>
                  <div>
                    <span className="text-[#9AA9C2] block">Auto Rate</span>
                    <span className="text-[#22C98A]">{agent.automaticRate}%</span>
                  </div>
                </div>

                <div className="flex items-center justify-between text-[11px] pt-1">
                  <span className="inline-flex items-center gap-1 text-[#9AA9C2]">
                    <Network className="w-3.5 h-3.5 text-[#397BFF]" />
                    Demo Reliability: {agent.reliabilityScore}%
                  </span>
                  {agent.verifiedSupplierBadge ? (
                    <span className="inline-flex items-center gap-1 text-[#22C98A]">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      Demo Verified
                    </span>
                  ) : (
                    <span className="text-[#FFB547]">Unverified Profile</span>
                  )}
                </div>
              </GlassCard>
            ))}
          </div>

          {filteredSuppliers.length === 0 && (
            <GlassCard className="p-6 text-center text-xs text-[#9AA9C2]">
              No demo suppliers match &ldquo;{supplierSearch}&rdquo;.
            </GlassCard>
          )}
        </div>
      )}

      {role === 'supplier' && view === 'conversations' && (
        <ActivityFeed activities={activities} title={titleMap[view]} limit={20} />
      )}

      {view === 'enquiries' && (
        <>
          <div className="flex flex-wrap gap-2">
            {[
              'All',
              'Processing',
              'Responses Received',
              'Quotation Requested',
              'Escalated to Human',
              'Completed',
            ].map((st) => (
              <button
                key={st}
                onClick={() => setStatusFilter(st)}
                className={`rounded-xl border px-3 py-1.5 text-xs font-medium cursor-pointer ${
                  statusFilter === st
                    ? 'border-[#00D5FF] bg-[#00D5FF]/15 text-[#00D5FF]'
                    : 'border-white/10 bg-[#0C1324] text-[#9AA9C2]'
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {filteredEnquiries.map((enq) => (
              <EnquiryCard
                key={enq.id}
                enquiry={enq}
                mode={role}
                onView={setSelected}
                onApprove={(id) => {
                  approveIncomingEnquiry(id);
                  notify(`Approved response for ${id}.`);
                }}
                onEscalate={(id) => {
                  escalateEnquiryToHuman(id);
                  notify(`Escalated ${id} to human reviewer.`);
                }}
              />
            ))}
          </div>
        </>
      )}

      <Modal
        isOpen={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={`Enquiry ${selected?.id || ''}`}
        subtitle={selected?.buyerCompany}
      >
        {selected && (
          <div className="space-y-3 text-xs">
            <p className="text-sm font-semibold text-[#F5F7FF]">{selected.partQuery}</p>
            <div className="rounded-xl bg-[#070B16] border border-white/10 p-4 space-y-2">
              <p>
                <span className="text-[#9AA9C2]">Part Number:</span>{' '}
                <span className="font-mono-tech text-[#00D5FF]">{selected.partNumber}</span>
              </p>
              <p>
                <span className="text-[#9AA9C2]">Quantity:</span> {selected.quantity} units
              </p>
              <p>
                <span className="text-[#9AA9C2]">Specifications:</span> {selected.specifications}
              </p>
              <p>
                <span className="text-[#9AA9C2]">Status:</span> {selected.status}
              </p>
              <p>
                <span className="text-[#9AA9C2]">Created:</span> {selected.createdAt}
              </p>
              {selected.imageAttachmentName && (
                <p>
                  <span className="text-[#9AA9C2]">Photo Attachment:</span>{' '}
                  <span className="text-[#F5F7FF]">{selected.imageAttachmentName}</span>
                </p>
              )}
            </div>
          </div>
        )}
      </Modal>
    </DashboardLayout>
  );
};
