import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  MapPin,
  PhoneCall,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Wifi,
  WifiOff,
  XCircle,
} from 'lucide-react';
import { formatDistanceKm } from '../utils/distance';
import {
  formatExtractedField,
  getAvailabilityLabel,
  getCallStatusMeta,
  getPresenceBadgeMeta,
  getProcurementStatusMeta,
  isCallRetryable,
} from '../utils/orderWorkflow';
import { LANGUAGE_OPTIONS, type AppLanguage } from '../utils/languages';
import type {
  CallMode,
  OrderDiscoverySupplier,
  RealTestCallReadiness,
} from '../firebase/functions';

export interface ProcurementOrderRecord {
  id: string;
  orderId?: string;
  buyerOrderRef?: string;
  supplierOrderRef?: string;
  recordType?: string;
  productName?: string;
  partNumber?: string;
  modelNumber?: string;
  brand?: string;
  description?: string;
  quantity?: number;
  unitPrice?: number;
  subtotalAmount?: number;
  deliveryCharges?: number;
  totalAmount?: number;
  currency?: string;
  leadTimeDays?: number;
  taxInfo?: string;
  termsAndConditions?: string;
  supplierCompanyName?: string;
  buyerCompanyName?: string;
  deliveryAddress?: string;
  rejectionReason?: string;
  cancellationReason?: string;
  status: string;
  discoveryStatus?: string;
  matchedSupplierCount?: number;
  discoverySuppliers?: OrderDiscoverySupplier[];
  selectedQuoteId?: string | null;
  selectedSupplierOrderId?: string | null;
  buyerApproved?: boolean;
  paymentStatus?: string;
  requestDateMs?: number;
  createdAt?: number;
  respondedAt?: number;
}

interface Props {
  order: ProcurementOrderRecord;
  busyId: string;
  buyerHasCoords: boolean;
  defaultLanguage?: AppLanguage;
  hasAgentApi?: boolean;
  realTestCallReadiness?: RealTestCallReadiness | null;
  onRefreshDiscovery: (orderId: string) => Promise<void>;
  onContactSuppliers: (orderId: string, supplierMatchIds: string[]) => Promise<void>;
  onStartOrderCalls?: (params: {
    orderId: string;
    supplierMatchIds: string[];
    language: AppLanguage;
    callMode: CallMode;
    testCallConfirmation?: boolean;
  }) => Promise<void>;
  onRetryOrderCall?: (params: {
    orderId: string;
    supplierOrderId: string;
    language: AppLanguage;
    callMode: CallMode;
    testCallConfirmation?: boolean;
  }) => Promise<void>;
  onApproveQuotation: (order: ProcurementOrderRecord, supplier: OrderDiscoverySupplier) => void;
  onCancelOrder: (orderId: string) => Promise<void>;
}

