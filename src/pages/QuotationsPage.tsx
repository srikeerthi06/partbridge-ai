import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  FileText,
  ShoppingBag,
  CheckCircle2,
  Info,
  PackageCheck,
  XCircle,
  Bot,
  ArrowUpDown,
  Plus,
  PhoneCall,
} from 'lucide-react';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { GlassCard } from '../components/GlassCard';
import { Modal } from '../components/Modal';
import { AgentChat, type ExternalAgentPrompt } from '../components/AgentChat';
import { BuyerLocationBar } from '../components/BuyerLocationBar';
import {
  BuyerOrderDiscoverySection,
  type ProcurementOrderRecord,
} from '../components/BuyerOrderDiscoverySection';
import { VoiceQuotationsSection } from '../components/VoiceQuotationsSection';
import { useAuth } from '../context/AuthContext';
import { useBuyerLocation } from '../context/BuyerLocationContext';
import { useLanguage } from '../context/LanguageContext';
import { auth } from '../firebase/firebase';
import { formatAgentApiError, getAgentApiBaseUrl, hasAgentApiEndpoint } from '../utils/agentApi';
import type { AppLanguage } from '../utils/languages';
import {
  formatExtractedField,
  getAvailabilityLabel,
  getCallStatusMeta,
  getProcurementStatusMeta,
} from '../utils/orderWorkflow';
import { UserRole } from '../types';
import { createRfqAndQueueCall, respondToLiveRfq, subscribeSupplierRfqs, type RfqRecord } from '../services/partbridgeBackend';
import {
  approveOrderQuotation,
  authorizeOrderSupplierCalls,
  cancelBuyerOrderRequest,
  contactOrderSuppliers,
  createBuyerOrderRequest,
  listBuyerVoiceQuotations,
  listSupplierInventory,
  listTenantRecords,
  placeOrder,
  refreshOrderDiscovery,
  respondToOrder,
  respondToQuotation,
  respondToSupplierOrderRequest,
  retryOrderSupplierCall,
  submitQuotationForSupplierOrder,
  type BuyerVoiceQuotationRecord,
  type CallExtractResult,
  type CallMode,
  type OrderDiscoverySupplier,
  type RealTestCallReadiness,
  type TenantRecord,
} from '../firebase/functions';

interface QuotationsPageProps {
  role: UserRole;
  defaultTab?: 'quotations' | 'orders';
}

type QuoteRecord = TenantRecord & {
  quoteId?: string;
  itemId?: string;
  productName?: string;
  partNumber?: string;
  brand?: string;
  requestedQuantity?: number;
  quotedQuantity?: number;
  quotedUnitPrice?: number;
  subtotalAmount?: number;
  deliveryCharges?: number;
  totalAmount?: number;
  currency?: string;
  supplierCompanyName?: string;
  buyerCompanyName?: string;
  requirementSummary?: string;
  deliveryLocation?: string;
  requiredByDate?: string | null;
  leadTimeDays?: number;
  validUntilMs?: number;
  taxInfo?: string;
  termsAndConditions?: string;
  notes?: string;
  createdAt?: number;
  respondedAt?: number;
};

type OrderRecord = TenantRecord & ProcurementOrderRecord & {
  quoteId?: string;
  quotationId?: string;
  itemId?: string;
  availability?: string;
  supplierResponseStatus?: string;
  quotationStatus?: string;
  discoveryStatus?: string;
  supplierNotes?: string;
  callId?: string;
  callBatchId?: string;
  callStatus?: string;
  callProcessingStatus?: string;
  callErrorStatus?: string;
  callAttemptCount?: number;
  callDurationSeconds?: number;
  callDateMs?: number | null;
  callCompletedAtMs?: number | null;
  callSummary?: string;
  callExtracted?: CallExtractResult | null;
  callTranscript?: string | null;
  callTranscriptAvailable?: boolean;
  callAgentRef?: string;
};

const AGENT_API_URL = getAgentApiBaseUrl();
const HAS_API_ENDPOINT = hasAgentApiEndpoint();

type SupplierInvItem = {
  id: string;
  itemId?: string;
  partNumber: string;
  quantity: number;
  unitPrice: number;
  currency: string;
  leadTimeDays?: number;
  activeQuotes?: Record<string, { quantity?: number; validUntilMs?: number }>;
};

type SortKey = 'lowest_price' | 'fastest_delivery' | 'highest_quantity';

const money = (amount?: number, currency = 'INR') => {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return 'Not quoted';
  try {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: 2 }).format(amount);
  } catch {
    return `${currency} ${amount.toLocaleString()}`;
  }
};

const dateLabel = (value?: number) => (value ? new Date(value).toLocaleString() : '—');

const statusMeta = (status: string, role: UserRole) => {
  switch (status) {
    case 'requested':
      return {
        label: role === 'buyer' ? 'Awaiting supplier response' : 'Pending response',
        badgeClass: 'border-amber-400/35 bg-amber-400/10 text-amber-200',
      };
    case 'issued':
      return {
        label: role === 'buyer' ? 'Quotation received' : 'Submitted quotation',
        badgeClass: 'border-[#22C98A]/40 bg-[#22C98A]/10 text-[#22C98A]',
      };
    case 'expired':
      return {
        label: 'Quotation expired',
        badgeClass: 'border-slate-400/30 bg-slate-400/10 text-slate-300',
      };
    case 'declined':
      return {
        label: 'Declined',
        badgeClass: 'border-rose-400/30 bg-rose-400/10 text-rose-200',
      };
    case 'ordered':
      return {
        label: 'Ordered',
        badgeClass: 'border-[#00D5FF]/35 bg-[#00D5FF]/10 text-[#00D5FF]',
      };
    default:
      return {
        label: status.replaceAll('_', ' '),
        badgeClass: 'border-white/15 bg-white/5 text-[#9AA9C2]',
      };
  }
};

const computeSubtotal = (record: QuoteRecord): number | undefined => {
  if (typeof record.subtotalAmount === 'number' && Number.isFinite(record.subtotalAmount)) {
    return record.subtotalAmount;
  }
  if (typeof record.quotedUnitPrice === 'number' && typeof record.quotedQuantity === 'number') {
    return Math.round(record.quotedUnitPrice * record.quotedQuantity * 100) / 100;
  }
  return undefined;
};

const computeTotal = (record: QuoteRecord): number | undefined => {
  if (typeof record.totalAmount === 'number' && Number.isFinite(record.totalAmount)) {
    return record.totalAmount;
  }
  const sub = computeSubtotal(record);
  if (typeof sub === 'number') {
    const delivery = typeof record.deliveryCharges === 'number' && Number.isFinite(record.deliveryCharges)
      ? record.deliveryCharges
      : 0;
    return Math.round((sub + delivery) * 100) / 100;
  }
  return undefined;
};

