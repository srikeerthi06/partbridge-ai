import type { CallRecordView, PreparedCallSupplier } from '../firebase/functions';

export interface CallStatusSummary {
  total: number;
  queued: number;
  calling: number;
  connected: number;
  completed: number;
  noAnswer: number;
  failed: number;
  cancelled: number;
}

export interface SupplierCallComparisonRow {
  callId: string;
  listingId: string;
  supplierName: string;
  availability: string;
  quantityConfirmed: string;
  priceQuoted: string;
  deliveryEstimate: string;
  supplierNotes: string;
  callStatus: string;
  rawStatus: string;
  isFormalQuotation: false;
}

export function normalizeCallStatusLabel(status: string): string {
  switch (status) {
    case 'queued':
      return 'Queued';
    case 'initiating':
    case 'ringing':
      return 'Calling';
    case 'connected':
      return 'Connected';
    case 'completed':
      return 'Completed';
    case 'no_answer':
    case 'busy':
    case 'rejected':
      return 'No answer';
    case 'failed':
      return 'Failed';
    case 'cancelled':
      return 'Cancelled';
    default:
      return status ? status.replaceAll('_', ' ') : 'Unknown';
  }
}

export function summarizeCallBatchStatuses(
  calls: Array<Pick<CallRecordView, 'status'>>,
): CallStatusSummary {
  const summary: CallStatusSummary = {
    total: calls.length,
    queued: 0,
    calling: 0,
    connected: 0,
    completed: 0,
    noAnswer: 0,
    failed: 0,
    cancelled: 0,
  };
  for (const call of calls) {
    switch (call.status) {
      case 'queued':
        summary.queued += 1;
        break;
      case 'initiating':
      case 'ringing':
        summary.calling += 1;
        break;
      case 'connected':
        summary.connected += 1;
        break;
      case 'completed':
        summary.completed += 1;
        break;
      case 'no_answer':
      case 'busy':
      case 'rejected':
        summary.noAnswer += 1;
        break;
      case 'failed':
        summary.failed += 1;
        break;
      case 'cancelled':
        summary.cancelled += 1;
        break;
      default:
        break;
    }
  }
  return summary;
}

export function selectListingIdsForCalling(
  visibleListingIds: string[],
  preparedSuppliers: PreparedCallSupplier[],
  currentSelection: string[] = [],
  maxBatchSize = 5,
): string[] {
  const cleanVisible = [...new Set(visibleListingIds.filter(Boolean))];
  if (cleanVisible.length === 0) return [];

  const eligibleSet = new Set(
    preparedSuppliers.filter((item) => item.aiCallEligible).map((item) => item.listingId),
  );
  const selectedEligible = currentSelection.filter(
    (id) => cleanVisible.includes(id) && eligibleSet.has(id),
  );
  if (selectedEligible.length > 0) {
    return selectedEligible.slice(0, maxBatchSize);
  }

  const preparedEligible = cleanVisible.filter((id) => eligibleSet.has(id));
  if (preparedEligible.length > 0) {
    return preparedEligible.slice(0, maxBatchSize);
  }

  if (currentSelection.length > 0) {
    const validSelected = currentSelection.filter((id) => cleanVisible.includes(id));
    if (validSelected.length > 0) {
      return validSelected.slice(0, maxBatchSize);
    }
  }

  return cleanVisible.slice(0, maxBatchSize);
}

function formatAvailabilityLabel(availability: string | undefined): string {
  if (!availability || availability === 'unknown') return 'Unconfirmed';
  return availability.replaceAll('_', ' ');
}

export function buildCallComparisonRows(calls: CallRecordView[]): SupplierCallComparisonRow[] {
  return calls.map((call) => {
    const ext = call.extracted;
    const currency = ext?.currency || 'INR';
    const availability = formatAvailabilityLabel(ext?.availability);
    const quantityConfirmed =
      ext && ext.availableQuantity !== null && ext.availableQuantity !== undefined
        ? `${ext.availableQuantity} unit(s)`
        : 'Unconfirmed';
    const priceQuoted =
      ext && ext.unitPrice !== null && ext.unitPrice !== undefined
        ? `${currency} ${ext.unitPrice}`
        : 'Unconfirmed';
    const deliveryEstimate =
      ext && ext.deliveryTimeDays !== null && ext.deliveryTimeDays !== undefined
        ? `${ext.deliveryTimeDays} day(s)`
        : 'Unconfirmed';
    const notesParts = [
      ext?.supplierNotes?.trim() || '',
      ext?.taxInfo?.trim() ? `Tax: ${ext.taxInfo.trim()}` : '',
      ext?.deliveryCharges !== null && ext?.deliveryCharges !== undefined
        ? `Freight: ${currency} ${ext.deliveryCharges}`
        : '',
    ].filter(Boolean);
    const supplierNotes = notesParts.length > 0
      ? notesParts.join(' · ')
      : call.callSummary || 'No supplier response recorded yet';

    return {
      callId: call.callId,
      listingId: call.listingId,
      supplierName: call.supplierCompanyName || 'Verified Supplier',
      availability,
      quantityConfirmed,
      priceQuoted,
      deliveryEstimate,
      supplierNotes,
      callStatus: normalizeCallStatusLabel(call.status),
      rawStatus: call.status,
      isFormalQuotation: false,
    };
  });
}
