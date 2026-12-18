export type ProcurementLifecycleStatus =
  | 'request_submitted'
  | 'supplier_discovery_pending'
  | 'supplier_contacted'
  | 'supplier_responded'
  | 'quotation_received'
  | 'awaiting_approval'
  | 'pending_supplier_acceptance'
  | 'confirmed'
  | 'rejected'
  | 'rejected_by_supplier'
  | 'cancelled';

export interface StatusPresentation {
  label: string;
  badgeClass: string;
}

export function getProcurementStatusMeta(status: string): StatusPresentation {
  switch (status) {
    case 'request_submitted':
      return {
        label: 'Request submitted',
        badgeClass: 'border-sky-400/35 bg-sky-400/10 text-sky-200',
      };
    case 'supplier_discovery_pending':
      return {
        label: 'Supplier discovery pending',
        badgeClass: 'border-amber-400/35 bg-amber-400/10 text-amber-200',
      };
    case 'supplier_contacted':
      return {
        label: 'Supplier contacted',
        badgeClass: 'border-cyan-400/35 bg-cyan-400/10 text-cyan-200',
      };
    case 'supplier_responded':
      return {
        label: 'Supplier responded',
        badgeClass: 'border-indigo-400/35 bg-indigo-400/10 text-indigo-200',
      };
    case 'quotation_received':
      return {
        label: 'Quotation received',
        badgeClass: 'border-[#B197FF]/40 bg-[#875BFF]/15 text-[#D6C8FF]',
      };
    case 'awaiting_approval':
    case 'pending_supplier_acceptance':
      return {
        label: 'Awaiting approval',
        badgeClass: 'border-amber-400/35 bg-amber-400/10 text-amber-200',
      };
    case 'confirmed':
      return {
        label: 'Confirmed',
        badgeClass: 'border-[#22C98A]/40 bg-[#22C98A]/10 text-[#22C98A]',
      };
    case 'rejected':
    case 'rejected_by_supplier':
      return {
        label: 'Rejected',
        badgeClass: 'border-rose-400/30 bg-rose-400/10 text-rose-200',
      };
    case 'cancelled':
      return {
        label: 'Cancelled',
        badgeClass: 'border-slate-400/30 bg-slate-400/10 text-slate-300',
      };
    default:
      return {
        label: String(status || 'Unknown').replaceAll('_', ' '),
        badgeClass: 'border-white/15 bg-white/5 text-[#9AA9C2]',
      };
  }
}

export function getPresenceBadgeMeta(presenceStatus?: string): StatusPresentation {
  if (presenceStatus === 'online') {
    return {
      label: 'Online',
      badgeClass: 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200',
    };
  }
  if (presenceStatus === 'offline') {
    return {
      label: 'Offline',
      badgeClass: 'border-slate-400/30 bg-slate-500/15 text-slate-300',
    };
  }
  return {
    label: 'Presence unavailable',
    badgeClass: 'border-white/15 bg-white/5 text-[#9AA9C2]',
  };
}

export function getAvailabilityLabel(availability?: string): string {
  switch (availability) {
    case 'in_stock':
      return 'In stock';
    case 'limited':
      return 'Limited stock';
    case 'out_of_stock':
      return 'Out of stock';
    default:
      return 'Check with supplier';
  }
}

export function isOrderConfirmedPurchase(status: string): boolean {
  return status === 'confirmed';
}

export const MAX_ORDER_CALL_ATTEMPTS = 3;

export function getCallStatusMeta(callStatus?: string): StatusPresentation {
  switch (callStatus) {
    case 'queued':
      return {
        label: 'Queued',
        badgeClass: 'border-white/20 bg-white/5 text-[#9AA9C2]',
      };
    case 'initiating':
      return {
        label: 'Initiating call',
        badgeClass: 'border-sky-400/35 bg-sky-400/10 text-sky-200',
      };
    case 'ringing':
      return {
        label: 'Ringing',
        badgeClass: 'border-blue-400/35 bg-blue-500/15 text-blue-200',
      };
    case 'connected':
      return {
        label: 'Connected',
        badgeClass: 'border-cyan-400/40 bg-cyan-500/15 text-cyan-200',
      };
    case 'completed':
      return {
        label: 'Completed',
        badgeClass: 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200',
      };
    case 'no_answer':
      return {
        label: 'Missed / No answer',
        badgeClass: 'border-amber-400/35 bg-amber-400/10 text-amber-200',
      };
    case 'busy':
      return {
        label: 'Line busy',
        badgeClass: 'border-amber-400/35 bg-amber-400/10 text-amber-200',
      };
    case 'failed':
      return {
        label: 'Failed',
        badgeClass: 'border-rose-400/35 bg-rose-500/15 text-rose-200',
      };
    case 'rejected':
      return {
        label: 'Rejected',
        badgeClass: 'border-rose-400/35 bg-rose-500/15 text-rose-200',
      };
    case 'cancelled':
      return {
        label: 'Cancelled',
        badgeClass: 'border-slate-400/30 bg-slate-500/15 text-slate-300',
      };
    case 'not_eligible':
      return {
        label: 'Not eligible',
        badgeClass: 'border-white/10 bg-white/5 text-[#9AA9C2]',
      };
    case 'waiting_for_authorization':
      return {
        label: 'Waiting for authorization',
        badgeClass: 'border-[#B197FF]/35 bg-[#875BFF]/10 text-[#D6C8FF]',
      };
    default:
      return {
        label: 'Not started',
        badgeClass: 'border-white/15 bg-white/5 text-[#9AA9C2]',
      };
  }
}

export function isCallRetryable(callStatus?: string, attempts?: number): boolean {
  if (!['failed', 'no_answer', 'busy', 'cancelled'].includes(callStatus || '')) {
    return false;
  }
  return Number(attempts || 0) < MAX_ORDER_CALL_ATTEMPTS;
}

export function formatExtractedField(
  value: string | number | null | undefined,
  suffix = '',
): string {
  if (value === null || value === undefined) return 'Unknown';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return 'Unknown';
    return suffix ? `${value}${suffix}` : String(value);
  }
  const clean = value.trim();
  if (!clean || clean.toLowerCase() === 'unknown') return 'Unknown';
  return suffix ? `${clean}${suffix}` : clean;
}
