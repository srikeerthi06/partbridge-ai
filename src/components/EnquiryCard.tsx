import React from 'react';
import { Clock, CheckCircle, AlertTriangle, Eye } from 'lucide-react';
import { EnquiryItem } from '../types';
import { GlassCard } from './GlassCard';

interface EnquiryCardProps {
  enquiry: EnquiryItem;
  onView: (enq: EnquiryItem) => void;
  onApprove?: (id: string) => void;
  onEscalate?: (id: string) => void;
  mode?: 'buyer' | 'supplier';
}

export const EnquiryCard: React.FC<EnquiryCardProps> = ({
  enquiry,
  onView,
  onApprove,
  onEscalate,
  mode = 'supplier',
}) => {
  const statusColor =
    enquiry.status === 'Completed' || enquiry.status === 'Responses Received'
      ? 'border-[#22C98A]/35 bg-[#22C98A]/10 text-[#22C98A]'
      : enquiry.status === 'Escalated to Human'
      ? 'border-[#FFB547]/35 bg-[#FFB547]/10 text-[#FFB547]'
      : 'border-[#397BFF]/35 bg-[#397BFF]/10 text-[#00D5FF]';

  return (
    <GlassCard className="p-4 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono-tech text-xs text-[#00D5FF]">{enquiry.id}</span>
            <span className="text-xs text-[#9AA9C2]">• {enquiry.buyerCompany}</span>
          </div>
          <h4 className="mt-1 text-sm font-semibold text-[#F5F7FF]">{enquiry.partQuery}</h4>
        </div>
        <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${statusColor}`}>
          {enquiry.status}
        </span>
      </div>

      <div className="grid grid-cols-3 gap-2 rounded-xl bg-[#0C1324]/80 border border-white/5 p-2.5 text-xs">
        <div>
          <span className="text-[10px] text-[#9AA9C2] block">Part Number</span>
          <span className="font-mono-tech text-[#F5F7FF]">{enquiry.partNumber}</span>
        </div>
        <div>
          <span className="text-[10px] text-[#9AA9C2] block">Requested Qty</span>
          <span className="font-semibold text-[#F5F7FF]">{enquiry.quantity} pcs</span>
        </div>
        <div>
          <span className="text-[10px] text-[#9AA9C2] block">Received</span>
          <span className="text-[#9AA9C2] inline-flex items-center gap-1">
            <Clock className="w-3 h-3" />
            {enquiry.createdAt.split(' ')[1] || enquiry.createdAt}
          </span>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button
          onClick={() => onView(enquiry)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-[#F5F7FF] hover:bg-white/10 transition-colors cursor-pointer"
        >
          <Eye className="w-3.5 h-3.5" />
          View request
        </button>
        {mode === 'supplier' && onApprove && (
          <button
            onClick={() => onApprove(enquiry.id)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#22C98A]/15 border border-[#22C98A]/35 px-3 py-1.5 text-xs font-semibold text-[#22C98A] hover:bg-[#22C98A]/25 transition-colors cursor-pointer"
          >
            <CheckCircle className="w-3.5 h-3.5" />
            Approve response
          </button>
        )}
        {mode === 'supplier' && onEscalate && (
          <button
            onClick={() => onEscalate(enquiry.id)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#FFB547]/15 border border-[#FFB547]/35 px-3 py-1.5 text-xs font-semibold text-[#FFB547] hover:bg-[#FFB547]/25 transition-colors cursor-pointer"
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            Escalate to human
          </button>
        )}
      </div>
    </GlassCard>
  );
};