const money = (amount?: number | null, currency = 'INR') => {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return 'Unknown';
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${currency} ${amount.toLocaleString()}`;
  }
};

export const BuyerOrderDiscoverySection: React.FC<Props> = ({
  order,
  busyId,
  buyerHasCoords,
  defaultLanguage = 'mr-IN',
  hasAgentApi = false,
  realTestCallReadiness = null,
  onRefreshDiscovery,
  onContactSuppliers,
  onStartOrderCalls,
  onRetryOrderCall,
  onApproveQuotation,
  onCancelOrder,
}) => {
  const orderId = order.orderId || order.id;
  const suppliers = Array.isArray(order.discoverySuppliers) ? order.discoverySuppliers : [];

  const [selectedQuoteIds, setSelectedQuoteIds] = useState<string[]>([]);
  const [contactConfirmed, setContactConfirmed] = useState(false);

  const [selectedCallIds, setSelectedCallIds] = useState<string[]>([]);
  const [callLanguage, setCallLanguage] = useState<AppLanguage>(defaultLanguage);
  const [callMode, setCallMode] = useState<CallMode>('mock_demo');
  const [callAuthChecked, setCallAuthChecked] = useState(false);
  const [callDisclosureChecked, setCallDisclosureChecked] = useState(false);
  const [testCallConfirmed, setTestCallConfirmed] = useState(false);
  const [retryTargetId, setRetryTargetId] = useState<string | null>(null);
  const [openTranscripts, setOpenTranscripts] = useState<Record<string, boolean>>({});

  const isClosed =
    order.status === 'confirmed' ||
    order.status === 'cancelled' ||
    order.status === 'awaiting_approval';

  const contactableSuppliers = suppliers.filter(
    (s) =>
      !isClosed &&
      s.quotationStatus === 'not_started' &&
      s.discoveryStatus !== 'declined',
  );

  const callableSuppliers = suppliers.filter(
    (s) =>
      !isClosed &&
      s.callConsentEligible === true &&
      (!s.callStatus || s.callStatus === 'not_started') &&
      !s.callId,
  );

  const comparisonSuppliers = suppliers.filter(
    (s) =>
      s.quotationStatus === 'issued' ||
      Boolean(s.callExtracted) ||
      s.callStatus === 'completed',
  );

  const realProviderAvailable = Boolean(
    realTestCallReadiness?.providerReady && realTestCallReadiness?.allowlistConfigured,
  );

  const toggleQuoteSelect = (matchId: string) => {
    setSelectedQuoteIds((prev) =>
      prev.includes(matchId) ? prev.filter((id) => id !== matchId) : [...prev, matchId],
    );
  };

  const toggleCallSelect = (matchId: string) => {
    setSelectedCallIds((prev) => {
      if (prev.includes(matchId)) return prev.filter((id) => id !== matchId);
      if (callMode === 'real_test') return [matchId];
      return [...prev, matchId].slice(0, 5);
    });
  };

  const handleSendQuotes = async () => {
    if (selectedQuoteIds.length === 0 || !contactConfirmed || busyId) return;
    await onContactSuppliers(orderId, selectedQuoteIds);
    setSelectedQuoteIds([]);
    setContactConfirmed(false);
  };

  const handleStartCalls = async () => {
    if (
      !onStartOrderCalls ||
      selectedCallIds.length === 0 ||
      !callAuthChecked ||
      !callDisclosureChecked ||
      busyId
    ) {
      return;
    }
    if (callMode === 'real_test' && (selectedCallIds.length !== 1 || !testCallConfirmed)) {
      return;
    }
    await onStartOrderCalls({
      orderId,
      supplierMatchIds: selectedCallIds,
      language: callLanguage,
      callMode,
      testCallConfirmation: callMode === 'real_test' ? testCallConfirmed : false,
    });
    setSelectedCallIds([]);
    setCallAuthChecked(false);
    setCallDisclosureChecked(false);
    setTestCallConfirmed(false);
  };

  const handleRetryCall = async (supplierOrderId: string) => {
    if (!onRetryOrderCall || busyId || !callAuthChecked || !callDisclosureChecked) return;
    await onRetryOrderCall({
      orderId,
      supplierOrderId,
      language: callLanguage,
      callMode,
      testCallConfirmation: callMode === 'real_test' ? testCallConfirmed : false,
    });
    setRetryTargetId(null);
    setCallAuthChecked(false);
    setCallDisclosureChecked(false);
    setTestCallConfirmed(false);
  };

  const discoveryMeta =
    order.discoveryStatus === 'completed'
      ? `Completed (${suppliers.length} matching supplier${suppliers.length === 1 ? '' : 's'})`
      : 'Pending supplier matches';

  return (
    <div className="mt-3 rounded-xl border border-[#00D5FF]/20 bg-[#070B16]/80 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-xs font-bold uppercase tracking-wider text-[#00D5FF]">
            AI Supplier Discovery &amp; Call Activity
          </h4>
          <p className="text-[11px] text-[#9AA9C2] mt-0.5">
            Discovery status: <span className="text-[#F5F7FF] font-medium">{discoveryMeta}</span>
            {' · '}Voice calls require explicit buyer authorization and supplier opt-in consent.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busyId === orderId}
            onClick={() => void onRefreshDiscovery(orderId)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-[11px] font-medium text-[#F5F7FF] hover:bg-white/10 disabled:opacity-50"
          >
            <RefreshCw className={`w-3 h-3 ${busyId === orderId ? 'animate-spin' : ''}`} />
            Refresh Discovery
          </button>
          {order.status !== 'confirmed' && order.status !== 'cancelled' && (
            <button
              type="button"
              disabled={busyId === orderId}
              onClick={() => void onCancelOrder(orderId)}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-400/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] font-medium text-rose-200 hover:bg-rose-500/20 disabled:opacity-50"
            >
              <XCircle className="w-3 h-3" />
              Cancel Request
            </button>
          )}
        </div>
      </div>

      {suppliers.length === 0 ? (
        <div className="rounded-lg border border-white/10 bg-[#0C1324] p-3 text-xs text-[#9AA9C2]">
          No active registered suppliers currently match this part requirement in the catalogue. Click{' '}
          <strong className="text-[#F5F7FF]">Refresh Discovery</strong> after suppliers list matching stock.
        </div>
      ) : (
        <div className="space-y-3">
          {suppliers.map((sup) => {
            const matchId = sup.supplierOrderId || sup.supplierMatchId;
            const presence = getPresenceBadgeMeta(sup.presenceStatus);
            const discStatus = getProcurementStatusMeta(
              sup.quotationStatus === 'issued'
                ? 'quotation_received'
                : sup.discoveryStatus === 'contacted'
                  ? 'supplier_contacted'
                  : sup.discoveryStatus === 'responded'
                    ? 'supplier_responded'
                    : sup.discoveryStatus === 'selected'
                      ? 'awaiting_approval'
                      : sup.discoveryStatus === 'confirmed'
                        ? 'confirmed'
                        : sup.discoveryStatus === 'declined'
                          ? 'rejected'
                          : 'request_submitted',
            );
            const derivedCallStatus =
              sup.callStatus && sup.callStatus !== 'not_started'
                ? sup.callStatus
                : sup.callConsentEligible
                  ? 'waiting_for_authorization'
                  : 'not_eligible';
            const callMeta = getCallStatusMeta(derivedCallStatus);
            const isContactable = contactableSuppliers.some(
              (c) => (c.supplierOrderId || c.supplierMatchId) === matchId,
            );
            const isQuoted = sup.quotationStatus === 'issued' && Boolean(sup.quotationId);
            const isExpiredQuote =
              isQuoted && typeof sup.validUntilMs === 'number' && sup.validUntilMs <= Date.now();
            const canApproveQuote = isQuoted && !isExpiredQuote && !isClosed;
            const retryable = !isClosed && isCallRetryable(sup.callStatus, sup.callAttemptCount);
            const hasCallActivity =
              Boolean(sup.callId) ||
              Boolean(sup.callSummary) ||
              Boolean(sup.callExtracted) ||
              (sup.callStatus && sup.callStatus !== 'not_started');
            const transcriptOpen = Boolean(openTranscripts[matchId]);

            return (
              <div
                key={matchId}
                className="rounded-xl border border-white/10 bg-[#0C1324] p-3.5 space-y-2.5 text-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5">
                    {isContactable && (
                      <input
                        type="checkbox"
                        aria-label={`Select ${sup.supplierCompanyName} for quotation request`}
                        checked={selectedQuoteIds.includes(matchId)}
                        onChange={() => toggleQuoteSelect(matchId)}
                        className="mt-1 rounded border-white/30"
                      />
                    )}
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-[#F5F7FF]">
                          {sup.supplierCompanyName}
                        </span>
                        <span className="font-mono-tech text-[10px] text-[#00D5FF]">
                          {sup.supplierOrderRef}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#9AA9C2] mt-0.5">
                        {sup.productName} ({sup.partNumber}){sup.brand ? ` · ${sup.brand}` : ''}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] ${presence.badgeClass}`}
                    >
                      {sup.presenceStatus === 'online' ? (
                        <Wifi className="w-2.5 h-2.5" />
                      ) : (
                        <WifiOff className="w-2.5 h-2.5" />
                      )}
                      {presence.label}
                    </span>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] uppercase ${discStatus.badgeClass}`}
                    >
                      {discStatus.label}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-[11px] text-[#9AA9C2]">
                  <div>
                    <span className="block text-[10px] uppercase text-[#9AA9C2]/75">
                      Product availability
                    </span>
                    <span className="text-[#F5F7FF]">
                      {getAvailabilityLabel(sup.availability)}
                      {sup.meetsRequestedQuantity === false ? ' (partial qty)' : ''}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[10px] uppercase text-[#9AA9C2]/75">
                      Supplier location &amp; distance
                    </span>
                    <span className="inline-flex items-center gap-1 text-[#F5F7FF]">
                      <MapPin className="w-3 h-3 text-[#00D5FF] shrink-0" />
                      <span>
                        {sup.city || sup.location || 'Location unspecified'} ·{' '}
                        {buyerHasCoords || typeof sup.distanceKm === 'number'
                          ? formatDistanceKm(sup.distanceKm ?? null)
                          : 'Share location for distance'}
                      </span>
                    </span>
                  </div>
                  <div>
                    <span className="block text-[10px] uppercase text-[#9AA9C2]/75">
                      Call-consent eligibility
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 ${
                        sup.callConsentEligible ? 'text-emerald-300' : 'text-[#9AA9C2]'
                      }`}
                    >
                      <PhoneCall className="w-3 h-3 shrink-0" />
                      {sup.callConsentEligible
                        ? `Opted in (${sup.preferredLanguage || 'mr-IN'})`
                        : sup.callIneligibleReason || 'Not opted in for AI calls'}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[10px] uppercase text-[#9AA9C2]/75">
                      Voice Call / Quotation status
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                      <span className={`rounded-full border px-2 py-0.5 text-[10px] ${callMeta.badgeClass}`}>
                        {callMeta.label}
                      </span>
                      <span className="text-[#F5F7FF]">
                        · Quote: {(sup.quotationStatus || 'not_started').replaceAll('_', ' ')}
                      </span>
                    </div>
                  </div>
                </div>

                {hasCallActivity && (
                  <div className="rounded-lg border border-[#00D5FF]/20 bg-[#070B16]/80 p-3 space-y-2 text-[11px]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 text-[#9AA9C2]">
                        <span className="font-semibold text-[#00D5FF]">AI Voice Call Record</span>
                        {sup.callDateMs && (
                          <span>· {new Date(sup.callDateMs).toLocaleString()}</span>
                        )}
                        {typeof sup.callAttemptCount === 'number' && sup.callAttemptCount > 0 && (
                          <span>· Attempts: {sup.callAttemptCount}/3</span>
                        )}
                        {typeof sup.callDurationSeconds === 'number' && sup.callDurationSeconds > 0 && (
                          <span>· {sup.callDurationSeconds}s</span>
                        )}
                        <span className="rounded border border-amber-400/30 bg-amber-400/10 px-1.5 py-0.5 text-[10px] text-amber-200">
                          Unconfirmed phone info
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {sup.callTranscriptAvailable && sup.callTranscript && (
                          <button
                            type="button"
                            onClick={() =>
                              setOpenTranscripts((prev) => ({
                                ...prev,
                                [matchId]: !prev[matchId],
                              }))
                            }
                            className="inline-flex items-center gap-1 text-[10px] text-[#00D5FF] hover:underline"
                          >
                            {transcriptOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                            {transcriptOpen ? 'Hide Transcript' : 'View Transcript'}
                          </button>
                        )}
                        {retryable && onRetryOrderCall && (
                          <button
                            type="button"
                            disabled={Boolean(busyId)}
                            onClick={() => setRetryTargetId(retryTargetId === matchId ? null : matchId)}
                            className="inline-flex items-center gap-1 rounded-lg border border-amber-400/35 bg-amber-500/15 px-2.5 py-1 text-[10px] font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Retry Call
                          </button>
                        )}
                      </div>
                    </div>

                    {sup.callErrorStatus && (
                      <p className="text-rose-200 flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3 shrink-0" />
                        {sup.callErrorStatus}
                      </p>
                    )}

                    {sup.callSummary && (
                      <p className="text-[#F5F7FF]">
                        <span className="text-[#9AA9C2]">AI Call Summary:</span> {sup.callSummary}
                      </p>
                    )}

                    {sup.callExtracted && (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-lg border border-white/5 bg-[#0C1324] p-2.5 text-[11px]">
                        <div>
                          <span className="block text-[10px] text-[#9AA9C2]">Availability</span>
                          <span className="text-[#F5F7FF]">
                            {formatExtractedField(sup.callExtracted.availability)}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[10px] text-[#9AA9C2]">Available Qty</span>
                          <span className="text-[#F5F7FF]">
                            {formatExtractedField(sup.callExtracted.availableQuantity)}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[10px] text-[#9AA9C2]">Quoted Unit Price</span>
                          <span className="text-[#22C98A]">
                            {money(sup.callExtracted.unitPrice, sup.callExtracted.currency)}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[10px] text-[#9AA9C2]">Delivery Estimate</span>
                          <span className="text-[#F5F7FF]">
                            {formatExtractedField(
                              sup.callExtracted.deliveryEstimate && sup.callExtracted.deliveryEstimate !== 'unknown'
                                ? sup.callExtracted.deliveryEstimate
                                : sup.callExtracted.deliveryTimeDays,
                              sup.callExtracted.deliveryEstimate && sup.callExtracted.deliveryEstimate !== 'unknown'
                                ? ''
                                : ' days',
                            )}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[10px] text-[#9AA9C2]">Part Grade / Condition</span>
                          <span className="text-[#F5F7FF]">
                            {formatExtractedField(sup.callExtracted.partGrade)} /{' '}
                            {formatExtractedField(sup.callExtracted.condition)}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[10px] text-[#9AA9C2]">Warranty</span>
                          <span className="text-[#F5F7FF]">
                            {formatExtractedField(sup.callExtracted.warranty)}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[10px] text-[#9AA9C2]">Return Policy</span>
                          <span className="text-[#F5F7FF]">
                            {formatExtractedField(sup.callExtracted.returnPolicy)}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[10px] text-[#9AA9C2]">Supplier Decision</span>
                          <span className="text-[#F5F7FF]">
                            {formatExtractedField(sup.callExtracted.supplierDecision)}
                          </span>
                        </div>
                      </div>
                    )}

                    {transcriptOpen && sup.callTranscript && (
                      <pre className="max-h-40 overflow-y-auto whitespace-pre-wrap rounded-lg border border-white/10 bg-[#050811] p-2.5 text-[10px] text-[#D7E0F5]">
                        {sup.callTranscript}
                      </pre>
                    )}

                    {retryTargetId === matchId && retryable && (
                      <div className="rounded-lg border border-amber-400/30 bg-amber-400/10 p-2.5 space-y-2">
                        <p className="text-amber-100 font-medium">
                          Confirm retry for {sup.supplierCompanyName}
                        </p>
                        <div className="flex flex-wrap gap-3">
                          <label className="flex items-start gap-1.5 text-[11px] text-[#F5F7FF]">
                            <input
                              type="checkbox"
                              checked={callAuthChecked}
                              onChange={(e) => setCallAuthChecked(e.target.checked)}
                              className="mt-0.5"
                            />
                            <span>I authorize retrying this AI voice call.</span>
                          </label>
                          <label className="flex items-start gap-1.5 text-[11px] text-[#F5F7FF]">
                            <input
                              type="checkbox"
                              checked={callDisclosureChecked}
                              onChange={(e) => setCallDisclosureChecked(e.target.checked)}
                              className="mt-0.5"
                            />
                            <span>Call discloses AI assistant identity &amp; records terms only if consented.</span>
                          </label>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={!callAuthChecked || !callDisclosureChecked || Boolean(busyId)}
                            onClick={() => void handleRetryCall(matchId)}
                            className="rounded-lg bg-amber-500 px-3 py-1 text-[11px] font-semibold text-slate-950 disabled:opacity-40"
                          >
                            Confirm Retry Call
                          </button>
                          <button
                            type="button"
                            onClick={() => setRetryTargetId(null)}
                            className="rounded-lg border border-white/15 px-3 py-1 text-[11px] text-[#9AA9C2]"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {isQuoted && (
                  <div className="rounded-lg border border-[#22C98A]/25 bg-[#22C98A]/5 p-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[11px] space-x-3 text-[#F5F7FF]">
                      <span>
                        Unit: <strong className="text-[#22C98A]">{money(sup.quotedUnitPrice, sup.currency)}</strong>
                      </span>
                      <span>Qty: <strong>{sup.quotedQuantity}</strong></span>
                      <span>Total: <strong className="text-[#00D5FF]">{money(sup.totalAmount, sup.currency)}</strong></span>
                      {typeof sup.leadTimeDays === 'number' && <span>Lead: {sup.leadTimeDays} days</span>}
                      {isExpiredQuote && <span className="text-amber-300">Expired</span>}
                    </div>
                    {canApproveQuote && (
                      <button
                        type="button"
                        disabled={Boolean(busyId)}
                        onClick={() => onApproveQuotation(order, sup)}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#397BFF] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#2E6BE6] disabled:opacity-50"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        Select &amp; Approve Quotation
                      </button>
                    )}
                    {order.selectedSupplierOrderId === matchId && order.status === 'awaiting_approval' && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-200">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Selected — awaiting supplier final confirmation
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {comparisonSuppliers.length > 0 && (
            <div className="rounded-xl border border-white/10 bg-[#0C1324] p-3.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h5 className="text-xs font-bold text-[#F5F7FF]">
                  Side-by-Side Supplier Comparison
                </h5>
                <span className="text-[10px] text-[#9AA9C2]">
                  Phone call terms remain unconfirmed until the supplier issues a formal quotation.
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-left text-[11px] border-collapse">
                  <thead>
                    <tr className="border-b border-white/10 text-[10px] uppercase text-[#9AA9C2]">
                      <th className="py-2 pr-3">Supplier</th>
                      <th className="py-2 pr-3">Source</th>
                      <th className="py-2 pr-3">Availability &amp; Qty</th>
                      <th className="py-2 pr-3">Grade / Condition</th>
                      <th className="py-2 pr-3">Unit / Est. Total</th>
                      <th className="py-2 pr-3">Warranty &amp; Return</th>
                      <th className="py-2 pr-3">Delivery</th>
                      <th className="py-2">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {comparisonSuppliers.map((sup) => {
                      const matchId = sup.supplierOrderId || sup.supplierMatchId;
                      const isQuoted = sup.quotationStatus === 'issued' && Boolean(sup.quotationId);
                      const isExpiredQuote =
                        isQuoted && typeof sup.validUntilMs === 'number' && sup.validUntilMs <= Date.now();
                      const canApproveQuote = isQuoted && !isExpiredQuote && !isClosed;
                      const ext = sup.callExtracted;
                      const availText = isQuoted
                        ? `${getAvailabilityLabel(sup.availability)} (${sup.quotedQuantity ?? '—'} units)`
                        : `${formatExtractedField(ext?.availability)} (${formatExtractedField(ext?.availableQuantity)})`;
                      const unitPrice = isQuoted ? sup.quotedUnitPrice : ext?.unitPrice;
                      const totalPrice = isQuoted ? sup.totalAmount : ext?.totalEstimatedPrice;
                      const curr = (isQuoted ? sup.currency : ext?.currency) || 'INR';

                      return (
                        <tr key={`cmp-${matchId}`}>
                          <td className="py-2 pr-3 font-medium text-[#F5F7FF]">
                            <div>{sup.supplierCompanyName}</div>
                            {typeof sup.distanceKm === 'number' && (
                              <div className="text-[10px] text-[#9AA9C2]">
                                {formatDistanceKm(sup.distanceKm)}
                              </div>
                            )}
                          </td>
                          <td className="py-2 pr-3">
                            {isQuoted ? (
                              <span className="rounded border border-emerald-400/35 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-200">
                                Formal Quotation
                              </span>
                            ) : (
                              <span className="rounded border border-amber-400/30 bg-amber-400/10 px-1.5 py-0.5 text-[10px] text-amber-200">
                                Call (Unconfirmed)
                              </span>
                            )}
                          </td>
                          <td className="py-2 pr-3 text-[#F5F7FF]">{availText}</td>
                          <td className="py-2 pr-3 text-[#9AA9C2]">
                            {formatExtractedField(ext?.partGrade)} / {formatExtractedField(ext?.condition)}
                          </td>
                          <td className="py-2 pr-3 text-[#F5F7FF]">
                            <div className="text-[#22C98A] font-medium">{money(unitPrice, curr)}</div>
                            <div className="text-[10px] text-[#9AA9C2]">
                              Total: {money(totalPrice, curr)}
                            </div>
                          </td>
                          <td className="py-2 pr-3 text-[#9AA9C2]">
                            <div>W: {formatExtractedField(ext?.warranty)}</div>
                            <div>R: {formatExtractedField(ext?.returnPolicy)}</div>
                          </td>
                          <td className="py-2 pr-3 text-[#9AA9C2]">
                            {isQuoted && typeof sup.leadTimeDays === 'number'
                              ? `${sup.leadTimeDays} days`
                              : formatExtractedField(ext?.deliveryEstimate)}
                          </td>
                          <td className="py-2">
                            {canApproveQuote ? (
                              <button
                                type="button"
                                disabled={Boolean(busyId)}
                                onClick={() => onApproveQuotation(order, sup)}
                                className="rounded-lg bg-[#397BFF] px-2.5 py-1 text-[10px] font-semibold text-white disabled:opacity-50"
                              >
                                Approve Quote
                              </button>
                            ) : (
                              <span className="text-[10px] text-[#9AA9C2]">
                                {order.selectedSupplierOrderId === matchId
                                  ? 'Selected'
                                  : isQuoted
                                    ? 'Unavailable'
                                    : 'Awaiting quote'}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {callableSuppliers.length > 0 && onStartOrderCalls && (
            <div className="rounded-xl border border-[#00D5FF]/25 bg-[#0C1324] p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h5 className="text-xs font-bold text-[#00D5FF] flex items-center gap-1.5">
                    <PhoneCall className="w-3.5 h-3.5" />
                    Authorize AI Supplier Voice Calls
                  </h5>
                  <p className="text-[11px] text-[#9AA9C2]">
                    Select opted-in suppliers to ask availability, part grade, pricing, warranty, and delivery.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <select
                    aria-label="Voice call language"
                    value={callLanguage}
                    onChange={(e) => setCallLanguage(e.target.value as AppLanguage)}
                    className="rounded-lg border border-white/15 bg-[#070B16] px-2.5 py-1 text-[#F5F7FF]"
                  >
                    {LANGUAGE_OPTIONS.map((opt) => (
                      <option key={opt.code} value={opt.code}>
                        {opt.nativeLabel} ({opt.englishLabel})
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Call mode"
                    value={callMode}
                    onChange={(e) => {
                      const nextMode = e.target.value as CallMode;
                      setCallMode(nextMode);
                      setTestCallConfirmed(false);
                      if (nextMode === 'real_test' && selectedCallIds.length > 1) {
                        setSelectedCallIds(selectedCallIds.slice(0, 1));
                      }
                    }}
                    className="rounded-lg border border-white/15 bg-[#070B16] px-2.5 py-1 text-[#F5F7FF]"
                  >
                    <option value="mock_demo">Simulated Demo (₹0)</option>
                    <option value="real_test" disabled={!realProviderAvailable}>
                      Real Test Call (Allowlist{realProviderAvailable ? '' : ' — unavailable'})
                    </option>
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {callableSuppliers.map((sup) => {
                  const matchId = sup.supplierOrderId || sup.supplierMatchId;
                  const checked = selectedCallIds.includes(matchId);
                  return (
                    <label
                      key={`call-sel-${matchId}`}
                      className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] cursor-pointer ${
                        checked
                          ? 'border-[#00D5FF] bg-[#00D5FF]/15 text-[#F5F7FF]'
                          : 'border-white/10 bg-[#070B16] text-[#9AA9C2]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleCallSelect(matchId)}
                      />
                      <span>{sup.supplierCompanyName}</span>
                    </label>
                  );
                })}
              </div>

              <div className="space-y-1.5">
                <label className="flex items-start gap-2 text-[11px] text-[#9AA9C2]">
                  <input
                    type="checkbox"
                    checked={callAuthChecked}
                    onChange={(e) => setCallAuthChecked(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    I explicitly authorize PARTBRIDGE AI to call the selected opted-in suppliers on my behalf.
                  </span>
                </label>
                <label className="flex items-start gap-2 text-[11px] text-[#9AA9C2]">
                  <input
                    type="checkbox"
                    checked={callDisclosureChecked}
                    onChange={(e) => setCallDisclosureChecked(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    I acknowledge calls identify PARTBRIDGE AI, log consent-scoped summaries only, and never auto-confirm orders.
                  </span>
                </label>
                {callMode === 'real_test' && (
                  <label className="flex items-start gap-2 text-[11px] text-amber-200">
                    <input
                      type="checkbox"
                      checked={testCallConfirmed}
                      onChange={(e) => setTestCallConfirmed(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      TEST CALL confirmation: dispatch 1 single live test call to allowlisted number ({realTestCallReadiness?.maskedAllowlistPhone || 'configured'}).
                    </span>
                  </label>
                )}
              </div>

              {!hasAgentApi && (
                <p className="text-[11px] text-amber-200">
                  Note: Voice worker endpoint is offline; authorizing queues the call job until the voice service runs.
                </p>
              )}

              <button
                type="button"
                disabled={
                  selectedCallIds.length === 0 ||
                  !callAuthChecked ||
                  !callDisclosureChecked ||
                  (callMode === 'real_test' && (selectedCallIds.length !== 1 || !testCallConfirmed)) ||
                  busyId === orderId
                }
                onClick={() => void handleStartCalls()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#00D5FF] px-3.5 py-2 text-[11px] font-semibold text-[#06121D] disabled:opacity-40"
              >
                <PhoneCall className="w-3.5 h-3.5" />
                Start AI Voice Calls ({selectedCallIds.length})
              </button>
            </div>
          )}

          {contactableSuppliers.length > 0 && (
            <div className="rounded-xl border border-white/10 bg-[#0C1324] p-3 space-y-2">
              <label className="flex items-start gap-2 text-[11px] text-[#9AA9C2]">
                <input
                  type="checkbox"
                  checked={contactConfirmed}
                  onChange={(e) => setContactConfirmed(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  I authorize sending formal quotation requests to the selected matched suppliers for this order.
                </span>
              </label>
              <button
                type="button"
                disabled={selectedQuoteIds.length === 0 || !contactConfirmed || busyId === orderId}
                onClick={() => void handleSendQuotes()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#397BFF] px-3.5 py-2 text-[11px] font-semibold text-white disabled:opacity-40"
              >
                <Send className="w-3.5 h-3.5" />
                Request Quotations from Selected ({selectedQuoteIds.length})
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
