import React from 'react';
import { Clock, CheckCircle2, AlertCircle, ShieldAlert, Eye, FileText, Mail } from 'lucide-react';
import { SupplierResponseItem } from '../types';
import { GlassCard } from './GlassCard';

interface SupplierCardProps {
  response: SupplierResponseItem;
  onViewDetails: (r: SupplierResponseItem) => void;
  onRequestQuotation: (r: SupplierResponseItem) => void;
  onContactSupplier: (r: SupplierResponseItem) => void;
}

export const SupplierCard: React.FC<SupplierCardProps> = ({
  response,
  onViewDetails,
  onRequestQuotation,
  onContactSupplier,
}) => {
  const isVerified = response.verificationStatus === 'Demo Inventory Verified';
  const isEscalated = response.verificationStatus === 'Escalated to Human';
  const sufficient = response.availableQuantity >= response.requestedQuantity;

  return (
    <GlassCard
      glowColor={isVerified ? 'emerald' : isEscalated ? 'amber' : 'blue'}
      className="p-5 flex flex-col justify-between gap-4"
    >
      <div>
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h4 className="text-sm font-semibold text-[#F5F7FF]">{response.supplierName}</h4>
              <span className="rounded-md bg-white/5 border border-white/10 px-2 py-0.5 text-[10px] font-mono-tech text-[#9AA9C2]">
                {response.agentId}
              </span>
            </div>
            <p className="mt-1 text-xs text-[#00D5FF] font-mono-tech">
              {response.partNumber} • {response.partName}
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium shrink-0 ${
              isVerified
                ? 'border-[#22C98A]/35 bg-[#22C98A]/10 text-[#22C98A]'
                : isEscalated
                ? 'border-[#FFB547]/35 bg-[#FFB547]/10 text-[#FFB547]'
                : 'border-[#397BFF]/35 bg-[#397BFF]/10 text-[#00D5FF]'
            }`}
          >
            {isVerified ? (
              <CheckCircle2 className="w-3 h-3" />
            ) : isEscalated ? (
              <ShieldAlert className="w-3 h-3" />
            ) : (
              <AlertCircle className="w-3 h-3" />
            )}
            {response.verificationStatus}
          </span>
        </div>

        <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-xl border border-white/5 bg-[#0C1324]/80 p-3">
          <div>
            <p className="text-[10px] uppercase text-[#9AA9C2]">Available Qty</p>
            <p
              className={`text-sm font-bold mt-0.5 ${
                sufficient ? 'text-[#22C98A]' : 'text-[#FFB547]'
              }`}
            >
              {response.availableQuantity} pcs
            </p>
          </div>
          <div>
            <p className="text-[10px] uppercase text-[#9AA9C2]">Demo Price</p>
            <p className="text-sm font-bold text-[#F5F7FF] mt-0.5">
              ₹{response.unitPrice.toLocaleString()}/pc
            </p>
          </div>
          <div>
            <p className="text-[10px] uppercase text-[#9AA9C2]">Est. Delivery</p>
            <p className="text-xs font-medium text-[#F5F7FF] mt-1">{response.estimatedDelivery}</p>
          </div>
          <div>
            <p className="text-[10px] uppercase text-[#9AA9C2]">Agent Latency</p>
            <p className="text-xs font-mono-tech text-[#00D5FF] mt-1 inline-flex items-center gap-1">
              <Clock className="w-3 h-3" />
              {response.responseTime}
            </p>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-[#9AA9C2]">
            Compatibility:{' '}
            <strong className="text-[#F5F7FF] font-medium">{response.compatibilityStatus}</strong>
          </span>
        </div>
        {response.notes && (
          <p className="mt-2 text-xs text-[#9AA9C2] leading-relaxed">{response.notes}</p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/10">
        <button
          onClick={() => onViewDetails(response)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-[#F5F7FF] hover:bg-white/10 transition-colors cursor-pointer"
        >
          <Eye className="w-3.5 h-3.5" />
          View details
        </button>
        <button
          onClick={() => onRequestQuotation(response)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#397BFF] hover:bg-[#2b68eb] px-3 py-1.5 text-xs font-semibold text-white transition-colors cursor-pointer"
        >
          <FileText className="w-3.5 h-3.5" />
          Request quotation
        </button>
        <button
          onClick={() => onContactSupplier(response)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#00D5FF]/30 bg-[#00D5FF]/10 px-3 py-1.5 text-xs font-medium text-[#00D5FF] hover:bg-[#00D5FF]/20 transition-colors cursor-pointer"
        >
          <Mail className="w-3.5 h-3.5" />
          Contact supplier
        </button>
      </div>
    </GlassCard>
  );
};
