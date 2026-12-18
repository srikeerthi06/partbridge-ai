import type {
  BuyerVoiceQuotationRecord,
  CallRecordView,
  PreparedCallSupplier,
} from '../firebase/functions';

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

export function maskPhoneDisplay(raw?: string | null): string {
  const value = String(raw || '').trim();
  if (!value) return 'Contact pending';
  if (value.includes('•') || value.includes('*') || value.toLowerCase().startsWith('simulated')) {
    return value;
  }
  const digits = value.replace(/\D/g, '');
  if (digits.length < 4) return 'Masked';
  const tail = digits.slice(-4);
  if (value.startsWith('+91') || (digits.startsWith('91') && digits.length >= 12)) {
    return `+91 ••••••${tail}`;
  }
  if (value.startsWith('+') && digits.length >= 11) {
    return `+${digits.slice(0, 2)} ••••••${tail}`;
  }
  return `••••••${tail}`;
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

export interface ProductQuotationGroup {
  productKey: string;
  productTitle: string;
  partNumber: string;
  brand: string;
  requestedQuantity: number;
  rows: BuyerVoiceQuotationRecord[];
}

export interface AiCollectionSummaryReport {
  productRequested: string;
  suppliersIdentified: number;
  callsAttempted: number;
  successfulCalls: number;
  supplierResponses: number;
  bestAvailablePrice: string;
  bestAvailability: string;
  fastestDelivery: string;
  importantRemarks: string[];
  missingInformation: string[];
  unansweredSuppliers: string[];
}

export interface TransparentRecommendation {
  lowestPrice: { supplier: string; value: string; reason: string } | null;
  fastestDelivery: { supplier: string; value: string; reason: string } | null;
  highestAvailability: { supplier: string; value: string; reason: string } | null;
  bestOverallMatch: { supplier: string; reason: string } | null;
}

export function groupVoiceQuotationsByProduct(
  records: BuyerVoiceQuotationRecord[],
): ProductQuotationGroup[] {
  const map = new Map<string, ProductQuotationGroup>();
  for (const r of records) {
    const cleanPart = (r.partNumber || '').trim();
    const cleanName = (r.productName || 'Spare Part').trim();
    const key = (r.productId || cleanPart || cleanName).toLowerCase();
    const existing = map.get(key);
    if (existing) {
      existing.rows.push(r);
    } else {
      map.set(key, {
        productKey: key,
        productTitle: cleanPart ? `${cleanName} (${cleanPart})` : cleanName,
        partNumber: cleanPart,
        brand: r.brand || '',
        requestedQuantity: r.requestedQuantity || 1,
        rows: [r],
      });
    }
  }
  return [...map.values()];
}

export function computeAiCollectionSummary(
  group: ProductQuotationGroup,
): AiCollectionSummaryReport {
  const rows = group.rows;
  const completedRows = rows.filter((r) => r.callStatus === 'completed');
  const respondingRows = rows.filter((r) => r.status === 'responded');
  const unansweredSuppliers = rows
    .filter((r) => r.status !== 'responded')
    .map((r) => `${r.supplierCompanyName} (${normalizeCallStatusLabel(r.callStatus)})`);

  const priced = respondingRows
    .filter((r): r is BuyerVoiceQuotationRecord & { unitPrice: number } =>
      typeof r.unitPrice === 'number' && Number.isFinite(r.unitPrice),
    )
    .sort((a, b) => a.unitPrice - b.unitPrice);

  const qtySorted = respondingRows
    .filter((r): r is BuyerVoiceQuotationRecord & { availableQuantity: number } =>
      typeof r.availableQuantity === 'number' && Number.isFinite(r.availableQuantity),
    )
    .sort((a, b) => b.availableQuantity - a.availableQuantity);

  const deliverySorted = respondingRows
    .filter((r): r is BuyerVoiceQuotationRecord & { deliveryTimeDays: number } =>
      typeof r.deliveryTimeDays === 'number' && Number.isFinite(r.deliveryTimeDays),
    )
    .sort((a, b) => a.deliveryTimeDays - b.deliveryTimeDays);

  const importantRemarks = rows
    .map((r) => r.supplierRemarks ? `${r.supplierCompanyName}: ${r.supplierRemarks}` : '')
    .filter(Boolean);

  const missingSet = new Set<string>();
  for (const r of rows) {
    if (r.unitPrice === null) missingSet.add(`${r.supplierCompanyName}: unit price`);
    if (r.availableQuantity === null) missingSet.add(`${r.supplierCompanyName}: available quantity`);
    if (r.deliveryTimeDays === null) missingSet.add(`${r.supplierCompanyName}: delivery time`);
    if (!r.warranty || r.warranty === 'unknown') missingSet.add(`${r.supplierCompanyName}: warranty`);
    if (!r.paymentTerms || r.paymentTerms === 'unknown') missingSet.add(`${r.supplierCompanyName}: payment terms`);
  }

  return {
    productRequested: group.productTitle,
    suppliersIdentified: rows.length,
    callsAttempted: rows.length,
    successfulCalls: completedRows.length,
    supplierResponses: respondingRows.length,
    bestAvailablePrice: priced.length > 0
      ? `${priced[0].currency} ${priced[0].unitPrice.toLocaleString()} (${priced[0].supplierCompanyName})`
      : 'No confirmed unit prices yet',
    bestAvailability: qtySorted.length > 0
      ? `${qtySorted[0].availableQuantity} unit(s) at ${qtySorted[0].supplierCompanyName}`
      : 'Not confirmed',
    fastestDelivery: deliverySorted.length > 0
      ? `${deliverySorted[0].deliveryTimeDays} day(s) (${deliverySorted[0].supplierCompanyName})`
      : 'Not confirmed',
    importantRemarks,
    missingInformation: [...missingSet].slice(0, 10),
    unansweredSuppliers,
  };
}

export function computeTransparentRecommendation(
  rows: BuyerVoiceQuotationRecord[],
): TransparentRecommendation {
  const responding = rows.filter((r) => r.status === 'responded');
  const priced = responding
    .filter((r): r is BuyerVoiceQuotationRecord & { unitPrice: number } =>
      typeof r.unitPrice === 'number' && Number.isFinite(r.unitPrice),
    )
    .sort((a, b) => a.unitPrice - b.unitPrice);

  const delivered = responding
    .filter((r): r is BuyerVoiceQuotationRecord & { deliveryTimeDays: number } =>
      typeof r.deliveryTimeDays === 'number' && Number.isFinite(r.deliveryTimeDays),
    )
    .sort((a, b) => a.deliveryTimeDays - b.deliveryTimeDays);

  const stocked = responding
    .filter((r): r is BuyerVoiceQuotationRecord & { availableQuantity: number } =>
      typeof r.availableQuantity === 'number' && Number.isFinite(r.availableQuantity),
    )
    .sort((a, b) => b.availableQuantity - a.availableQuantity);

  const lowestPrice = priced[0]
    ? {
        supplier: priced[0].supplierCompanyName,
        value: `${priced[0].currency} ${priced[0].unitPrice.toLocaleString()}`,
        reason: `Lowest collected unit price (${priced[0].currency} ${priced[0].unitPrice.toLocaleString()}) across ${priced.length} priced response(s).`,
      }
    : null;

  const fastestDelivery = delivered[0]
    ? {
        supplier: delivered[0].supplierCompanyName,
        value: `${delivered[0].deliveryTimeDays} day(s)`,
        reason: `Shortest stated delivery lead time (${delivered[0].deliveryTimeDays} day(s)).`,
      }
    : null;

  const highestAvailability = stocked[0]
    ? {
        supplier: stocked[0].supplierCompanyName,
        value: `${stocked[0].availableQuantity} unit(s)`,
        reason: `Largest reported stock (${stocked[0].availableQuantity} unit(s), status: ${stocked[0].availability.replaceAll('_', ' ')}).`,
      }
    : null;

  let bestOverallMatch: { supplier: string; reason: string } | null = null;
  if (responding.length > 0) {
    const minPrice = priced[0]?.unitPrice ?? 1;
    const minDays = delivered[0]?.deliveryTimeDays ?? 1;
    const scored = responding.map((r) => {
      let score = 0;
      const parts: string[] = [];
      if (typeof r.unitPrice === 'number' && r.unitPrice > 0) {
        score += (minPrice / r.unitPrice) * 50;
        parts.push(`price ${r.currency} ${r.unitPrice.toLocaleString()}`);
      }
      if (typeof r.deliveryTimeDays === 'number') {
        score += ((minDays + 1) / (r.deliveryTimeDays + 1)) * 30;
        parts.push(`${r.deliveryTimeDays}d delivery`);
      }
      if (typeof r.availableQuantity === 'number' && r.availableQuantity >= (r.requestedQuantity || 1)) {
        score += 20;
        parts.push(`${r.availableQuantity} qty available`);
      }
      return { row: r, score, parts };
    }).sort((a, b) => b.score - a.score);

    const best = scored[0];
    bestOverallMatch = {
      supplier: best.row.supplierCompanyName,
      reason: best.parts.length > 0
        ? `Best combined balance of ${best.parts.join(', ')}. Buyer approval is still required before ordering.`
        : 'Responded with availability; review full terms before formal confirmation.',
    };
  }

  return { lowestPrice, fastestDelivery, highestAvailability, bestOverallMatch };
}