export const QuotationsPage: React.FC<QuotationsPageProps> = ({ role, defaultTab = 'quotations' }) => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { profile } = useAuth();
  const { buyerLocation: buyerCoordinates, confirmedAddress } = useBuyerLocation();
  const { language: preferredLanguage, t } = useLanguage();
  const [realTestReadiness, setRealTestReadiness] = useState<RealTestCallReadiness | null>(null);
  const [openSupTranscripts, setOpenSupTranscripts] = useState<Record<string, boolean>>({});
  const callPollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [tab, setTab] = useState<'quotations' | 'orders'>(defaultTab);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [orderStatusFilter, setOrderStatusFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<SortKey>('lowest_price');
  const [records, setRecords] = useState<TenantRecord[]>([]);
  const [liveRfqs, setLiveRfqs] = useState<RfqRecord[]>([]);
  const [voiceQuotations, setVoiceQuotations] = useState<BuyerVoiceQuotationRecord[]>([]);
  const [supplierInv, setSupplierInv] = useState<SupplierInvItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');
  const [toast, setToast] = useState('');

  // Buyer new procurement order request modal state
  const [newOrderOpen, setNewOrderOpen] = useState(false);
  const [newOrderEnquiryId, setNewOrderEnquiryId] = useState('');
  const [newOrderProductName, setNewOrderProductName] = useState('');
  const [newOrderPartNumber, setNewOrderPartNumber] = useState('');
  const [newOrderModelNumber, setNewOrderModelNumber] = useState('');
  const [newOrderBrand, setNewOrderBrand] = useState('');
  const [newOrderQty, setNewOrderQty] = useState(1);
  const [newOrderDelivery, setNewOrderDelivery] = useState('');
  const [newOrderDesc, setNewOrderDesc] = useState('');
  const [newOrderAutoContact, setNewOrderAutoContact] = useState(false);
  const [newOrderAutoCall, setNewOrderAutoCall] = useState(false);
  const [newOrderConfirmContact, setNewOrderConfirmContact] = useState(false);
  const [newOrderError, setNewOrderError] = useState('');
  const newOrderAttemptRef = useRef<{ fingerprint: string; key: string } | null>(null);

  // Buyer approval of a supplier quotation within a procurement order
  const [orderQuoteApproval, setOrderQuoteApproval] = useState<{
    order: ProcurementOrderRecord;
    supplier: OrderDiscoverySupplier;
  } | null>(null);
  const [approvalQty, setApprovalQty] = useState(1);
  const [approvalAddress, setApprovalAddress] = useState('');
  const [approvalConfirmed, setApprovalConfirmed] = useState(false);
  const [approvalError, setApprovalError] = useState('');
  const approvalAttemptRef = useRef<{ fingerprint: string; key: string } | null>(null);

  // Supplier direct quotation modal from Supplier Orders
  const [supplierOrderToQuote, setSupplierOrderToQuote] = useState<OrderRecord | null>(null);

  // Supplier quotation modal state
  const [quoteToIssue, setQuoteToIssue] = useState<QuoteRecord | null>(null);
  const [quoteUnitPrice, setQuoteUnitPrice] = useState<number>(0);
  const [quoteOfferedQty, setQuoteOfferedQty] = useState<number>(1);
  const [quoteCurrency, setQuoteCurrency] = useState<'INR' | 'USD' | 'EUR'>('INR');
  const [quoteDeliveryCharges, setQuoteDeliveryCharges] = useState<number>(0);
  const [quoteValidityDays, setQuoteValidityDays] = useState<number>(3);
  const [quoteTaxInfo, setQuoteTaxInfo] = useState('');
  const [quoteTerms, setQuoteTerms] = useState('');
  const [quoteNotes, setQuoteNotes] = useState('');
  const [leadTimeDays, setLeadTimeDays] = useState(2);
  const [supplierConfirmed, setSupplierConfirmed] = useState(false);
  const [quoteFormError, setQuoteFormError] = useState('');
  const quoteAttemptRef = useRef<{ fingerprint: string; key: string } | null>(null);

  const [showAgentPanel, setShowAgentPanel] = useState(false);
  const [agentPrompt, setAgentPrompt] = useState<ExternalAgentPrompt | null>(null);

  // Buyer order confirmation modal state
  const [quoteToOrder, setQuoteToOrder] = useState<QuoteRecord | null>(null);
  const [orderQuantity, setOrderQuantity] = useState(1);
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [buyerConfirmed, setBuyerConfirmed] = useState(false);
  const [orderFormError, setOrderFormError] = useState('');
  const orderAttemptRef = useRef<{ fingerprint: string; key: string } | null>(null);

  // Supplier order accept/reject modal state
  const [orderDecisionTarget, setOrderDecisionTarget] = useState<{
    order: OrderRecord;
    decision: 'accept' | 'reject';
  } | null>(null);
  const [orderRejectReason, setOrderRejectReason] = useState('');
  const [supplierOrderConfirmed, setSupplierOrderConfirmed] = useState(false);
  const [orderDecisionError, setOrderDecisionError] = useState('');

  useEffect(() => setTab(defaultTab), [defaultTab]);
  const activeView = role === 'buyer' ? defaultTab : tab;

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      if (role === 'supplier') {
        const [recSettled, invSettled] = await Promise.allSettled([
          listTenantRecords({ kind: activeView, limit: 50 }),
          listSupplierInventory({ limit: 100 }),
        ]);
        const errs: string[] = [];
        if (recSettled.status === 'fulfilled') {
          setRecords(recSettled.value.records);
        } else {
          console.error(`QuotationsPage listTenantRecords(${activeView}) failed:`, recSettled.reason);
          errs.push(recSettled.reason instanceof Error ? recSettled.reason.message : `Unable to load ${activeView}.`);
        }
        if (invSettled.status === 'fulfilled') {
          setSupplierInv(
            invSettled.value.records
              .filter((item) => item.status !== 'archived')
              .map((item) => ({
                id: item.id,
                itemId: typeof item.itemId === 'string' ? item.itemId : item.id,
                partNumber: item.partNumber,
                quantity: Number(item.quantity ?? 0),
                unitPrice: Number(item.unitPrice ?? 0),
                currency: item.currency || 'INR',
                leadTimeDays: item.leadTimeDays,
                activeQuotes: item.activeQuotes as SupplierInvItem['activeQuotes'],
              })),
          );
        } else {
          console.error('QuotationsPage listSupplierInventory failed:', invSettled.reason);
          errs.push(invSettled.reason instanceof Error ? invSettled.reason.message : 'Unable to load supplier inventory.');
        }
        if (errs.length > 0) setError(errs.join(' | '));
      } else {
        const [recSettled, voiceSettled] = await Promise.allSettled([
          listTenantRecords({ kind: activeView, limit: 50 }),
          activeView === 'quotations' ? listBuyerVoiceQuotations({ limit: 50 }) : Promise.resolve({ records: [] }),
        ]);
        const errs: string[] = [];
        if (recSettled.status === 'fulfilled') {
          setRecords(recSettled.value.records);
        } else {
          console.error(`QuotationsPage buyer listTenantRecords(${activeView}) failed:`, recSettled.reason);
          errs.push(recSettled.reason instanceof Error ? recSettled.reason.message : `Unable to load ${activeView}.`);
        }
        if (activeView === 'quotations' && voiceSettled.status === 'fulfilled') {
          setVoiceQuotations(voiceSettled.value.records);
        } else if (activeView === 'quotations' && voiceSettled.status === 'rejected') {
          console.error('QuotationsPage listBuyerVoiceQuotations failed:', voiceSettled.reason);
          errs.push(voiceSettled.reason instanceof Error ? voiceSettled.reason.message : 'Unable to load voice quotations.');
        }
        if (errs.length > 0) setError(errs.join(' | '));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load commercial records.');
    } finally {
      setLoading(false);
    }
  }, [activeView, role]);

  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    if (role !== 'supplier') return;
    const unsubscribe = subscribeSupplierRfqs(
      (rows) => setLiveRfqs(rows),
      (err) => {
        console.error('QuotationsPage subscribeSupplierRfqs failed:', err);
        setError((prev) => prev || err.message || 'Unable to sync live open buyer RFQs.');
      },
    );
    return () => unsubscribe();
  }, [role]);

  const handleLiveRfqResponse = async (rfq: RfqRecord, status: 'quoted' | 'closed') => {
    if (!profile?.uid) return;
    setBusyId(rfq.id);
    setError('');
    try {
      await respondToLiveRfq({
        rfqId: rfq.id,
        status,
        supplierUid: profile.uid,
        supplierCompanyName: profile.companyName || profile.name || 'Supplier',
        supplierNote: status === 'quoted' ? 'Marked available by supplier' : 'Declined by supplier',
      });
      notify(`Live RFQ "${rfq.partName || rfq.query}" marked ${status}.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to update live RFQ.';
      console.error('QuotationsPage handleLiveRfqResponse failed:', err);
      setError(msg);
    } finally {
      setBusyId('');
    }
  };

  useEffect(() => {
    return () => {
      if (callPollTimerRef.current) clearInterval(callPollTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (role !== 'buyer' || activeView !== 'orders' || !HAS_API_ENDPOINT) return;
    const currentUser = auth.currentUser;
    if (!currentUser) return;
    let active = true;
    void currentUser.getIdToken()
      .then((tok) =>
        fetch(`${AGENT_API_URL}/v1/calls/config`, {
          headers: { Authorization: `Bearer ${tok}` },
        }),
      )
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { realTestCall?: RealTestCallReadiness } | null) => {
        if (active && data?.realTestCall) {
          setRealTestReadiness(data.realTestCall);
        }
      })
      .catch(() => {
        // Live readiness check is optional when voice server is offline.
      });
    return () => {
      active = false;
    };
  }, [role, activeView]);

  useEffect(() => {
    if (role !== 'buyer' || activeView !== 'orders') return;
    if (searchParams.get('new') !== '1') return;
    setNewOrderEnquiryId(searchParams.get('enquiryId') || '');
    setNewOrderModelNumber(searchParams.get('model') || '');
    setNewOrderPartNumber(searchParams.get('part') || '');
    setNewOrderBrand(searchParams.get('brand') || '');
    setNewOrderProductName(searchParams.get('product') || '');
    const qtyParam = Number(searchParams.get('qty') || 1);
    setNewOrderQty(Number.isInteger(qtyParam) && qtyParam >= 1 ? qtyParam : 1);
    setNewOrderDesc(searchParams.get('desc') || '');
    setNewOrderDelivery(
      (confirmedAddress?.formattedAddress || profile?.deliveryAddress?.formattedAddress || profile?.location || '').trim(),
    );
    setNewOrderError('');
    setNewOrderOpen(true);
    setSearchParams({}, { replace: true });
  }, [role, activeView, searchParams, setSearchParams, confirmedAddress, profile]);

  const notify = (message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(''), 4500);
  };

  const findInventoryForQuote = (record: QuoteRecord): SupplierInvItem | undefined =>
    supplierInv.find(
      (item) =>
        (record.itemId && (item.id === record.itemId || item.itemId === record.itemId)) ||
        (record.partNumber && item.partNumber === record.partNumber),
    );

  const availableUncommittedStock = (inv?: SupplierInvItem, excludeQuoteId?: string): number => {
    if (!inv) return 0;
    const nowMs = Date.now();
    let reserved = 0;
    if (inv.activeQuotes && typeof inv.activeQuotes === 'object') {
      for (const [qid, entry] of Object.entries(inv.activeQuotes)) {
        if (qid === excludeQuoteId || !entry) continue;
        if ((entry.validUntilMs || 0) > nowMs) {
          reserved += Number(entry.quantity || 0);
        }
      }
    }
    return Math.max(0, inv.quantity - reserved);
  };

  const openIssueModal = (record: QuoteRecord) => {
    const qid = record.quoteId || record.id;
    const inv = findInventoryForQuote(record);
    const avail = availableUncommittedStock(inv, qid);
    const reqQty = record.requestedQuantity || 1;
    setQuoteToIssue(record);
    setQuoteUnitPrice(inv?.unitPrice || 0);
    setQuoteOfferedQty(Math.max(1, Math.min(reqQty, avail || reqQty)));
    setQuoteCurrency((inv?.currency as 'INR' | 'USD' | 'EUR') || 'INR');
    setQuoteDeliveryCharges(0);
    setQuoteValidityDays(3);
    setLeadTimeDays(inv?.leadTimeDays ?? 2);
    setQuoteTaxInfo('');
    setQuoteTerms('');
    setQuoteNotes('');
    setSupplierConfirmed(false);
    setQuoteFormError('');
    quoteAttemptRef.current = null;
  };

  const openAiDraftForQuote = (record: QuoteRecord) => {
    const qid = record.quoteId || record.id;
    setShowAgentPanel(true);
    setAgentPrompt({
      id: Date.now(),
      text: `Prepare an advisory quotation draft for quotation request ${qid} (${record.productName || 'part'} ${record.partNumber || ''}, requested qty: ${record.requestedQuantity ?? 'unknown'}) using my live private inventory. Explain if stock is insufficient. Do not submit it.`,
    });
  };

  const handleAskBuyerComparison = () => {
    setShowAgentPanel(true);
    setAgentPrompt({
      id: Date.now(),
      text: 'List and compare my received supplier quotations side by side (unit price, offered quantity, delivery charges, total amount, lead time, validity, and terms). Do not place any order.',
    });
  };

  const issueSupplierOffer = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!quoteToIssue || busyId) return;
    const quoteId = quoteToIssue.quoteId || quoteToIssue.id;
    const maxReq = quoteToIssue.requestedQuantity || 1;
    const matchedInv = findInventoryForQuote(quoteToIssue);
    const avail = availableUncommittedStock(matchedInv, quoteId);

    if (!Number.isFinite(quoteUnitPrice) || quoteUnitPrice <= 0) {
      setQuoteFormError('Unit price must be greater than zero.');
      return;
    }
    if (!Number.isInteger(quoteOfferedQty) || quoteOfferedQty < 1 || quoteOfferedQty > maxReq) {
      setQuoteFormError(`Offered quantity must be a whole number between 1 and ${maxReq}.`);
      return;
    }
    if (matchedInv && quoteOfferedQty > avail) {
      setQuoteFormError(`Only ${avail} uncommitted unit(s) are available in inventory.`);
      return;
    }
    if (!Number.isInteger(leadTimeDays) || leadTimeDays < 0 || leadTimeDays > 365) {
      setQuoteFormError('Estimated delivery time must be between 0 and 365 days.');
      return;
    }
    if (!Number.isInteger(quoteValidityDays) || quoteValidityDays < 1 || quoteValidityDays > 7) {
      setQuoteFormError('Quotation validity period must be between 1 and 7 days.');
      return;
    }
    if (!Number.isFinite(quoteDeliveryCharges) || quoteDeliveryCharges < 0) {
      setQuoteFormError('Delivery charges cannot be negative.');
      return;
    }
    if (!supplierConfirmed) {
      setQuoteFormError('Explicit supplier confirmation is required before sending this quotation.');
      return;
    }

    const cleanUnitPrice = Math.round(quoteUnitPrice * 100) / 100;
    const cleanDelivery = Math.round(quoteDeliveryCharges * 100) / 100;
    const cleanTax = quoteTaxInfo.trim();
    const cleanTerms = quoteTerms.trim();
    const cleanNotes = quoteNotes.trim();
    const validUntilMs = Date.now() + quoteValidityDays * 24 * 60 * 60 * 1000;
    const fingerprint = [
      quoteId,
      String(cleanUnitPrice),
      String(quoteOfferedQty),
      quoteCurrency,
      String(cleanDelivery),
      String(leadTimeDays),
      String(quoteValidityDays),
      cleanTax,
      cleanTerms,
      cleanNotes,
    ].join('|');

    if (!quoteAttemptRef.current || quoteAttemptRef.current.fingerprint !== fingerprint) {
      quoteAttemptRef.current = { fingerprint, key: crypto.randomUUID() };
    }

    setQuoteFormError('');
    setBusyId(quoteId);
    try {
      const result = await respondToQuotation({
        idempotencyKey: quoteAttemptRef.current.key,
        quoteId,
        decision: 'quote',
        unitPrice: cleanUnitPrice,
        offeredQuantity: quoteOfferedQty,
        currency: quoteCurrency,
        deliveryCharges: cleanDelivery,
        ...(cleanTax ? { taxInfo: cleanTax } : {}),
        ...(cleanTerms ? { termsAndConditions: cleanTerms } : {}),
        validUntilMs,
        leadTimeDays,
        notes: cleanNotes,
        supplierConfirmation: true,
      });
      setQuoteToIssue(null);
      setQuoteNotes('');
      setSupplierConfirmed(false);
      quoteAttemptRef.current = null;
      notify(`Quotation ${result.quoteId.slice(0, 8)}… submitted (${result.status}).`);
      await refresh();
    } catch (err) {
      setQuoteFormError(err instanceof Error ? err.message : 'Unable to issue the quotation.');
    } finally {
      setBusyId('');
    }
  };

  const declineSupplierRequest = async (record: QuoteRecord) => {
    const quoteId = record.quoteId || record.id;
    setBusyId(quoteId);
    try {
      await respondToQuotation({
        idempotencyKey: crypto.randomUUID(),
        quoteId,
        decision: 'decline',
        notes: 'Supplier is unable to fulfil this request.',
        supplierConfirmation: true,
      });
      notify('Quotation request declined.');
      await refresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to decline the request.');
    } finally {
      setBusyId('');
    }
  };

  const openOrderConfirmModal = (record: QuoteRecord) => {
    setQuoteToOrder(record);
    setOrderQuantity(Math.min(record.quotedQuantity || record.requestedQuantity || 1, record.quotedQuantity || 1));
    setDeliveryAddress(record.deliveryLocation || '');
    setBuyerConfirmed(false);
    setOrderFormError('');
    orderAttemptRef.current = null;
  };

  const confirmBuyerOrder = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!quoteToOrder || busyId) return;
    const maxQty = quoteToOrder.quotedQuantity || 1;
    if (!Number.isInteger(orderQuantity) || orderQuantity < 1 || orderQuantity > maxQty) {
      setOrderFormError(`Order quantity must be a whole number between 1 and ${maxQty}.`);
      return;
    }
    const cleanAddress = deliveryAddress.trim();
    if (!cleanAddress) {
      setOrderFormError('Delivery address is required.');
      return;
    }
    if (!buyerConfirmed) {
      setOrderFormError('Explicit buyer confirmation is required before placing an order.');
      return;
    }
    const quoteId = quoteToOrder.quoteId || quoteToOrder.id;
    const fingerprint = `${quoteId}|${orderQuantity}|${cleanAddress}`;
    if (!orderAttemptRef.current || orderAttemptRef.current.fingerprint !== fingerprint) {
      orderAttemptRef.current = { fingerprint, key: crypto.randomUUID() };
    }

    setOrderFormError('');
    setBusyId(quoteId);
    try {
      const result = await placeOrder({
        idempotencyKey: orderAttemptRef.current.key,
        quoteId,
        quantity: orderQuantity,
        deliveryAddress: cleanAddress,
        buyerConfirmation: true,
      });
      setQuoteToOrder(null);
      setBuyerConfirmed(false);
      setDeliveryAddress('');
      orderAttemptRef.current = null;
      notify(`Order ${result.orderId} created (${result.status.replaceAll('_', ' ')}). Payment has not started.`);
      navigate('/buyer/orders', { replace: true });
    } catch (err) {
      setOrderFormError(err instanceof Error ? err.message : 'Unable to place the order.');
    } finally {
      setBusyId('');
    }
  };

  const openSupplierOrderDecision = (order: OrderRecord, decision: 'accept' | 'reject') => {
    setOrderDecisionTarget({ order, decision });
    setOrderRejectReason('');
    setSupplierOrderConfirmed(false);
    setOrderDecisionError('');
  };

  const submitSupplierOrderDecision = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!orderDecisionTarget || busyId) return;
    const { order, decision } = orderDecisionTarget;
    const orderId = order.orderId || order.id;
    const cleanReason = orderRejectReason.trim();
    if (decision === 'reject' && !cleanReason) {
      setOrderDecisionError('Please provide a reason for rejecting this order.');
      return;
    }
    if (!supplierOrderConfirmed) {
      setOrderDecisionError('Explicit supplier confirmation is required.');
      return;
    }
    setOrderDecisionError('');
    setBusyId(orderId);
    try {
      const result = await respondToOrder({
        orderId,
        decision,
        ...(decision === 'reject' ? { reason: cleanReason } : {}),
        supplierConfirmation: true,
      });
      setOrderDecisionTarget(null);
      setOrderRejectReason('');
      setSupplierOrderConfirmed(false);
      notify(`Order ${result.orderId.slice(0, 8)}… updated to ${result.status.replaceAll('_', ' ')}.`);
      await refresh();
    } catch (err) {
      setOrderDecisionError(err instanceof Error ? err.message : 'Unable to update the order.');
    } finally {
      setBusyId('');
    }
  };

  const openNewOrderModal = () => {
    setNewOrderEnquiryId('');
    setNewOrderProductName('');
    setNewOrderPartNumber('');
    setNewOrderModelNumber('');
    setNewOrderBrand('');
    setNewOrderQty(1);
    setNewOrderDesc('');
    setNewOrderDelivery(
      (confirmedAddress?.formattedAddress || profile?.deliveryAddress?.formattedAddress || profile?.location || '').trim(),
    );
    setNewOrderAutoContact(false);
    setNewOrderAutoCall(false);
    setNewOrderConfirmContact(false);
    setNewOrderError('');
    newOrderAttemptRef.current = null;
    setNewOrderOpen(true);
  };

  const handleCreateBuyerOrderRequest = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busyId) return;
    const cleanProduct = newOrderProductName.trim();
    const cleanPart = newOrderPartNumber.trim();
    const cleanModel = newOrderModelNumber.trim();
    const cleanBrand = newOrderBrand.trim();
    const cleanDesc = newOrderDesc.trim();
    const cleanDelivery = newOrderDelivery.trim();
    if (!cleanProduct && !cleanPart && !cleanModel && !cleanBrand) {
      setNewOrderError('Enter at least a product name, part number, machine model, or brand.');
      return;
    }
    if (!cleanDesc) {
      setNewOrderError('Please enter a short description of your requirement.');
      return;
    }
    if (!Number.isInteger(newOrderQty) || newOrderQty < 1 || newOrderQty > 1000000) {
      setNewOrderError('Quantity must be a whole number between 1 and 1,000,000.');
      return;
    }
    if (!cleanDelivery) {
      setNewOrderError('Delivery address is required.');
      return;
    }
    if ((newOrderAutoContact || newOrderAutoCall) && !newOrderConfirmContact) {
      setNewOrderError('Confirm authorization to contact matched suppliers.');
      return;
    }

    const fingerprint = [
      newOrderEnquiryId,
      cleanProduct,
      cleanPart,
      cleanModel,
      cleanBrand,
      String(newOrderQty),
      cleanDelivery,
      cleanDesc,
      String(newOrderAutoContact),
    ].join('|');
    if (!newOrderAttemptRef.current || newOrderAttemptRef.current.fingerprint !== fingerprint) {
      newOrderAttemptRef.current = { fingerprint, key: crypto.randomUUID() };
    }
    setNewOrderError('');
    setBusyId('creating-order');
    try {
      const currentBuyer = auth.currentUser;
      let sharedRfqError = '';
      if (currentBuyer) {
        try {
          await createRfqAndQueueCall({
            buyerUid: currentBuyer.uid,
            buyerEmail: currentBuyer.email,
            buyerName: profile?.name || profile?.companyName || currentBuyer.email || 'Buyer',
            buyerLocation: {
              address: cleanDelivery,
              city: confirmedAddress?.district || profile?.city || '',
              lat: buyerCoordinates?.latitude ?? null,
              lng: buyerCoordinates?.longitude ?? null,
            },
            supplierId: null,
            queryText: cleanDesc,
            partName: cleanProduct || cleanPart || cleanModel || cleanBrand,
            partNumber: cleanPart,
            brand: cleanBrand,
            model: cleanModel,
            quantity: newOrderQty,
            hubAddress: cleanDelivery,
            language: preferredLanguage,
          });
        } catch (rfqErr) {
          sharedRfqError = rfqErr instanceof Error ? rfqErr.message : 'Unable to save shared RFQ to Firestore.';
          console.error('QuotationsPage createRfqAndQueueCall failed:', rfqErr);
        }
      }

      const res = await createBuyerOrderRequest({
        idempotencyKey: newOrderAttemptRef.current.key,
        ...(newOrderEnquiryId ? { enquiryId: newOrderEnquiryId } : {}),
        ...(cleanProduct ? { productName: cleanProduct } : {}),
        ...(cleanPart ? { partNumber: cleanPart } : {}),
        ...(cleanModel ? { modelNumber: cleanModel } : {}),
        ...(cleanBrand ? { brand: cleanBrand } : {}),
        description: cleanDesc,
        quantity: newOrderQty,
        deliveryAddress: cleanDelivery,
        ...(buyerCoordinates
          ? { buyerLatitude: buyerCoordinates.latitude, buyerLongitude: buyerCoordinates.longitude }
          : {}),
        contactMatchedSuppliers: newOrderAutoContact,
        ...(newOrderAutoContact ? { buyerConfirmation: true } : {}),
      });
      if (sharedRfqError) {
        setError(`Order saved via backend, but shared Firestore RFQ sync failed: ${sharedRfqError}`);
      }
      setNewOrderOpen(false);
      newOrderAttemptRef.current = null;
      let callSummary = '';
      if (newOrderAutoCall) {
        const matchedSuppliers = res.discoverySuppliers || [];
        const eligibleIds = matchedSuppliers
          .filter((s) => s.callConsentEligible === true)
          .map((s) => s.supplierMatchId)
          .slice(0, 5);
        const callLang: AppLanguage =
          preferredLanguage === 'mr-IN' ||
          preferredLanguage === 'te-IN' ||
          preferredLanguage === 'en-IN' ||
          preferredLanguage === 'hi-IN'
            ? preferredLanguage
            : 'en-IN';
        if (matchedSuppliers.length === 0) {
          const reason = 'No matched suppliers were found for this requirement, so no AI voice calls were placed.';
          callSummary = ` ${reason}`;
          setError(reason);
        } else if (eligibleIds.length === 0) {
          const reasons = matchedSuppliers
            .map((s) => `${s.supplierCompanyName}: ${s.callIneligibleReason || 'not opted into AI voice calls'}`)
            .join('; ');
          const msg = `No matched suppliers are call-eligible (${reasons}).`;
          callSummary = ` ${msg}`;
          setError(msg);
          console.warn('Order auto-call skipped — ineligible suppliers:', reasons);
        } else {
          try {
            const authRes = await authorizeOrderSupplierCalls({
              idempotencyKey: crypto.randomUUID(),
              orderId: res.orderId,
              supplierMatchIds: eligibleIds,
              language: callLang,
              maxConcurrentCalls: 2,
              buyerConfirmation: true,
              recordingNoticeAcknowledged: true,
              callMode: 'mock_demo',
            });
            const modeLabel = authRes.isDemoMode
              ? 'simulated (mock_demo — live telephony credentials/allowlist not active for batch)'
              : authRes.mode;
            const currentUser = auth.currentUser;
            if (!HAS_API_ENDPOINT) {
              const msg = `Call batch ${authRes.batchId.slice(0, 8)} authorized (${modeLabel}), but VITE_AGENT_API_URL is not configured so dispatch could not start.`;
              callSummary = ` ${msg}`;
              setError(msg);
              console.error(msg);
            } else if (currentUser) {
              const idToken = await currentUser.getIdToken();
              const startRes = await fetch(`${AGENT_API_URL}/v1/calls/start`, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${idToken}`,
                },
                body: JSON.stringify({ batch_id: authRes.batchId }),
              });
              if (startRes.ok) {
                callSummary = ` AI voice outreach started (${authRes.calls.length} supplier call(s), mode: ${modeLabel}).`;
                pollBatchUntilDone(authRes.batchId);
              } else {
                const payload = await startRes.json().catch(() => null);
                const detail = payload && typeof payload === 'object'
                  ? (payload as { detail?: string; message?: string }).detail
                    || (payload as { message?: string }).message
                  : '';
                const errMsg = `Call dispatch failed (HTTP ${startRes.status}): ${formatAgentApiError(detail || startRes.statusText, 'Could not start call dispatch.')}`;
                callSummary = ` ${errMsg}`;
                setError(errMsg);
                console.error('POST /v1/calls/start failed:', startRes.status, payload);
              }
            } else {
              const msg = 'Sign in required before starting call dispatch.';
              callSummary = ` ${msg}`;
              setError(msg);
            }
          } catch (callErr) {
            const errMsg = `Call authorization/dispatch failed: ${callErr instanceof Error ? callErr.message : 'Unable to authorize calls.'}`;
            callSummary = ` ${errMsg}`;
            setError(errMsg);
            console.error('Order auto-call error:', callErr);
          }
        }
      }
      notify(
        `Order request ${res.buyerOrderRef} submitted (${res.matchedSupplierCount} matching supplier(s)).${callSummary}`,
      );
      await refresh();
    } catch (err) {
      setNewOrderError(err instanceof Error ? err.message : 'Unable to submit order request.');
    } finally {
      setBusyId('');
    }
  };

  const handleRefreshOrderDiscovery = async (orderId: string) => {
    setBusyId(orderId);
    try {
      const res = await refreshOrderDiscovery({
        orderId,
        ...(buyerCoordinates
          ? { buyerLatitude: buyerCoordinates.latitude, buyerLongitude: buyerCoordinates.longitude }
          : {}),
      });
      notify(`Discovery updated: ${res.matchedSupplierCount} matching supplier(s).`);
      await refresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to refresh discovery.');
    } finally {
      setBusyId('');
    }
  };

  const handleContactOrderSuppliers = async (orderId: string, supplierMatchIds: string[]) => {
    setBusyId(orderId);
    try {
      const res = await contactOrderSuppliers({
        idempotencyKey: crypto.randomUUID(),
        orderId,
        supplierMatchIds,
        buyerConfirmation: true,
      });
      notify(`Sent ${res.quotationIds.length} quotation request(s) to selected suppliers.`);
      await refresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to contact selected suppliers.');
    } finally {
      setBusyId('');
    }
  };

  const pollBatchUntilDone = (batchId: string) => {
    if (callPollTimerRef.current) clearInterval(callPollTimerRef.current);
    let ticks = 0;
    const terminal = new Set(['completed', 'no_answer', 'busy', 'rejected', 'failed', 'cancelled']);
    callPollTimerRef.current = setInterval(() => {
      ticks += 1;
      const user = auth.currentUser;
      if (!user || !HAS_API_ENDPOINT || ticks > 15) {
        if (callPollTimerRef.current) clearInterval(callPollTimerRef.current);
        void refresh();
        return;
      }
      void user.getIdToken()
        .then((tok) =>
          fetch(`${AGENT_API_URL}/v1/calls/batches/${encodeURIComponent(batchId)}`, {
            headers: { Authorization: `Bearer ${tok}` },
          }),
        )
        .then(async (r) => {
          if (!r.ok) {
            const payload = await r.json().catch(() => null);
            const detail = payload && typeof payload === 'object'
              ? (payload as { detail?: string; message?: string }).detail || (payload as { message?: string }).message || r.statusText
              : r.statusText;
            console.error('pollBatchUntilDone HTTP error:', r.status, detail);
            if (ticks >= 3) {
              setError(`Call status check failed (HTTP ${r.status}): ${detail}`);
              if (callPollTimerRef.current) clearInterval(callPollTimerRef.current);
            }
            return null;
          }
          return r.json();
        })
        .then((snap: { calls?: { status: string }[] } | null) => {
          void refresh();
          if (snap?.calls && snap.calls.length > 0 && snap.calls.every((c) => terminal.has(c.status))) {
            if (callPollTimerRef.current) clearInterval(callPollTimerRef.current);
          }
        })
        .catch((pollErr) => {
          console.error('pollBatchUntilDone network error:', pollErr);
          if (ticks > 8) {
            setError(pollErr instanceof Error ? `Call polling failed: ${pollErr.message}` : 'Call polling failed.');
            if (callPollTimerRef.current) clearInterval(callPollTimerRef.current);
          }
        });
    }, 1000);
  };

  const handleStartOrderCalls = async (params: {
    orderId: string;
    supplierMatchIds: string[];
    language: AppLanguage;
    callMode: CallMode;
    testCallConfirmation?: boolean;
  }) => {
    setBusyId(params.orderId);
    const callLang: AppLanguage =
      params.language === 'mr-IN' ||
      params.language === 'te-IN' ||
      params.language === 'en-IN' ||
      params.language === 'hi-IN'
        ? params.language
        : 'en-IN';
    try {
      const authRes = await authorizeOrderSupplierCalls({
        idempotencyKey: crypto.randomUUID(),
        orderId: params.orderId,
        supplierMatchIds: params.supplierMatchIds,
        language: callLang,
        maxConcurrentCalls: params.callMode === 'real_test' ? 1 : 2,
        buyerConfirmation: true,
        recordingNoticeAcknowledged: true,
        callMode: params.callMode,
        ...(params.callMode === 'real_test' ? { testCallConfirmation: true } : {}),
      });
      const currentUser = auth.currentUser;
      if (currentUser && HAS_API_ENDPOINT) {
        const idToken = await currentUser.getIdToken();
        const startRes = await fetch(`${AGENT_API_URL}/v1/calls/start`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ batch_id: authRes.batchId }),
        });
        if (!startRes.ok) {
          const payload = await startRes.json().catch(() => null);
          const detail = payload && typeof payload === 'object'
            ? (payload as { detail?: string; message?: string }).detail
              || (payload as { message?: string }).message
            : '';
          const msg = `Call dispatch failed (HTTP ${startRes.status}): ${formatAgentApiError(detail || startRes.statusText, 'Call dispatch could not start.')}`;
          setError(msg);
          notify(msg);
          console.error('handleStartOrderCalls /v1/calls/start failed:', startRes.status, payload);
        } else {
          notify(`Started AI voice outreach (${authRes.calls.length} supplier call(s), mode: ${authRes.isDemoMode ? 'simulated mock_demo' : authRes.mode}).`);
          pollBatchUntilDone(authRes.batchId);
        }
      } else {
        notify(`Authorized ${authRes.calls.length} supplier voice call job(s) (${authRes.isDemoMode ? 'simulated mock_demo' : authRes.mode}).`);
      }
      await refresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to start AI voice calls.';
      setError(msg);
      notify(msg);
      console.error('handleStartOrderCalls failed:', err);
    } finally {
      setBusyId('');
    }
  };

  const handleRetryOrderCall = async (params: {
    orderId: string;
    supplierOrderId: string;
    language: AppLanguage;
    callMode: CallMode;
    testCallConfirmation?: boolean;
  }) => {
    setBusyId(params.orderId);
    const callLang: AppLanguage =
      params.language === 'mr-IN' ||
      params.language === 'te-IN' ||
      params.language === 'en-IN' ||
      params.language === 'hi-IN'
        ? params.language
        : 'en-IN';
    try {
      const retryRes = await retryOrderSupplierCall({
        idempotencyKey: crypto.randomUUID(),
        orderId: params.orderId,
        supplierOrderId: params.supplierOrderId,
        language: callLang,
        callMode: params.callMode,
        buyerConfirmation: true,
        recordingNoticeAcknowledged: true,
        ...(params.callMode === 'real_test' ? { testCallConfirmation: true } : {}),
      });
      const currentUser = auth.currentUser;
      if (currentUser && HAS_API_ENDPOINT) {
        const idToken = await currentUser.getIdToken();
        const startRes = await fetch(`${AGENT_API_URL}/v1/calls/start`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ batch_id: retryRes.batchId }),
        });
        if (!startRes.ok) {
          const payload = await startRes.json().catch(() => null);
          const detail = payload && typeof payload === 'object'
            ? (payload as { detail?: string; message?: string }).detail
              || (payload as { message?: string }).message
            : '';
          const msg = `Retry call dispatch failed (HTTP ${startRes.status}): ${formatAgentApiError(detail || startRes.statusText, 'Retry call dispatch failed.')}`;
          setError(msg);
          notify(msg);
          console.error('handleRetryOrderCall /v1/calls/start failed:', startRes.status, payload);
        } else {
          notify('Retry AI voice call dispatched.');
          pollBatchUntilDone(retryRes.batchId);
        }
      } else {
        notify('Retry AI voice call authorized.');
      }
      await refresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to retry AI voice call.';
      setError(msg);
      notify(msg);
      console.error('handleRetryOrderCall failed:', err);
    } finally {
      setBusyId('');
    }
  };

  const handleOpenOrderQuoteApproval = (
    order: ProcurementOrderRecord,
    supplier: OrderDiscoverySupplier,
  ) => {
    setOrderQuoteApproval({ order, supplier });
    setApprovalQty(Math.min(order.quantity || 1, supplier.quotedQuantity || 1));
    setApprovalAddress(order.deliveryAddress || '');
    setApprovalConfirmed(false);
    setApprovalError('');
    approvalAttemptRef.current = null;
  };

  const handleConfirmOrderQuoteApproval = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!orderQuoteApproval || busyId) return;
    const { order, supplier } = orderQuoteApproval;
    const orderId = order.orderId || order.id;
    const quoteId = supplier.quotationId || '';
    const maxQty = supplier.quotedQuantity || 1;
    if (!Number.isInteger(approvalQty) || approvalQty < 1 || approvalQty > maxQty) {
      setApprovalError(`Approved quantity must be a whole number between 1 and ${maxQty}.`);
      return;
    }
    const cleanAddr = approvalAddress.trim();
    if (!cleanAddr) {
      setApprovalError('Delivery address is required.');
      return;
    }
    if (!approvalConfirmed) {
      setApprovalError('Explicit buyer approval is required before awaiting supplier confirmation.');
      return;
    }
    const fp = `${orderId}|${quoteId}|${approvalQty}|${cleanAddr}`;
    if (!approvalAttemptRef.current || approvalAttemptRef.current.fingerprint !== fp) {
      approvalAttemptRef.current = { fingerprint: fp, key: crypto.randomUUID() };
    }
    setApprovalError('');
    setBusyId(orderId);
    try {
      const res = await approveOrderQuotation({
        idempotencyKey: approvalAttemptRef.current.key,
        orderId,
        quoteId,
        quantity: approvalQty,
        deliveryAddress: cleanAddr,
        buyerConfirmation: true,
      });
      setOrderQuoteApproval(null);
      approvalAttemptRef.current = null;
      notify(
        `Quotation approved (${res.status.replaceAll('_', ' ')}). Supplier must still confirm before stock changes.`,
      );
      await refresh();
    } catch (err) {
      setApprovalError(err instanceof Error ? err.message : 'Unable to approve quotation.');
    } finally {
      setBusyId('');
    }
  };

  const handleCancelBuyerOrder = async (orderId: string) => {
    setBusyId(orderId);
    try {
      await cancelBuyerOrderRequest({
        orderId,
        reason: 'Cancelled by buyer from Orders page.',
        buyerConfirmation: true,
      });
      notify('Order request cancelled.');
      await refresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to cancel order request.');
    } finally {
      setBusyId('');
    }
  };

  const handleSupplierOrderAvailability = async (
    order: OrderRecord,
    decision: 'available' | 'decline',
  ) => {
    const orderId = order.orderId || order.id;
    setBusyId(orderId);
    try {
      const res = await respondToSupplierOrderRequest({
        orderId,
        decision,
        notes:
          decision === 'available'
            ? 'Confirmed availability from supplier workspace.'
            : 'Supplier declined assigned order request.',
        supplierConfirmation: true,
      });
      notify(`Order request updated: ${res.status.replaceAll('_', ' ')}.`);
      await refresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to update order request.');
    } finally {
      setBusyId('');
    }
  };

  const openSupplierOrderQuoteModal = (order: OrderRecord) => {
    const inv = findInventoryForQuote({
      id: order.id,
      status: order.status,
      itemId: order.itemId,
      partNumber: order.partNumber,
    });
    const reqQty = order.quantity || 1;
    const avail = availableUncommittedStock(inv, order.quotationId);
    setSupplierOrderToQuote(order);
    setQuoteUnitPrice(inv?.unitPrice || 0);
    setQuoteOfferedQty(Math.max(1, Math.min(reqQty, avail || reqQty)));
    setQuoteCurrency((inv?.currency as 'INR' | 'USD' | 'EUR') || 'INR');
    setQuoteDeliveryCharges(0);
    setQuoteValidityDays(3);
    setLeadTimeDays(inv?.leadTimeDays ?? 2);
    setQuoteTaxInfo('');
    setQuoteTerms('');
    setQuoteNotes('');
    setSupplierConfirmed(false);
    setQuoteFormError('');
    quoteAttemptRef.current = null;
  };

  const submitSupplierOrderQuote = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!supplierOrderToQuote || busyId) return;
    const orderId = supplierOrderToQuote.orderId || supplierOrderToQuote.id;
    const maxReq = supplierOrderToQuote.quantity || 1;
    if (!Number.isFinite(quoteUnitPrice) || quoteUnitPrice <= 0) {
      setQuoteFormError('Unit price must be greater than zero.');
      return;
    }
    if (!Number.isInteger(quoteOfferedQty) || quoteOfferedQty < 1 || quoteOfferedQty > maxReq) {
      setQuoteFormError(`Offered quantity must be a whole number between 1 and ${maxReq}.`);
      return;
    }
    if (!Number.isInteger(leadTimeDays) || leadTimeDays < 0 || leadTimeDays > 365) {
      setQuoteFormError('Estimated delivery time must be between 0 and 365 days.');
      return;
    }
    if (!Number.isInteger(quoteValidityDays) || quoteValidityDays < 1 || quoteValidityDays > 7) {
      setQuoteFormError('Quotation validity period must be between 1 and 7 days.');
      return;
    }
    if (!Number.isFinite(quoteDeliveryCharges) || quoteDeliveryCharges < 0) {
      setQuoteFormError('Delivery charges cannot be negative.');
      return;
    }
    if (!supplierConfirmed) {
      setQuoteFormError('Explicit supplier confirmation is required before issuing this quotation.');
      return;
    }
    const cleanUnitPrice = Math.round(quoteUnitPrice * 100) / 100;
    const cleanDelivery = Math.round(quoteDeliveryCharges * 100) / 100;
    const validUntilMs = Date.now() + quoteValidityDays * 24 * 60 * 60 * 1000;
    const fp = `${orderId}|${cleanUnitPrice}|${quoteOfferedQty}|${quoteCurrency}|${cleanDelivery}|${leadTimeDays}|${quoteValidityDays}|${quoteTaxInfo.trim()}|${quoteTerms.trim()}|${quoteNotes.trim()}`;
    if (!quoteAttemptRef.current || quoteAttemptRef.current.fingerprint !== fp) {
      quoteAttemptRef.current = { fingerprint: fp, key: crypto.randomUUID() };
    }
    setQuoteFormError('');
    setBusyId(orderId);
    try {
      const res = await submitQuotationForSupplierOrder({
        idempotencyKey: quoteAttemptRef.current.key,
        orderId,
        unitPrice: cleanUnitPrice,
        offeredQuantity: quoteOfferedQty,
        currency: quoteCurrency,
        deliveryCharges: cleanDelivery,
        ...(quoteTaxInfo.trim() ? { taxInfo: quoteTaxInfo.trim() } : {}),
        ...(quoteTerms.trim() ? { termsAndConditions: quoteTerms.trim() } : {}),
        validUntilMs,
        leadTimeDays,
        ...(quoteNotes.trim() ? { notes: quoteNotes.trim() } : {}),
        supplierConfirmation: true,
      });
      setSupplierOrderToQuote(null);
      quoteAttemptRef.current = null;
      notify(`Quotation ${res.quoteId.slice(0, 8)}… issued for order request.`);
      await refresh();
    } catch (err) {
      setQuoteFormError(err instanceof Error ? err.message : 'Unable to submit quotation.');
    } finally {
      setBusyId('');
    }
  };

  const quoteRecords = records as QuoteRecord[];
  const filteredQuotes = quoteRecords.filter((q) => statusFilter === 'all' || q.status === statusFilter);
  const orderRecords = (records as OrderRecord[]).filter((o) => {
    if (orderStatusFilter === 'all') return true;
    if (orderStatusFilter === 'awaiting_approval') {
      return o.status === 'awaiting_approval' || o.status === 'pending_supplier_acceptance';
    }
    if (orderStatusFilter === 'rejected') {
      return o.status === 'rejected' || o.status === 'rejected_by_supplier';
    }
    return o.status === orderStatusFilter;
  });

  const sortedBuyerComparison = useMemo(() => {
    const list = [...quoteRecords];
    const isOrderable = (q: QuoteRecord) => q.status === 'issued' && (!q.validUntilMs || q.validUntilMs > Date.now());
    list.sort((a, b) => {
      const aOk = isOrderable(a) ? 0 : 1;
      const bOk = isOrderable(b) ? 0 : 1;
      if (aOk !== bOk) return aOk - bOk;
      if (sortBy === 'lowest_price') {
        return (computeTotal(a) ?? Number.MAX_SAFE_INTEGER) - (computeTotal(b) ?? Number.MAX_SAFE_INTEGER);
      }
      if (sortBy === 'fastest_delivery') {
        return (a.leadTimeDays ?? Number.MAX_SAFE_INTEGER) - (b.leadTimeDays ?? Number.MAX_SAFE_INTEGER);
      }
      return (b.quotedQuantity ?? -1) - (a.quotedQuantity ?? -1);
    });
    return list;
  }, [quoteRecords, sortBy]);

  const matchedModalInv = quoteToIssue ? findInventoryForQuote(quoteToIssue) : undefined;
  const modalAvailStock = quoteToIssue ? availableUncommittedStock(matchedModalInv, quoteToIssue.quoteId || quoteToIssue.id) : 0;
  const previewSubtotal = Math.round(Number(quoteUnitPrice || 0) * Number(quoteOfferedQty || 0) * 100) / 100;
  const previewTotal = Math.round((previewSubtotal + Number(quoteDeliveryCharges || 0)) * 100) / 100;

  const orderModalDelivery = typeof quoteToOrder?.deliveryCharges === 'number' && Number.isFinite(quoteToOrder.deliveryCharges)
    ? quoteToOrder.deliveryCharges
    : 0;
  const orderModalSubtotal = Math.round(Number(quoteToOrder?.quotedUnitPrice || 0) * Number(orderQuantity || 0) * 100) / 100;
  const orderModalTotal = Math.round((orderModalSubtotal + orderModalDelivery) * 100) / 100;

  return (
    <DashboardLayout title={activeView === 'quotations' ? 'Quotations' : 'Orders'}>
      {toast && <div role="status" className="rounded-xl border border-[#22C98A]/40 bg-[#22C98A]/15 px-4 py-3 text-xs text-[#22C98A] flex items-center gap-2"><CheckCircle2 className="w-4 h-4" />{toast}</div>}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="text-[11px] font-mono-tech uppercase tracking-wider text-[#00D5FF]">{role.toUpperCase()} • COMMERCIAL RECORDS</span>
          <h2 className="text-2xl font-bold font-display text-[#F5F7FF] mt-0.5">{role === 'buyer' ? (activeView === 'quotations' ? 'Quotation Comparison & Orders' : 'Purchase Orders') : 'Quotations & Order Pipeline'}</h2>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {activeView === 'orders' && role === 'buyer' && (
            <button
              type="button"
              onClick={openNewOrderModal}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#397BFF] to-[#00D5FF] px-4 py-2 text-xs font-semibold text-white"
            >
              <Plus className="w-3.5 h-3.5" />New Order Request
            </button>
          )}
          {activeView === 'quotations' && role === 'buyer' && (
            <button type="button" onClick={handleAskBuyerComparison} className="inline-flex items-center gap-1.5 rounded-xl border border-[#00D5FF]/40 bg-[#00D5FF]/10 px-3.5 py-2 text-xs font-semibold text-[#00D5FF]">
              <Bot className="w-3.5 h-3.5" />Ask AI to Compare Quotations
            </button>
          )}
          {activeView === 'quotations' && role === 'supplier' && (
            <button type="button" onClick={() => setShowAgentPanel((v) => !v)} className="inline-flex items-center gap-1.5 rounded-xl border border-[#B197FF]/40 bg-[#875BFF]/15 px-3.5 py-2 text-xs font-semibold text-[#D6C8FF]">
              <Bot className="w-3.5 h-3.5" />{showAgentPanel ? 'Hide AI Draft Assistant' : 'AI Draft Assistant'}
            </button>
          )}
          {role === 'supplier' && <div className="inline-flex rounded-xl border border-white/10 bg-[#0C1324] p-1">
            <button onClick={() => setTab('quotations')} className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold ${tab === 'quotations' ? 'bg-[#397BFF] text-white' : 'text-[#9AA9C2]'}`}><FileText className="w-3.5 h-3.5" />Quotations</button>
            <button onClick={() => setTab('orders')} className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold ${tab === 'orders' ? 'bg-[#397BFF] text-white' : 'text-[#9AA9C2]'}`}><ShoppingBag className="w-3.5 h-3.5" />Orders</button>
          </div>}
        </div>
      </div>

      <GlassCard className="p-3.5 flex items-start gap-2.5 text-xs text-[#9AA9C2]">
        <Info className="w-4 h-4 text-[#00D5FF] shrink-0 mt-0.5" />
        <span>Only your company&apos;s quotations and orders are shown here. Catalogue listings are not confirmed quotations. Orders require buyer confirmation and supplier acceptance before stock is updated.</span>
      </GlassCard>

      {activeView === 'quotations' && showAgentPanel && (
        <AgentChat
          title={role === 'buyer' ? 'Buyer AI Quotation Comparison Assistant' : 'Supplier AI Quotation Draft Assistant'}
          externalPrompt={agentPrompt}
        />
      )}

      {role === 'buyer' && activeView === 'quotations' && !loading && (
        <VoiceQuotationsSection
          records={voiceQuotations}
          defaultOpenSummary={searchParams.get('summary') === '1'}
        />
      )}

      {role === 'buyer' && activeView === 'quotations' && !loading && quoteRecords.length > 0 && (
        <GlassCard className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-[#F5F7FF]">Side-by-Side Quotation Comparison</h3>
              <p className="text-xs text-[#9AA9C2] mt-0.5">Compare actual supplier-confirmed offers. Expired, pending, declined, or already-ordered quotations cannot be ordered.</p>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <ArrowUpDown className="w-3.5 h-3.5 text-[#00D5FF]" />
              <label htmlFor="quote-sort" className="text-[#9AA9C2]">Sort by:</label>
              <select
                id="quote-sort"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortKey)}
                className="rounded-xl border border-white/15 bg-[#0C1324] px-3 py-1.5 text-xs text-[#F5F7FF]"
              >
                <option value="lowest_price">Lowest Total Price</option>
                <option value="fastest_delivery">Fastest Delivery</option>
                <option value="highest_quantity">Highest Offered Quantity</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-white/10 text-[11px] uppercase text-[#9AA9C2]">
                  <th className="py-2.5 pr-3">Supplier</th>
                  <th className="py-2.5 pr-3">Part & Brand</th>
                  <th className="py-2.5 pr-3">Req / Offered Qty</th>
                  <th className="py-2.5 pr-3">Unit Price</th>
                  <th className="py-2.5 pr-3">Subtotal</th>
                  <th className="py-2.5 pr-3">Delivery</th>
                  <th className="py-2.5 pr-3">Tax</th>
                  <th className="py-2.5 pr-3">Total Amount</th>
                  <th className="py-2.5 pr-3">Lead Time</th>
                  <th className="py-2.5 pr-3">Validity & Terms</th>
                  <th className="py-2.5 pr-3">Status</th>
                  <th className="py-2.5">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {sortedBuyerComparison.map((q) => {
                  const isExpired = q.status === 'expired' || (q.status === 'issued' && typeof q.validUntilMs === 'number' && q.validUntilMs <= Date.now());
                  const canOrder = q.status === 'issued' && !isExpired;
                  const meta = statusMeta(isExpired ? 'expired' : q.status, 'buyer');
                  const sub = computeSubtotal(q);
                  const total = computeTotal(q);
                  return (
                    <tr key={`cmp-${q.id}`} className={!canOrder ? 'opacity-70' : ''}>
                      <td className="py-3 pr-3 font-semibold text-white">{q.supplierCompanyName || 'Supplier'}</td>
                      <td className="py-3 pr-3">
                        <div className="font-medium text-white">{q.productName || 'Part'}</div>
                        <div className="text-[11px] text-[#9AA9C2]">{q.partNumber || '—'}{q.brand ? ` · ${q.brand}` : ''}</div>
                      </td>
                      <td className="py-3 pr-3 text-[#F5F7FF]">{q.requestedQuantity ?? '—'} / {q.quotedQuantity ?? '—'}</td>
                      <td className="py-3 pr-3 text-[#22C98A]">{money(q.quotedUnitPrice, q.currency)}</td>
                      <td className="py-3 pr-3 text-[#F5F7FF]">{money(sub, q.currency)}</td>
                      <td className="py-3 pr-3 text-[#F5F7FF]">{typeof q.deliveryCharges === 'number' ? money(q.deliveryCharges, q.currency) : '—'}</td>
                      <td className="py-3 pr-3 text-[#9AA9C2]">{q.taxInfo || '—'}</td>
                      <td className="py-3 pr-3 font-semibold text-[#00D5FF]">{money(total, q.currency)}</td>
                      <td className="py-3 pr-3 text-[#F5F7FF]">{q.leadTimeDays === undefined ? '—' : `${q.leadTimeDays} days`}</td>
                      <td className="py-3 pr-3 text-[#9AA9C2] max-w-[180px]">
                        <div>{q.validUntilMs ? new Date(q.validUntilMs).toLocaleDateString() : '—'}</div>
                        {q.termsAndConditions && <div className="truncate text-[11px]" title={q.termsAndConditions}>{q.termsAndConditions}</div>}
                      </td>
                      <td className="py-3 pr-3">
                        <span className={`inline-block rounded-full border px-2 py-0.5 text-[10px] uppercase ${meta.badgeClass}`}>{meta.label}</span>
                      </td>
                      <td className="py-3">
                        <button
                          type="button"
                          disabled={!canOrder}
                          onClick={() => openOrderConfirmModal(q)}
                          className="rounded-lg bg-[#397BFF] px-3 py-1.5 text-[11px] font-semibold text-white disabled:opacity-35 disabled:cursor-not-allowed"
                        >
                          {canOrder ? 'Confirm Order' : 'Unavailable'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </GlassCard>
      )}

      {activeView === 'quotations' && (
        <div className="flex flex-wrap gap-2">
          {[
            { id: 'all', label: 'All' },
            { id: 'requested', label: role === 'buyer' ? 'Awaiting Response' : 'Pending Response' },
            { id: 'issued', label: role === 'buyer' ? 'Quotation Received' : 'Submitted' },
            { id: 'expired', label: 'Expired' },
            { id: 'declined', label: 'Declined' },
            { id: 'ordered', label: 'Ordered' },
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setStatusFilter(f.id)}
              className={`rounded-xl border px-3 py-1.5 text-xs transition-colors ${statusFilter === f.id ? 'border-[#00D5FF] bg-[#00D5FF]/15 text-[#00D5FF]' : 'border-white/10 bg-[#0C1324] text-[#9AA9C2] hover:text-white'}`}
            >
              {f.label}
            </button>
          ))}
        </div>
      )}

      {role === 'buyer' && activeView === 'orders' && <BuyerLocationBar />}

      {activeView === 'orders' && (
        <div className="flex flex-wrap gap-2">
          {[
            { id: 'all', label: 'All Orders' },
            { id: 'request_submitted', label: 'Request Submitted' },
            { id: 'supplier_discovery_pending', label: 'Discovery Pending' },
            { id: 'supplier_contacted', label: 'Supplier Contacted' },
            { id: 'supplier_responded', label: 'Supplier Responded' },
            { id: 'quotation_received', label: 'Quotation Received' },
            { id: 'awaiting_approval', label: 'Awaiting Approval' },
            { id: 'confirmed', label: 'Confirmed' },
            { id: 'rejected', label: 'Rejected' },
            { id: 'cancelled', label: 'Cancelled' },
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setOrderStatusFilter(f.id)}
              className={`rounded-xl border px-3 py-1.5 text-xs transition-colors ${orderStatusFilter === f.id ? 'border-[#00D5FF] bg-[#00D5FF]/15 text-[#00D5FF]' : 'border-white/10 bg-[#0C1324] text-[#9AA9C2] hover:text-white'}`}
            >
              {f.label}
            </button>
          ))}
        </div>
      )}

      {error && <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">{error}</div>}
      {loading ? <p className="py-10 text-center text-sm text-slate-400">Loading secure commercial records…</p> : activeView === 'quotations' ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filteredQuotes.map((record) => {
            const quoteId = record.quoteId || record.id;
            const isExpired = record.status === 'expired' || (record.status === 'issued' && typeof record.validUntilMs === 'number' && record.validUntilMs <= Date.now());
            const isSupplierRequest = role === 'supplier' && record.status === 'requested';
            const isBuyerOffer = role === 'buyer' && record.status === 'issued' && !isExpired;
            const meta = statusMeta(isExpired ? 'expired' : record.status, role);
            const total = computeTotal(record);
            return <GlassCard key={record.id} className="p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="font-mono-tech text-xs text-[#00D5FF]">{quoteId}</span>
                  <h3 className="text-base font-bold text-[#F5F7FF] mt-1">{record.productName || 'Spare part request'}</h3>
                  <p className="text-xs text-[#9AA9C2]">{record.partNumber || 'Part number unavailable'}{record.brand ? ` · ${record.brand}` : ''}</p>
                  <p className="text-xs text-[#9AA9C2] mt-1">{role === 'buyer' ? `Supplier: ${record.supplierCompanyName || 'Supplier'}` : `Buyer: ${record.buyerCompanyName || 'Buyer'}`}</p>
                </div>
                <span className={`rounded-full border px-2.5 py-1 text-[10px] uppercase ${meta.badgeClass}`}>{meta.label}</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 rounded-xl bg-[#0C1324] border border-white/5 p-3 text-xs">
                <div><span className="text-[10px] text-[#9AA9C2] block">Requested qty</span><span className="text-[#F5F7FF]">{record.requestedQuantity ?? '—'}</span></div>
                <div><span className="text-[10px] text-[#9AA9C2] block">Offered qty</span><span className="text-[#F5F7FF]">{record.quotedQuantity ?? 'Pending'}</span></div>
                <div><span className="text-[10px] text-[#9AA9C2] block">Unit price</span><span className="font-semibold text-[#22C98A]">{money(record.quotedUnitPrice, record.currency)}</span></div>
                <div><span className="text-[10px] text-[#9AA9C2] block">Delivery charges</span><span className="text-[#F5F7FF]">{typeof record.deliveryCharges === 'number' ? money(record.deliveryCharges, record.currency) : '—'}</span></div>
                <div><span className="text-[10px] text-[#9AA9C2] block">Total amount</span><span className="font-semibold text-[#00D5FF]">{money(total, record.currency)}</span></div>
                <div><span className="text-[10px] text-[#9AA9C2] block">Lead time</span><span className="text-[#F5F7FF]">{record.leadTimeDays === undefined ? 'Pending' : `${record.leadTimeDays} days`}</span></div>
              </div>
              {record.requirementSummary && <p className="text-xs text-[#9AA9C2]">Requirement: {record.requirementSummary}</p>}
              {record.deliveryLocation && <p className="text-xs text-[#9AA9C2]">Delivery location: {record.deliveryLocation}{record.requiredByDate ? ` · Needed by: ${record.requiredByDate}` : ''}</p>}
              {record.taxInfo && <p className="text-xs text-[#9AA9C2]">Tax info: {record.taxInfo}</p>}
              {record.termsAndConditions && <p className="text-xs text-[#9AA9C2]">Terms: {record.termsAndConditions}</p>}
              {record.notes && <p className="text-xs text-[#9AA9C2]">Supplier message: {record.notes}</p>}
              <p className="text-[11px] text-[#9AA9C2]">
                Requested: {dateLabel(record.createdAt)}
                {record.respondedAt ? ` • Responded: ${dateLabel(record.respondedAt)}` : ''}
                {record.validUntilMs ? ` • Valid until: ${new Date(record.validUntilMs).toLocaleString()}` : ''}
              </p>
              {isSupplierRequest && <div className="flex flex-wrap gap-2">
                <button disabled={busyId === quoteId} onClick={() => openIssueModal(record)} className="rounded-xl bg-[#875BFF] px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-50">Prepare & Issue Quotation</button>
                <button disabled={busyId === quoteId} onClick={() => openAiDraftForQuote(record)} className="rounded-xl border border-[#B197FF]/40 bg-[#875BFF]/10 px-3.5 py-2 text-xs text-[#D6C8FF] disabled:opacity-50">Ask AI for Draft</button>
                <button disabled={busyId === quoteId} onClick={() => void declineSupplierRequest(record)} className="rounded-xl border border-rose-400/30 bg-rose-400/10 px-3.5 py-2 text-xs text-rose-200 disabled:opacity-50">Decline</button>
              </div>}
              {isBuyerOffer && <button onClick={() => openOrderConfirmModal(record)} className="rounded-xl bg-[#397BFF] px-4 py-2 text-xs font-semibold text-white">Review and place order</button>}
              {role === 'buyer' && record.status === 'requested' && <p className="text-xs text-amber-200">Request submitted • Waiting for supplier to confirm price, stock, and terms.</p>}
              {isExpired && <p className="text-xs text-slate-300">This quotation validity period has expired and cannot be ordered.</p>}
              {record.status === 'declined' && <p className="text-xs text-rose-200">The supplier declined this request.</p>}
              {record.status === 'ordered' && <p className="text-xs text-[#22C98A]">An order has already been created from this quotation.</p>}
            </GlassCard>;
          })}
          {role === 'supplier' && liveRfqs.length > 0 && (
            <GlassCard className="lg:col-span-2 p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-[#F5F7FF]">Live Open Buyer RFQs ({liveRfqs.length})</h3>
                <span className="text-[11px] font-mono-tech text-[#06B6D4]">REAL-TIME FIRESTORE</span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {liveRfqs.slice(0, 12).map((rfq) => (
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
                          onClick={() => void handleLiveRfqResponse(rfq, 'quoted')}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/20 border border-emerald-400/35 px-2.5 py-1 text-[10px] font-semibold text-emerald-200 cursor-pointer disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-3 h-3" /> Available
                        </button>
                        <button
                          type="button"
                          disabled={busyId === rfq.id}
                          onClick={() => void handleLiveRfqResponse(rfq, 'closed')}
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
          {filteredQuotes.length === 0 && <GlassCard className="lg:col-span-2 p-8 text-center"><FileText className="w-8 h-8 mx-auto text-[#00D5FF] mb-2"/><p className="text-sm text-[#F5F7FF]">No quotation records match this filter.</p><p className="text-xs text-[#9AA9C2] mt-1">Buyer: search the supplier catalogue and authorize quotation requests. Supplier: review incoming RFQs and issue stock-verified quotations.</p></GlassCard>}
        </div>
      ) : (
        <div className="space-y-4">
          {orderRecords.map((record) => {
            const orderId = record.orderId || record.id;
            const pendingSupplier =
              role === 'supplier' &&
              (record.status === 'pending_supplier_acceptance' ||
                record.status === 'awaiting_approval');
            const isProcurementSupplierRequest =
              role === 'supplier' && record.recordType === 'supplier_order_request';
            const canRespondToSupplierRequest =
              isProcurementSupplierRequest &&
              ['request_submitted', 'supplier_contacted', 'supplier_responded'].includes(record.status);
            const oMeta = getProcurementStatusMeta(record.status);
            const linkedQuoteId = record.quotationId || record.quoteId;

            return (
              <GlassCard key={record.id} className="p-5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono-tech text-xs text-[#00D5FF]">
                        {role === 'buyer'
                          ? record.buyerOrderRef || orderId
                          : record.buyerOrderRef || record.supplierOrderRef || orderId}
                      </span>
                      {role === 'supplier' && record.supplierOrderRef && (
                        <span className="font-mono-tech text-[11px] text-[#9AA9C2]">
                          ({record.supplierOrderRef})
                        </span>
                      )}
                    </div>
                    <h3 className="text-base font-bold text-[#F5F7FF] mt-1">
                      {record.productName || 'Procurement Order'}{' '}
                      {record.partNumber ? `(${record.partNumber})` : ''}
                      {record.brand ? ` · ${record.brand}` : ''}
                    </h3>
                    <p className="text-xs text-[#9AA9C2]">
                      {role === 'buyer'
                        ? record.supplierCompanyName
                          ? `Selected Supplier: ${record.supplierCompanyName}`
                          : `${record.matchedSupplierCount ?? 0} matched supplier(s)`
                        : `Buyer: ${record.buyerCompanyName || 'Buyer'}`}
                      {record.modelNumber ? ` · Model: ${record.modelNumber}` : ''}
                    </p>
                  </div>
                  <span className={`rounded-full border px-2.5 py-1 text-[10px] uppercase ${oMeta.badgeClass}`}>
                    {oMeta.label}
                  </span>
                </div>

                {role === 'supplier' ? (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-xl bg-[#0C1324] border border-white/5 p-3 text-xs">
                    <div>
                      <span className="text-[10px] text-[#9AA9C2] block">Buyer request ref</span>
                      <span className="font-mono-tech text-[#00D5FF]">{record.buyerOrderRef || orderId.slice(0, 10)}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-[#9AA9C2] block">Model / Quantity</span>
                      <span>{record.modelNumber || '—'} · Qty {record.quantity ?? '—'}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-[#9AA9C2] block">Product availability</span>
                      <span>{getAvailabilityLabel(record.availability)}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-[#9AA9C2] block">Request date</span>
                      <span>{dateLabel(record.requestDateMs || record.createdAt)}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-[#9AA9C2] block">Supplier response status</span>
                      <span className="capitalize">{(record.supplierResponseStatus || (record.status === 'confirmed' ? 'accepted' : 'pending')).replaceAll('_', ' ')}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-[#9AA9C2] block">Quotation status</span>
                      <span className="capitalize">{(record.quotationStatus || (linkedQuoteId ? 'issued' : 'not_started')).replaceAll('_', ' ')}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-[#9AA9C2] block">Quoted / Order Total</span>
                      <span className="text-[#22C98A] font-semibold">{money(record.totalAmount, record.currency)}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-[#9AA9C2] block">Order status</span>
                      <span>{oMeta.label}</span>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 rounded-xl bg-[#0C1324] border border-white/5 p-3 text-xs">
                    <div><span className="text-[10px] text-[#9AA9C2] block">Quantity</span><span>{record.quantity ?? '—'}</span></div>
                    <div><span className="text-[10px] text-[#9AA9C2] block">Unit price</span><span>{money(record.unitPrice, record.currency)}</span></div>
                    <div><span className="text-[10px] text-[#9AA9C2] block">Delivery</span><span>{typeof record.deliveryCharges === 'number' ? money(record.deliveryCharges, record.currency) : '—'}</span></div>
                    <div><span className="text-[10px] text-[#9AA9C2] block">Total amount</span><span className="text-[#22C98A] font-semibold">{money(record.totalAmount, record.currency)}</span></div>
                    <div><span className="text-[10px] text-[#9AA9C2] block">Payment</span><span>{record.paymentStatus || 'not_started'}</span></div>
                  </div>
                )}

                {record.description && (
                  <p className="text-xs text-[#9AA9C2]">Requirement: {record.description}</p>
                )}
                {record.deliveryAddress && (
                  <p className="text-xs text-[#9AA9C2]">Delivery address: {record.deliveryAddress}</p>
                )}
                {record.rejectionReason && (
                  <p className="text-xs text-rose-200">Supplier rejection reason: {record.rejectionReason}</p>
                )}
                {record.cancellationReason && (
                  <p className="text-xs text-slate-300">Cancellation reason: {record.cancellationReason}</p>
                )}
                <p className="text-[11px] text-[#9AA9C2]">
                  Created: {dateLabel(record.requestDateMs || record.createdAt)}
                  {record.respondedAt ? ` • Supplier response: ${dateLabel(record.respondedAt)}` : ''}
                </p>

                {role === 'buyer' && record.recordType === 'procurement_request' && (
                  <BuyerOrderDiscoverySection
                    order={record}
                    busyId={busyId}
                    buyerHasCoords={Boolean(buyerCoordinates)}
                    defaultLanguage={preferredLanguage}
                    hasAgentApi={HAS_API_ENDPOINT}
                    realTestCallReadiness={realTestReadiness}
                    onRefreshDiscovery={handleRefreshOrderDiscovery}
                    onContactSuppliers={handleContactOrderSuppliers}
                    onStartOrderCalls={handleStartOrderCalls}
                    onRetryOrderCall={handleRetryOrderCall}
                    onApproveQuotation={handleOpenOrderQuoteApproval}
                    onCancelOrder={handleCancelBuyerOrder}
                  />
                )}

                {role === 'supplier' && (record.recordType === 'supplier_order_request' || record.callId || (record.callStatus && record.callStatus !== 'not_started')) && (
                  <div className="rounded-xl border border-[#00D5FF]/20 bg-[#070B16]/80 p-3.5 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <PhoneCall className="w-3.5 h-3.5 text-[#00D5FF]" />
                        <span className="font-semibold text-[#F5F7FF]">
                          AI Voice Call Activity &amp; Recorded Response
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`rounded-full border px-2 py-0.5 text-[10px] ${getCallStatusMeta(record.callStatus).badgeClass}`}>
                          {getCallStatusMeta(record.callStatus).label}
                        </span>
                        <span className="rounded border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] text-[#9AA9C2]">
                          Approval: {record.buyerApproved ? 'Buyer approved — confirm order' : 'Not approved yet'}
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] text-[#9AA9C2]">
                      <div>
                        <span className="block text-[10px]">Conversation date</span>
                        <span className="text-[#F5F7FF]">{dateLabel(record.callDateMs || undefined)}</span>
                      </div>
                      <div>
                        <span className="block text-[10px]">Call duration / Attempts</span>
                        <span className="text-[#F5F7FF]">
                          {record.callDurationSeconds ? `${record.callDurationSeconds}s` : '—'} · {record.callAttemptCount ?? 0} attempt(s)
                        </span>
                      </div>
                      <div>
                        <span className="block text-[10px]">Quotation status</span>
                        <span className="capitalize text-[#F5F7FF]">
                          {(record.quotationStatus || (linkedQuoteId ? 'issued' : 'not_started')).replaceAll('_', ' ')}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[10px]">Order approval status</span>
                        <span className="text-[#F5F7FF]">{oMeta.label}</span>
                      </div>
                    </div>

                    {record.callErrorStatus && (
                      <p className="text-[11px] text-rose-200">
                        Call note: {record.callErrorStatus}
                      </p>
                    )}

                    {record.callSummary && (
                      <p className="text-[11px] text-[#F5F7FF]">
                        <span className="text-[#9AA9C2]">AI Call Summary:</span> {record.callSummary}
                      </p>
                    )}
                    <p className="text-[11px] text-[#9AA9C2]">
                      Phone responses are advisory only until you issue a formal quotation and both sides confirm.
                    </p>

                    {record.callExtracted && (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-lg border border-white/5 bg-[#0C1324] p-2.5 text-[11px]">
                        <div>
                          <span className="block text-[10px] text-[#9AA9C2]">Recorded availability</span>
                          <span className="text-[#F5F7FF]">{formatExtractedField(record.callExtracted.availability)}</span>
                        </div>
                        <div>
                          <span className="block text-[10px] text-[#9AA9C2]">Recorded qty</span>
                          <span className="text-[#F5F7FF]">{formatExtractedField(record.callExtracted.availableQuantity)}</span>
                        </div>
                        <div>
                          <span className="block text-[10px] text-[#9AA9C2]">Recorded price</span>
                          <span className="text-[#22C98A]">
                            {money(record.callExtracted.unitPrice ?? undefined, record.callExtracted.currency)}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[10px] text-[#9AA9C2]">Delivery estimate</span>
                          <span className="text-[#F5F7FF]">
                            {formatExtractedField(record.callExtracted.deliveryEstimate)}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[10px] text-[#9AA9C2]">Grade / Condition</span>
                          <span className="text-[#F5F7FF]">
                            {formatExtractedField(record.callExtracted.partGrade)} / {formatExtractedField(record.callExtracted.condition)}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[10px] text-[#9AA9C2]">Warranty</span>
                          <span className="text-[#F5F7FF]">{formatExtractedField(record.callExtracted.warranty)}</span>
                        </div>
                        <div>
                          <span className="block text-[10px] text-[#9AA9C2]">Return policy</span>
                          <span className="text-[#F5F7FF]">{formatExtractedField(record.callExtracted.returnPolicy)}</span>
                        </div>
                        <div>
                          <span className="block text-[10px] text-[#9AA9C2]">Recorded decision</span>
                          <span className="text-[#F5F7FF]">{formatExtractedField(record.callExtracted.supplierDecision)}</span>
                        </div>
                      </div>
                    )}

                    {record.callTranscriptAvailable && record.callTranscript && (
                      <div>
                        <button
                          type="button"
                          onClick={() =>
                            setOpenSupTranscripts((prev) => ({
                              ...prev,
                              [orderId]: !prev[orderId],
                            }))
                          }
                          className="text-[11px] text-[#00D5FF] hover:underline"
                        >
                          {openSupTranscripts[orderId] ? 'Hide Consented Transcript' : 'View Consented Transcript'}
                        </button>
                        {openSupTranscripts[orderId] && (
                          <pre className="mt-1.5 max-h-40 overflow-y-auto whitespace-pre-wrap rounded-lg border border-white/10 bg-[#050811] p-2.5 text-[10px] text-[#D7E0F5]">
                            {record.callTranscript}
                          </pre>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {canRespondToSupplierRequest && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {record.supplierResponseStatus !== 'available' && (
                      <button
                        type="button"
                        disabled={busyId === orderId}
                        onClick={() => void handleSupplierOrderAvailability(record, 'available')}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/35 bg-emerald-500/15 px-3.5 py-2 text-xs font-semibold text-emerald-200 disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Confirm Availability
                      </button>
                    )}
                    {record.quotationStatus !== 'issued' && (
                      <button
                        type="button"
                        disabled={busyId === orderId}
                        onClick={() => openSupplierOrderQuoteModal(record)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#875BFF] px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-50"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        Issue Quotation
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busyId === orderId}
                      onClick={() => void handleSupplierOrderAvailability(record, 'decline')}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-rose-400/30 bg-rose-400/10 px-3.5 py-2 text-xs text-rose-200 disabled:opacity-50"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      Decline Request
                    </button>
                  </div>
                )}

                {role === 'supplier' && linkedQuoteId && (
                  <div>
                    <button
                      type="button"
                      onClick={() => setTab('quotations')}
                      className="text-xs text-[#00D5FF] hover:underline"
                    >
                      View linked quotation ({linkedQuoteId.slice(0, 8)}…) →
                    </button>
                  </div>
                )}

                {pendingSupplier && (
                  <div className="flex flex-wrap gap-2">
                    <button disabled={busyId === orderId} onClick={() => openSupplierOrderDecision(record, 'accept')} className="inline-flex items-center gap-1.5 rounded-xl bg-[#22C98A] px-3.5 py-2 text-xs font-semibold text-[#06120D] disabled:opacity-50"><PackageCheck className="w-4 h-4"/>Accept order</button>
                    <button disabled={busyId === orderId} onClick={() => openSupplierOrderDecision(record, 'reject')} className="inline-flex items-center gap-1.5 rounded-xl border border-rose-400/30 bg-rose-400/10 px-3.5 py-2 text-xs text-rose-200 disabled:opacity-50"><XCircle className="w-4 h-4"/>Reject order</button>
                  </div>
                )}
              </GlassCard>
            );
          })}
          {orderRecords.length === 0 && (
            <GlassCard className="p-8 text-center">
              <ShoppingBag className="w-8 h-8 mx-auto text-[#00D5FF] mb-2" />
              <p className="text-sm text-[#F5F7FF]">{t('orders.empty', 'No orders match this filter.')}</p>
              <p className="text-xs text-[#9AA9C2] mt-1">
                {role === 'buyer'
                  ? 'Submit a New Order Request to discover matching Nagpur suppliers or confirm an issued quotation.'
                  : 'Assigned buyer procurement requests and confirmed orders appear here for your company account only.'}
              </p>
            </GlassCard>
          )}
        </div>
      )}

      {/* Supplier Quotation Modal */}
      <Modal isOpen={Boolean(quoteToIssue)} onClose={() => !busyId && setQuoteToIssue(null)} title="Prepare & Issue Supplier Quotation" subtitle="Pricing, quantities, and available stock are verified automatically before issuing." maxWidth="max-w-2xl">
        <form onSubmit={issueSupplierOffer} className="space-y-4 text-xs">
          <div className="rounded-xl border border-white/10 bg-[#070B16] p-3 space-y-1">
            <p className="font-semibold text-[#F5F7FF]">{quoteToIssue?.productName} ({quoteToIssue?.partNumber})</p>
            <p className="text-[#9AA9C2]">Buyer: {quoteToIssue?.buyerCompanyName || 'Buyer'} • Requested: {quoteToIssue?.requestedQuantity ?? '—'} units • Uncommitted inventory: {matchedModalInv ? `${modalAvailStock} of ${matchedModalInv.quantity}` : 'Loading/Not found'}</p>
            {quoteToIssue?.requirementSummary && <p className="text-[#9AA9C2]">Notes: {quoteToIssue.requirementSummary}</p>}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[#9AA9C2] mb-1">Unit Price *</label>
              <input type="number" min="0.01" step="0.01" required value={quoteUnitPrice} onChange={(e) => setQuoteUnitPrice(Number(e.target.value))} className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]" />
            </div>
            <div>
              <label className="block text-[#9AA9C2] mb-1">Currency *</label>
              <select value={quoteCurrency} onChange={(e) => setQuoteCurrency(e.target.value as 'INR' | 'USD' | 'EUR')} className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]">
                <option value="INR">INR ₹</option>
                <option value="USD">USD $</option>
                <option value="EUR">EUR €</option>
              </select>
            </div>
            <div>
              <label className="block text-[#9AA9C2] mb-1">Offered Quantity *</label>
              <input type="number" min="1" max={quoteToIssue?.requestedQuantity || 1} step="1" required value={quoteOfferedQty} onChange={(e) => setQuoteOfferedQty(Number(e.target.value))} className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]" />
            </div>
            <div>
              <label className="block text-[#9AA9C2] mb-1">Estimated Delivery (days) *</label>
              <input type="number" min="0" max="365" step="1" required value={leadTimeDays} onChange={(e) => setLeadTimeDays(Number(e.target.value))} className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]" />
            </div>
            <div>
              <label className="block text-[#9AA9C2] mb-1">Validity Period (1–7 days) *</label>
              <input type="number" min="1" max="7" step="1" required value={quoteValidityDays} onChange={(e) => setQuoteValidityDays(Number(e.target.value))} className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]" />
            </div>
            <div>
              <label className="block text-[#9AA9C2] mb-1">Delivery Charges (optional)</label>
              <input type="number" min="0" step="0.01" value={quoteDeliveryCharges} onChange={(e) => setQuoteDeliveryCharges(Number(e.target.value))} className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]" />
            </div>
          </div>

          <div>
            <label className="block text-[#9AA9C2] mb-1">Tax Information (optional — never assumed)</label>
            <input type="text" maxLength={200} value={quoteTaxInfo} onChange={(e) => setQuoteTaxInfo(e.target.value)} placeholder="e.g. GST 18% extra as applicable" className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]" />
          </div>
          <div>
            <label className="block text-[#9AA9C2] mb-1">Terms and Conditions (optional)</label>
            <textarea maxLength={1000} rows={2} value={quoteTerms} onChange={(e) => setQuoteTerms(e.target.value)} placeholder="Warranty, dispatch, payment, or return terms" className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]" />
          </div>
          <div>
            <label className="block text-[#9AA9C2] mb-1">Message to Buyer (optional)</label>
            <textarea maxLength={500} rows={2} value={quoteNotes} onChange={(e) => setQuoteNotes(e.target.value)} className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]" />
          </div>

          <div className="rounded-xl border border-cyan-400/20 bg-cyan-400/5 p-3 flex flex-wrap justify-between gap-2 text-xs">
            <span>Subtotal: <strong>{money(previewSubtotal, quoteCurrency)}</strong></span>
            <span>Delivery: <strong>{money(quoteDeliveryCharges || 0, quoteCurrency)}</strong></span>
            <span>Estimated Total: <strong className="text-[#00D5FF]">{money(previewTotal, quoteCurrency)}</strong></span>
          </div>

          <label className="flex items-start gap-2 rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-amber-100">
            <input type="checkbox" checked={supplierConfirmed} onChange={(e) => setSupplierConfirmed(e.target.checked)} className="mt-0.5" />
            <span>I explicitly confirm this quotation's unit price, offered quantity, delivery charges, terms, and validity, and authorize sending it to the buyer.</span>
          </label>

          {quoteFormError && <p role="alert" className="text-xs text-rose-300">{quoteFormError}</p>}

          <div className="flex justify-end gap-2">
            <button type="button" disabled={Boolean(busyId)} onClick={() => setQuoteToIssue(null)} className="rounded-xl border border-white/15 px-4 py-2.5 text-slate-300">Cancel</button>
            <button disabled={Boolean(busyId) || !supplierConfirmed} type="submit" className="rounded-xl bg-[#875BFF] px-5 py-2.5 font-semibold text-white disabled:opacity-40">
              {busyId ? 'Submitting Quotation…' : 'Confirm & Issue Quotation'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Buyer Order Confirmation Modal */}
      <Modal isOpen={Boolean(quoteToOrder)} onClose={() => !busyId && setQuoteToOrder(null)} title="Review & Confirm Purchase Order" subtitle="Explicit buyer confirmation is required. Supplier acceptance is still required before stock is deducted; payment is not started." maxWidth="max-w-2xl">
        <form onSubmit={confirmBuyerOrder} className="space-y-4 text-xs">
          <div className="rounded-xl border border-white/10 bg-[#070B16] p-3.5 space-y-1.5">
            <p className="font-semibold text-[#F5F7FF]">{quoteToOrder?.productName} ({quoteToOrder?.partNumber}){quoteToOrder?.brand ? ` · ${quoteToOrder.brand}` : ''}</p>
            <p className="text-[#9AA9C2]">Supplier: {quoteToOrder?.supplierCompanyName} • Unit price: {money(quoteToOrder?.quotedUnitPrice, quoteToOrder?.currency)} • Max offered: {quoteToOrder?.quotedQuantity ?? '—'}</p>
            <p className="text-[#9AA9C2]">Estimated delivery: {quoteToOrder?.leadTimeDays ?? '—'} days • Valid until: {quoteToOrder?.validUntilMs ? new Date(quoteToOrder.validUntilMs).toLocaleString() : '—'}</p>
            {quoteToOrder?.taxInfo && <p className="text-[#9AA9C2]">Tax info: {quoteToOrder.taxInfo}</p>}
            {quoteToOrder?.termsAndConditions && <p className="text-[#9AA9C2]">Terms: {quoteToOrder.termsAndConditions}</p>}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[#9AA9C2] mb-1">Confirmed Order Quantity *</label>
              <input type="number" min="1" max={quoteToOrder?.quotedQuantity || 1} step="1" required value={orderQuantity} onChange={(e) => setOrderQuantity(Number(e.target.value))} className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]"/>
            </div>
            <div className="rounded-xl border border-cyan-400/20 bg-cyan-400/5 p-3 space-y-1">
              <div className="flex justify-between"><span>Subtotal:</span><span>{money(orderModalSubtotal, quoteToOrder?.currency)}</span></div>
              <div className="flex justify-between"><span>Delivery charges:</span><span>{money(orderModalDelivery, quoteToOrder?.currency)}</span></div>
              <div className="flex justify-between font-semibold text-[#00D5FF]"><span>Order Total:</span><span>{money(orderModalTotal, quoteToOrder?.currency)}</span></div>
            </div>
          </div>
          <div>
            <label className="block text-[#9AA9C2] mb-1">Delivery Address *</label>
            <textarea required maxLength={500} value={deliveryAddress} onChange={(e) => setDeliveryAddress(e.target.value)} rows={3} className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]"/>
          </div>
          <label className="flex items-start gap-2 rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-amber-100">
            <input type="checkbox" checked={buyerConfirmed} onChange={(e) => setBuyerConfirmed(e.target.checked)} className="mt-0.5"/>
            <span>I have reviewed all quotation details and explicitly authorize PARTBRIDGE AI to place this purchase order request. I understand it awaits supplier acceptance and payment is not started.</span>
          </label>
          {orderFormError && <p role="alert" className="text-xs text-rose-300">{orderFormError}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" disabled={Boolean(busyId)} onClick={() => setQuoteToOrder(null)} className="rounded-xl border border-white/15 px-4 py-2.5 text-slate-300">Cancel</button>
            <button disabled={!buyerConfirmed || !deliveryAddress.trim() || Boolean(busyId)} type="submit" className="rounded-xl bg-[#397BFF] px-5 py-2.5 font-semibold text-white disabled:opacity-40">
              {busyId ? 'Placing Order…' : 'Confirm Order Request'}
            </button>
          </div>
        </form>
      </Modal>

      {/* New Buyer Procurement Order Request Modal */}
      <Modal
        isOpen={newOrderOpen}
        onClose={() => !busyId && setNewOrderOpen(false)}
        title="Submit Procurement Order Request"
        subtitle="Creates a tracked buyer order and automatically matches eligible registered suppliers without confirming a purchase or charging payment."
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleCreateBuyerOrderRequest} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[#9AA9C2] mb-1">Product / Part Name</label>
              <input type="text" maxLength={150} value={newOrderProductName} onChange={(e) => setNewOrderProductName(e.target.value)} placeholder="e.g. Deep groove ball bearing" className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]" />
            </div>
            <div>
              <label className="block text-[#9AA9C2] mb-1">Part Number</label>
              <input type="text" maxLength={80} value={newOrderPartNumber} onChange={(e) => setNewOrderPartNumber(e.target.value)} placeholder="e.g. 6205-2RS" className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]" />
            </div>
            <div>
              <label className="block text-[#9AA9C2] mb-1">Machine Model Number</label>
              <input type="text" maxLength={100} value={newOrderModelNumber} onChange={(e) => setNewOrderModelNumber(e.target.value)} placeholder="e.g. LATHE-L200" className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]" />
            </div>
            <div>
              <label className="block text-[#9AA9C2] mb-1">Brand (optional)</label>
              <input type="text" maxLength={80} value={newOrderBrand} onChange={(e) => setNewOrderBrand(e.target.value)} placeholder="e.g. SKF" className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]" />
            </div>
            <div>
              <label className="block text-[#9AA9C2] mb-1">Quantity *</label>
              <input type="number" min={1} max={1000000} step={1} required value={newOrderQty} onChange={(e) => setNewOrderQty(Number(e.target.value))} className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]" />
            </div>
            <div>
              <label className="block text-[#9AA9C2] mb-1">Delivery Address *</label>
              <input type="text" maxLength={500} required value={newOrderDelivery} onChange={(e) => setNewOrderDelivery(e.target.value)} placeholder="Nagpur delivery location" className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]" />
            </div>
          </div>
          <div>
            <label className="block text-[#9AA9C2] mb-1">Technical Description / Requirement *</label>
            <textarea required maxLength={3000} rows={3} value={newOrderDesc} onChange={(e) => setNewOrderDesc(e.target.value)} placeholder="Describe operating conditions, grade, or urgency" className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]" />
          </div>
          <label className="flex items-start gap-2 rounded-xl border border-white/10 bg-[#0C1324] p-3 text-[#9AA9C2]">
            <input type="checkbox" checked={newOrderAutoContact} onChange={(e) => { setNewOrderAutoContact(e.target.checked); if (!e.target.checked && !newOrderAutoCall) setNewOrderConfirmContact(false); }} className="mt-0.5" />
            <span>Also send formal quotation requests immediately to all discovered matching suppliers.</span>
          </label>
          <label className="flex items-start gap-2 rounded-xl border border-[#F97316]/25 bg-[#F97316]/5 p-3 text-[#F5F7FF]">
            <input type="checkbox" checked={newOrderAutoCall} onChange={(e) => { setNewOrderAutoCall(e.target.checked); if (!e.target.checked && !newOrderAutoContact) setNewOrderConfirmContact(false); }} className="mt-0.5" />
            <span>{t('orders.autoCallLabel', 'Automatically trigger AI voice call to call-eligible matched suppliers (uses configured call mode & logs call status on the order).')}</span>
          </label>
          {(newOrderAutoContact || newOrderAutoCall) && (
            <label className="flex items-start gap-2 rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-amber-100">
              <input type="checkbox" checked={newOrderConfirmContact} onChange={(e) => setNewOrderConfirmContact(e.target.checked)} className="mt-0.5" />
              <span>I explicitly authorize contacting matched suppliers with my requirement summary and recording call status.</span>
            </label>
          )}
          {newOrderError && <p role="alert" className="text-xs text-rose-300">{newOrderError}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" disabled={Boolean(busyId)} onClick={() => setNewOrderOpen(false)} className="rounded-xl border border-white/15 px-4 py-2.5 text-slate-300">Cancel</button>
            <button type="submit" disabled={Boolean(busyId)} className="rounded-xl bg-[#397BFF] px-5 py-2.5 font-semibold text-white disabled:opacity-40">
              {busyId === 'creating-order' ? 'Submitting Request…' : 'Submit Order Request'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Buyer Approval Modal for Received Order Quotation */}
      <Modal
        isOpen={Boolean(orderQuoteApproval)}
        onClose={() => !busyId && setOrderQuoteApproval(null)}
        title="Select & Approve Supplier Quotation"
        subtitle="Approving moves this order to awaiting supplier confirmation. Stock is untouched and payment has not started."
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleConfirmOrderQuoteApproval} className="space-y-4 text-xs">
          <div className="rounded-xl border border-white/10 bg-[#070B16] p-3.5 space-y-1">
            <p className="font-semibold text-[#F5F7FF]">
              {orderQuoteApproval?.supplier.supplierCompanyName} · {orderQuoteApproval?.supplier.productName} ({orderQuoteApproval?.supplier.partNumber})
            </p>
            <p className="text-[#9AA9C2]">
              Unit Price: {money(orderQuoteApproval?.supplier.quotedUnitPrice, orderQuoteApproval?.supplier.currency)} · Max Offered: {orderQuoteApproval?.supplier.quotedQuantity ?? '—'} · Total: {money(orderQuoteApproval?.supplier.totalAmount, orderQuoteApproval?.supplier.currency)}
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[#9AA9C2] mb-1">Approved Quantity *</label>
              <input type="number" min={1} max={orderQuoteApproval?.supplier.quotedQuantity || 1} step={1} required value={approvalQty} onChange={(e) => setApprovalQty(Number(e.target.value))} className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]" />
            </div>
            <div>
              <label className="block text-[#9AA9C2] mb-1">Delivery Address *</label>
              <input type="text" maxLength={500} required value={approvalAddress} onChange={(e) => setApprovalAddress(e.target.value)} className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]" />
            </div>
          </div>
          <label className="flex items-start gap-2 rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-amber-100">
            <input type="checkbox" checked={approvalConfirmed} onChange={(e) => setApprovalConfirmed(e.target.checked)} className="mt-0.5" />
            <span>I explicitly approve this supplier quotation for final supplier confirmation. No automatic payment will run.</span>
          </label>
          {approvalError && <p role="alert" className="text-xs text-rose-300">{approvalError}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" disabled={Boolean(busyId)} onClick={() => setOrderQuoteApproval(null)} className="rounded-xl border border-white/15 px-4 py-2.5 text-slate-300">Cancel</button>
            <button type="submit" disabled={Boolean(busyId) || !approvalConfirmed} className="rounded-xl bg-[#397BFF] px-5 py-2.5 font-semibold text-white disabled:opacity-40">
              {busyId ? 'Approving…' : 'Approve Selected Quotation'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Supplier Direct Quotation Modal from Assigned Supplier Order */}
      <Modal
        isOpen={Boolean(supplierOrderToQuote)}
        onClose={() => !busyId && setSupplierOrderToQuote(null)}
        title="Issue Quotation for Assigned Order Request"
        subtitle="Creates a linked quotation verified against your private live inventory."
        maxWidth="max-w-2xl"
      >
        <form onSubmit={submitSupplierOrderQuote} className="space-y-4 text-xs">
          <div className="rounded-xl border border-white/10 bg-[#070B16] p-3 space-y-1">
            <p className="font-semibold text-[#F5F7FF]">
              {supplierOrderToQuote?.buyerOrderRef} · {supplierOrderToQuote?.productName} ({supplierOrderToQuote?.partNumber})
            </p>
            <p className="text-[#9AA9C2]">
              Buyer: {supplierOrderToQuote?.buyerCompanyName || 'Buyer'} · Requested qty: {supplierOrderToQuote?.quantity ?? '—'}
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[#9AA9C2] mb-1">Unit Price *</label>
              <input type="number" min="0.01" step="0.01" required value={quoteUnitPrice} onChange={(e) => setQuoteUnitPrice(Number(e.target.value))} className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]" />
            </div>
            <div>
              <label className="block text-[#9AA9C2] mb-1">Currency *</label>
              <select value={quoteCurrency} onChange={(e) => setQuoteCurrency(e.target.value as 'INR' | 'USD' | 'EUR')} className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]">
                <option value="INR">INR ₹</option>
                <option value="USD">USD $</option>
                <option value="EUR">EUR €</option>
              </select>
            </div>
            <div>
              <label className="block text-[#9AA9C2] mb-1">Offered Quantity *</label>
              <input type="number" min={1} max={supplierOrderToQuote?.quantity || 1} step={1} required value={quoteOfferedQty} onChange={(e) => setQuoteOfferedQty(Number(e.target.value))} className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]" />
            </div>
            <div>
              <label className="block text-[#9AA9C2] mb-1">Lead Time (days) *</label>
              <input type="number" min={0} max={365} step={1} required value={leadTimeDays} onChange={(e) => setLeadTimeDays(Number(e.target.value))} className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]" />
            </div>
            <div>
              <label className="block text-[#9AA9C2] mb-1">Validity (1–7 days) *</label>
              <input type="number" min={1} max={7} step={1} required value={quoteValidityDays} onChange={(e) => setQuoteValidityDays(Number(e.target.value))} className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]" />
            </div>
            <div>
              <label className="block text-[#9AA9C2] mb-1">Delivery Charges</label>
              <input type="number" min={0} step="0.01" value={quoteDeliveryCharges} onChange={(e) => setQuoteDeliveryCharges(Number(e.target.value))} className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]" />
            </div>
          </div>
          <div>
            <label className="block text-[#9AA9C2] mb-1">Tax Information (optional)</label>
            <input type="text" maxLength={200} value={quoteTaxInfo} onChange={(e) => setQuoteTaxInfo(e.target.value)} className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]" />
          </div>
          <div>
            <label className="block text-[#9AA9C2] mb-1">Terms &amp; Conditions (optional)</label>
            <textarea maxLength={1000} rows={2} value={quoteTerms} onChange={(e) => setQuoteTerms(e.target.value)} className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]" />
          </div>
          <div>
            <label className="block text-[#9AA9C2] mb-1">Message to Buyer (optional)</label>
            <textarea maxLength={500} rows={2} value={quoteNotes} onChange={(e) => setQuoteNotes(e.target.value)} className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]" />
          </div>
          <label className="flex items-start gap-2 rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-amber-100">
            <input type="checkbox" checked={supplierConfirmed} onChange={(e) => setSupplierConfirmed(e.target.checked)} className="mt-0.5" />
            <span>I confirm live stock and pricing and authorize sending this quotation to the buyer.</span>
          </label>
          {quoteFormError && <p role="alert" className="text-xs text-rose-300">{quoteFormError}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" disabled={Boolean(busyId)} onClick={() => setSupplierOrderToQuote(null)} className="rounded-xl border border-white/15 px-4 py-2.5 text-slate-300">Cancel</button>
            <button type="submit" disabled={Boolean(busyId) || !supplierConfirmed} className="rounded-xl bg-[#875BFF] px-5 py-2.5 font-semibold text-white disabled:opacity-40">
              {busyId ? 'Issuing…' : 'Confirm & Issue Quotation'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Supplier Order Accept/Reject Modal */}
      <Modal
        isOpen={Boolean(orderDecisionTarget)}
        onClose={() => !busyId && setOrderDecisionTarget(null)}
        title={orderDecisionTarget?.decision === 'accept' ? 'Accept Purchase Order' : 'Reject Purchase Order'}
        subtitle={orderDecisionTarget?.decision === 'accept' ? 'Accepting deducts inventory stock atomically in a server transaction.' : 'Rejecting releases the reserved stock and notifies the buyer.'}
      >
        <form onSubmit={submitSupplierOrderDecision} className="space-y-4 text-xs">
          <div className="rounded-xl border border-white/10 bg-[#070B16] p-3 space-y-1">
            <p className="font-semibold text-[#F5F7FF]">{orderDecisionTarget?.order.productName} ({orderDecisionTarget?.order.partNumber})</p>
            <p className="text-[#9AA9C2]">Buyer: {orderDecisionTarget?.order.buyerCompanyName || 'Buyer'} • Qty: {orderDecisionTarget?.order.quantity} • Total: {money(orderDecisionTarget?.order.totalAmount, orderDecisionTarget?.order.currency)}</p>
            {orderDecisionTarget?.order.deliveryAddress && <p className="text-[#9AA9C2]">Delivery: {orderDecisionTarget.order.deliveryAddress}</p>}
          </div>
          {orderDecisionTarget?.decision === 'reject' && (
            <div>
              <label className="block text-[#9AA9C2] mb-1">Rejection Reason *</label>
              <textarea required maxLength={500} rows={3} value={orderRejectReason} onChange={(e) => setOrderRejectReason(e.target.value)} placeholder="Explain why this order cannot be fulfilled" className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]" />
            </div>
          )}
          <label className="flex items-start gap-2 rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-amber-100">
            <input type="checkbox" checked={supplierOrderConfirmed} onChange={(e) => setSupplierOrderConfirmed(e.target.checked)} className="mt-0.5" />
            <span>
              {orderDecisionTarget?.decision === 'accept'
                ? 'I confirm available stock and explicitly authorize accepting this order.'
                : 'I explicitly confirm rejecting this order and releasing its stock reservation.'}
            </span>
          </label>
          {orderDecisionError && <p role="alert" className="text-xs text-rose-300">{orderDecisionError}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" disabled={Boolean(busyId)} onClick={() => setOrderDecisionTarget(null)} className="rounded-xl border border-white/15 px-4 py-2.5 text-slate-300">Cancel</button>
            <button
              type="submit"
              disabled={Boolean(busyId) || !supplierOrderConfirmed}
              className={`rounded-xl px-5 py-2.5 font-semibold disabled:opacity-40 ${orderDecisionTarget?.decision === 'accept' ? 'bg-[#22C98A] text-[#06120D]' : 'bg-rose-600 text-white'}`}
            >
              {busyId ? 'Updating Order…' : orderDecisionTarget?.decision === 'accept' ? 'Confirm Order Acceptance' : 'Confirm Order Rejection'}
            </button>
          </div>
        </form>
      </Modal>
    </DashboardLayout>
  );
};
