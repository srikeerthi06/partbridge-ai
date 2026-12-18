import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Bot,
  CheckCircle2,
  Clock,
  Edit3,
  FileText,
  Loader2,
  Mail,
  MapPin,
  Mic,
  MicOff,
  Phone,
  PhoneCall,
  PhoneOff,
  RefreshCw,
  Send,
  ShieldCheck,
  Volume2,
  VolumeX,
  XCircle,
} from 'lucide-react';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { GlassCard } from '../components/GlassCard';
import { Modal } from '../components/Modal';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { auth } from '../firebase/firebase';
import { formatAgentApiError, getAgentApiBaseUrl, hasAgentApiEndpoint } from '../utils/agentApi';
import { LANGUAGE_OPTIONS, type AppLanguage } from '../utils/languages';
import { maskPhoneDisplay, normalizeCallStatusLabel, summarizeCallBatchStatuses } from '../utils/buyerCalling';
import {
  buildCustomVariablesPayload,
  buildSafeVoiceGreeting,
  validateBuyerVoiceContext,
  validateProductVoiceContext,
  type ProductVoiceInput,
} from '../utils/voiceContextValidator';
import {
  speakReply,
  startSpeechRecognition,
  stopSpeaking,
  type RecognitionController,
  type VoiceWindowLike,
} from '../utils/voiceSupport';
import {
  authorizeBuyerCallBatch,
  cancelPendingCalls,
  discoverSuppliersForCalling,
  getBuyerCallingWorkspaceContext,
  listBuyerCallBatches,
  type BuyerWorkspaceContextResponse,
  type CallBatchView,
  type CallMode,
  type CallingSupplierContact,
  type RealTestCallReadiness,
} from '../firebase/functions';

const AGENT_API_URL = getAgentApiBaseUrl();
const HAS_API_ENDPOINT = hasAgentApiEndpoint();
const TERMINAL_STATUSES = new Set(['completed', 'no_answer', 'busy', 'rejected', 'failed', 'cancelled']);

type VoiceActivityState = 'idle' | 'listening' | 'processing' | 'speaking';

interface VoiceTurn {
  id: string;
  speaker: 'ai' | 'buyer';
  text: string;
}

function callBadge(status: string) {
  const label = normalizeCallStatusLabel(status);
  switch (status) {
    case 'completed':
      return { label, cls: 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200', icon: <CheckCircle2 className="h-3 w-3" /> };
    case 'connected':
      return { label, cls: 'border-cyan-400/40 bg-cyan-500/20 text-cyan-200', icon: <PhoneCall className="h-3 w-3 animate-pulse" /> };
    case 'initiating':
    case 'ringing':
      return { label, cls: 'border-sky-400/35 bg-sky-500/15 text-sky-200', icon: <Loader2 className="h-3 w-3 animate-spin" /> };
    case 'queued':
      return { label, cls: 'border-white/15 bg-white/5 text-slate-300', icon: <Clock className="h-3 w-3" /> };
    case 'cancelled':
      return { label, cls: 'border-slate-400/30 bg-slate-500/15 text-slate-300', icon: <PhoneOff className="h-3 w-3" /> };
    default:
      return { label, cls: 'border-rose-400/35 bg-rose-500/15 text-rose-200', icon: <XCircle className="h-3 w-3" /> };
  }
}

export const BuyerVoiceCallingPage: React.FC = () => {
  const { profile } = useAuth();
  const { language: preferredAppLanguage } = useLanguage();
  const [params] = useSearchParams();

  // Workspace loading (buyer profile, active enquiries, open orders, past completed orders)
  const [workspaceLoading, setWorkspaceLoading] = useState(true);
  const [workspaceError, setWorkspaceError] = useState('');
  const [workspace, setWorkspace] = useState<BuyerWorkspaceContextResponse | null>(null);

  // Selected product context
  const [selectedSourceKey, setSelectedSourceKey] = useState('custom');
  const [editingProduct, setEditingProduct] = useState(false);
  const [productDraft, setProductDraft] = useState<ProductVoiceInput>({
    sourceType: 'custom_requirement',
    productName: params.get('product') || '',
    modelNumber: params.get('model') || params.get('q') || '',
    partNumber: params.get('part') || '',
    brand: params.get('brand') || '',
    quantity: Math.max(1, Number(params.get('qty') || 1) || 1),
    description: params.get('desc') || '',
    specifications: params.get('specs') || '',
    deliveryLocation: '',
    requiredByDate: '',
    enquiryId: params.get('enquiryId') || '',
    productId: params.get('productId') || '',
  });

  // Supplier discovery & contact list
  const [suppliersLoading, setSuppliersLoading] = useState(false);
  const [suppliersError, setSuppliersError] = useState('');
  const [suppliers, setSuppliers] = useState<CallingSupplierContact[]>([]);
  const [selectedListingIds, setSelectedListingIds] = useState<string[]>(() =>
    (params.get('listingIds') || '').split(',').map((s) => s.trim()).filter(Boolean),
  );

  // OmniDimension + Interactive Voice Session
  const [voiceLanguage, setVoiceLanguage] = useState<AppLanguage>(preferredAppLanguage);
  const [sessionActive, setSessionActive] = useState(false);
  const [sessionLoading, setSessionLoading] = useState(false);
  const [voiceState, setVoiceState] = useState<VoiceActivityState>('idle');
  const [voiceOutputEnabled, setVoiceOutputEnabled] = useState(true);
  const [sessionModeLabel, setSessionModeLabel] = useState('Standby — Start conversation to connect verified context');
  const [sessionId, setSessionId] = useState('');
  const [sessionMissingReqs, setSessionMissingReqs] = useState<string[]>([]);
  const [voiceInputText, setVoiceInputText] = useState('');
  const [turns, setTurns] = useState<VoiceTurn[]>([]);
  const [voiceError, setVoiceError] = useState('');
  const recognitionRef = useRef<RecognitionController | null>(null);
  const omniWsRef = useRef<WebSocket | null>(null);

  // Calling workflow & authorization modal
  const [realReadiness, setRealReadiness] = useState<RealTestCallReadiness | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [callMode, setCallMode] = useState<CallMode>('mock_demo');
  const [maxConcurrent, setMaxConcurrent] = useState(2);
  const [authorizedChecked, setAuthorizedChecked] = useState(false);
  const [disclosureChecked, setDisclosureChecked] = useState(false);
  const [practiceSimConfirmed, setPracticeSimConfirmed] = useState(false);
  const [testCallConfirmed, setTestCallConfirmed] = useState(false);
  const [launchingCalls, setLaunchingCalls] = useState(false);
  const [callLaunchError, setCallLaunchError] = useState('');
  const [batches, setBatches] = useState<CallBatchView[]>([]);
  const [batchesLoading, setBatchesLoading] = useState(true);
  const [cancellingBatchId, setCancellingBatchId] = useState<string | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const buyerCtx = useMemo(
    () =>
      validateBuyerVoiceContext({
        uid: workspace?.buyerContext?.uid || profile?.uid,
        name: workspace?.buyerContext?.name || profile?.name,
        companyName: workspace?.buyerContext?.companyName || profile?.companyName,
        email: workspace?.buyerContext?.email || profile?.email,
        phone: workspace?.buyerContext?.phone || profile?.phone,
        location: workspace?.buyerContext?.location || profile?.location,
        deliveryAddress: profile?.deliveryAddress || null,
        preferredLanguage: workspace?.buyerContext?.preferredLanguage || profile?.preferredLanguage,
      }),
    [workspace, profile],
  );

  const productCtx = useMemo(
    () => validateProductVoiceContext(productDraft, buyerCtx.location),
    [productDraft, buyerCtx.location],
  );

  const refreshBatches = useCallback(async () => {
    try {
      const res = await listBuyerCallBatches({ limit: 8 });
      setBatches(res.batches);
    } catch {
      // Keep quiet on empty/transient refresh.
    } finally {
      setBatchesLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    setWorkspaceLoading(true);
    setWorkspaceError('');
    void getBuyerCallingWorkspaceContext()
      .then((res) => {
        if (!active) return;
        setWorkspace(res);
        const targetEnquiryId = params.get('enquiryId') || '';
        const hasUrlPrefill = Boolean(
          params.get('model') || params.get('part') || params.get('product') || params.get('q'),
        );
        if (targetEnquiryId) {
          const match = res.activeEnquiries.find((e) => e.enquiryId === targetEnquiryId);
          if (match) {
            setSelectedSourceKey(`enq:${match.enquiryId}`);
            setProductDraft({
              sourceType: 'active_enquiry',
              enquiryId: match.enquiryId,
              productId: match.partNumber || match.modelNumber || match.enquiryId,
              productName: match.partNumber || match.modelNumber,
              modelNumber: match.modelNumber,
              partNumber: match.partNumber,
              brand: match.brand,
              quantity: match.quantity,
              description: match.description,
              deliveryLocation: match.deliveryAddress || res.buyerContext.location,
            });
            return;
          }
        }
        if (!hasUrlPrefill && res.activeEnquiries.length > 0) {
          const first = res.activeEnquiries[0];
          setSelectedSourceKey(`enq:${first.enquiryId}`);
          setProductDraft({
            sourceType: 'active_enquiry',
            enquiryId: first.enquiryId,
            productId: first.partNumber || first.modelNumber || first.enquiryId,
            productName: first.partNumber || first.modelNumber,
            modelNumber: first.modelNumber,
            partNumber: first.partNumber,
            brand: first.brand,
            quantity: first.quantity,
            description: first.description,
            deliveryLocation: first.deliveryAddress || res.buyerContext.location,
          });
        } else if (!hasUrlPrefill && res.activeOrders.length > 0) {
          const firstOrd = res.activeOrders[0];
          setSelectedSourceKey(`ord:${firstOrd.orderId}`);
          setProductDraft({
            sourceType: 'active_order_request',
            orderId: firstOrd.orderId,
            enquiryId: firstOrd.enquiryId,
            productId: firstOrd.partNumber || firstOrd.orderId,
            productName: firstOrd.productName || firstOrd.partNumber || firstOrd.modelNumber,
            modelNumber: firstOrd.modelNumber,
            partNumber: firstOrd.partNumber,
            brand: firstOrd.brand,
            quantity: firstOrd.quantity,
            description: firstOrd.description,
            deliveryLocation: firstOrd.deliveryAddress || res.buyerContext.location,
          });
        }
      })
      .catch((err) => {
        if (!active) return;
        setWorkspaceError(err instanceof Error ? err.message : 'Unable to load buyer workspace context.');
      })
      .finally(() => {
        if (active) setWorkspaceLoading(false);
      });

    void refreshBatches();

    const user = auth.currentUser;
    if (user && HAS_API_ENDPOINT) {
      void user.getIdToken()
        .then((tok) => fetch(`${AGENT_API_URL}/v1/calls/config`, { headers: { Authorization: `Bearer ${tok}` } }))
        .then((r) => (r.ok ? r.json() : null))
        .then((cfg: { realTestCall?: RealTestCallReadiness } | null) => {
          if (active && cfg?.realTestCall) setRealReadiness(cfg.realTestCall);
        })
        .catch(() => {});
    }

    return () => {
      active = false;
      recognitionRef.current?.stop();
      stopSpeaking(window as unknown as VoiceWindowLike);
      if (omniWsRef.current) omniWsRef.current.close();
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    };
  }, [params, refreshBatches]);

  const runSupplierDiscovery = useCallback(async () => {
    if (!productCtx.partNumber && !productCtx.modelNumber && !productCtx.brand && !productCtx.productName && !productCtx.description) {
      setSuppliers([]);
      return;
    }
    setSuppliersLoading(true);
    setSuppliersError('');
    try {
      const res = await discoverSuppliersForCalling({
        partNumber: productCtx.partNumber || undefined,
        machineModel: productCtx.modelNumber || undefined,
        brand: productCtx.brand || undefined,
        keywords: [productCtx.productName, productCtx.description, productCtx.specifications]
          .filter(Boolean)
          .join(' ')
          .slice(0, 200) || undefined,
        limit: 12,
      });
      setSuppliers(res.suppliers);
      setSelectedListingIds((prev) => {
        const validPrev = prev.filter((id) => res.suppliers.some((s) => s.listingId === id));
        if (validPrev.length > 0) return validPrev.slice(0, 5);
        return res.suppliers.filter((s) => s.aiCallEligible).slice(0, 5).map((s) => s.listingId);
      });
    } catch (err) {
      setSuppliersError(err instanceof Error ? err.message : 'Unable to discover matching suppliers.');
    } finally {
      setSuppliersLoading(false);
    }
  }, [
    productCtx.partNumber,
    productCtx.modelNumber,
    productCtx.brand,
    productCtx.productName,
    productCtx.description,
    productCtx.specifications,
  ]);

  useEffect(() => {
    void runSupplierDiscovery();
  }, [runSupplierDiscovery]);

  const handleSelectSavedSource = (value: string) => {
    setSelectedSourceKey(value);
    if (value.startsWith('enq:')) {
      const id = value.slice(4);
      const enq = workspace?.activeEnquiries.find((e) => e.enquiryId === id);
      if (enq) {
        setProductDraft({
          sourceType: 'active_enquiry',
          enquiryId: enq.enquiryId,
          productId: enq.partNumber || enq.modelNumber || enq.enquiryId,
          productName: enq.partNumber || enq.modelNumber,
          modelNumber: enq.modelNumber,
          partNumber: enq.partNumber,
          brand: enq.brand,
          quantity: enq.quantity,
          description: enq.description,
          deliveryLocation: enq.deliveryAddress || buyerCtx.location,
        });
        setEditingProduct(false);
      }
      return;
    }
    if (value.startsWith('ord:')) {
      const id = value.slice(4);
      const ord = workspace?.activeOrders.find((o) => o.orderId === id);
      if (ord) {
        setProductDraft({
          sourceType: 'active_order_request',
          orderId: ord.orderId,
          enquiryId: ord.enquiryId,
          productId: ord.partNumber || ord.orderId,
          productName: ord.productName || ord.partNumber || ord.modelNumber,
          modelNumber: ord.modelNumber,
          partNumber: ord.partNumber,
          brand: ord.brand,
          quantity: ord.quantity,
          description: ord.description,
          deliveryLocation: ord.deliveryAddress || buyerCtx.location,
        });
        setEditingProduct(false);
      }
      return;
    }
    setEditingProduct(true);
  };

  const supplierSummaryText = useMemo(
    () =>
      suppliers.length > 0
        ? `${suppliers.length} verified supplier(s): ${suppliers.slice(0, 4).map((s) => s.companyName).join(', ')}`
        : '',
    [suppliers],
  );

  const customVars = useMemo(
    () =>
      buildCustomVariablesPayload({
        buyer: buyerCtx,
        product: productCtx,
        sessionId: sessionId || `session-${buyerCtx.buyerUid.slice(0, 8)}`,
        language: voiceLanguage,
        supplierCount: suppliers.length,
        supplierSummary: supplierSummaryText,
      }),
    [buyerCtx, productCtx, sessionId, voiceLanguage, suppliers.length, supplierSummaryText],
  );

  const speakIfEnabled = useCallback(
    (text: string) => {
      if (!voiceOutputEnabled) return;
      speakReply(window as unknown as VoiceWindowLike, {
        text,
        lang: voiceLanguage,
        enabled: true,
        onSpeakingChange: (sp) => setVoiceState(sp ? 'speaking' : 'idle'),
      });
    },
    [voiceOutputEnabled, voiceLanguage],
  );

  const startVoiceConversation = async () => {
    setVoiceError('');
    setSessionLoading(true);
    setVoiceState('processing');
    const generatedGreeting = buildSafeVoiceGreeting(buyerCtx, productCtx);
    const nextSessionId = sessionId || crypto.randomUUID().replaceAll('-', '').slice(0, 24);
    setSessionId(nextSessionId);

    try {
      const user = auth.currentUser;
      if (!user || !HAS_API_ENDPOINT) {
        setSessionActive(true);
        setSessionModeLabel('Authenticated Local Context (Backend Voice API URL not configured)');
        setTurns([{ id: 'greet', speaker: 'ai', text: generatedGreeting }]);
        setVoiceState('idle');
        speakIfEnabled(generatedGreeting);
        return;
      }

      const tok = await user.getIdToken();
      const resp = await fetch(`${AGENT_API_URL}/v1/omnidimension/session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` },
        body: JSON.stringify({
          language: voiceLanguage,
          session_id: nextSessionId,
          product_context: {
            product_id: productCtx.productId,
            enquiry_id: productCtx.enquiryId,
            order_id: productCtx.orderId,
            product_name: productCtx.productName,
            model_number: productCtx.modelNumber,
            part_number: productCtx.partNumber,
            brand: productCtx.brand,
            product_description: productCtx.description,
            specifications: productCtx.specifications,
            delivery_location: productCtx.deliveryLocation,
            required_delivery_date: productCtx.requiredByDate,
            quantity: productCtx.quantity,
          },
          supplier_summary: supplierSummaryText.slice(0, 480),
          matched_supplier_count: suppliers.length,
        }),
      });
      const data = await resp.json().catch(() => ({})) as {
        success?: boolean;
        mode?: string;
        wsUrl?: string;
        sessionId?: string;
        greeting?: string;
        missingRequirements?: string[];
        detail?: string;
      };
      if (!resp.ok) {
        throw new Error(data.detail || 'Could not initialize authenticated voice session.');
      }

      setSessionActive(true);
      setSessionId(data.sessionId || nextSessionId);
      setSessionMissingReqs(Array.isArray(data.missingRequirements) ? data.missingRequirements : []);

      if (data.wsUrl) {
        setSessionModeLabel('OmniDimension Live Web Voice Connected');
        try {
          const ws = new WebSocket(data.wsUrl);
          omniWsRef.current = ws;
        } catch {
          // Safe fallback to HTTPS voice turns if WS handshake fails in sandboxed browser.
        }
      } else {
        setSessionModeLabel('Verified Voice Assistant (Local Session + Backend Context)');
      }

      const opening = data.greeting || generatedGreeting;
      setTurns([{ id: 'greet', speaker: 'ai', text: opening }]);
      setVoiceState('idle');
      speakIfEnabled(opening);
    } catch (err) {
      setVoiceError(formatAgentApiError(err, 'Unable to start voice session.'));
      setVoiceState('idle');
    } finally {
      setSessionLoading(false);
    }
  };

  const endVoiceConversation = () => {
    recognitionRef.current?.stop();
    stopSpeaking(window as unknown as VoiceWindowLike);
    if (omniWsRef.current) {
      omniWsRef.current.close();
      omniWsRef.current = null;
    }
    setSessionActive(false);
    setVoiceState('idle');
    setSessionModeLabel('Session ended cleanly');
  };

  const sendVoiceTurnMessage = async (rawMessage: string) => {
    const cleanMsg = rawMessage.trim();
    if (!cleanMsg) return;
    if (!sessionActive) {
      setSessionActive(true);
    }
    setVoiceError('');
    setVoiceInputText('');
    const nextHistory: VoiceTurn[] = [...turns, { id: `u-${Date.now()}`, speaker: 'buyer', text: cleanMsg }];
    setTurns(nextHistory);
    setVoiceState('processing');

    try {
      const user = auth.currentUser;
      if (!user || !HAS_API_ENDPOINT) {
        const localReply = buildSafeVoiceGreeting(buyerCtx, productCtx);
        setTurns([...nextHistory, { id: `a-${Date.now()}`, speaker: 'ai', text: localReply }]);
        setVoiceState('idle');
        speakIfEnabled(localReply);
        return;
      }

      const tok = await user.getIdToken();
      const resp = await fetch(`${AGENT_API_URL}/v1/omnidimension/voice-turn`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` },
        body: JSON.stringify({
          message: cleanMsg,
          language: voiceLanguage,
          product_context: {
            product_id: productCtx.productId,
            enquiry_id: productCtx.enquiryId,
            product_name: productCtx.productName,
            model_number: productCtx.modelNumber,
            part_number: productCtx.partNumber,
            brand: productCtx.brand,
            product_description: productCtx.description,
            specifications: productCtx.specifications,
            delivery_location: productCtx.deliveryLocation,
            required_delivery_date: productCtx.requiredByDate,
            quantity: productCtx.quantity,
          },
          supplier_summary: supplierSummaryText.slice(0, 480),
          history: nextHistory.slice(-8).map((t) => ({ speaker: t.speaker, text: t.text })),
        }),
      });
      const data = await resp.json().catch(() => ({})) as { reply?: string; detail?: string };
      if (!resp.ok) throw new Error(data.detail || 'Voice assistant turn failed.');
      const reply = data.reply || 'Verified context updated. You can now authorize AI supplier calls below.';
      setTurns((prev) => [...prev, { id: `a-${Date.now()}`, speaker: 'ai', text: reply }]);
      setVoiceState('idle');
      speakIfEnabled(reply);
    } catch (err) {
      setVoiceError(formatAgentApiError(err, 'Unable to process voice turn.'));
      setVoiceState('idle');
    }
  };

  const toggleMicCapture = () => {
    if (voiceState === 'listening') {
      recognitionRef.current?.stop();
      setVoiceState('idle');
      return;
    }
    setVoiceError('');
    const ctrl = startSpeechRecognition(window as unknown as VoiceWindowLike, {
      lang: voiceLanguage,
      onTranscript: (text) => {
        if (text.trim()) {
          void sendVoiceTurnMessage(text);
        }
      },
      onListeningChange: (listeningNow) => {
        setVoiceState(listeningNow ? 'listening' : 'idle');
      },
      onError: (msg) => {
        setVoiceError(msg);
        setVoiceState('idle');
      },
    });
    if (!ctrl.supported) {
      setVoiceError('Browser microphone recognition is unavailable here. Type your message below.');
      return;
    }
    recognitionRef.current = ctrl;
  };

  const selectedSuppliers = useMemo(
    () => suppliers.filter((s) => selectedListingIds.includes(s.listingId)),
    [suppliers, selectedListingIds],
  );
  const eligibleSelected = useMemo(
    () => selectedSuppliers.filter((s) => s.aiCallEligible),
    [selectedSuppliers],
  );
  const ineligibleSelected = useMemo(
    () => selectedSuppliers.filter((s) => !s.aiCallEligible),
    [selectedSuppliers],
  );
  const realTestCredentialsReady = Boolean(realReadiness?.providerReady && realReadiness?.allowlistConfigured);
  const multiSupplierEnabled = Boolean((realReadiness as (RealTestCallReadiness & { multiSupplierAllowed?: boolean }) | null)?.multiSupplierAllowed);
  const realTestModeAllowed = realTestCredentialsReady && (multiSupplierEnabled ? eligibleSelected.length >= 1 : (selectedSuppliers.length === 1 && eligibleSelected.length === 1));
  const canLaunchSelectedInMode = callMode === 'mock_demo'
    ? (selectedSuppliers.length > 0 && practiceSimConfirmed)
    : ((multiSupplierEnabled ? eligibleSelected.length >= 1 : eligibleSelected.length === 1) &&
       Boolean(realReadiness?.providerReady && realReadiness?.allowlistConfigured && testCallConfirmed));

  useEffect(() => {
    if (authModalOpen && !realTestModeAllowed && callMode === 'real_test') {
      setCallMode('mock_demo');
      setTestCallConfirmed(false);
    }
  }, [authModalOpen, realTestModeAllowed, callMode]);

  const pollBatchStatus = useCallback((batchId: string) => {
    if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    const poll = async () => {
      try {
        const user = auth.currentUser;
        if (!user || !HAS_API_ENDPOINT) return;
        const tok = await user.getIdToken();
        const r = await fetch(`${AGENT_API_URL}/v1/calls/batches/${encodeURIComponent(batchId)}`, {
          headers: { Authorization: `Bearer ${tok}` },
        });
        if (r.ok) {
          const snap = await r.json() as CallBatchView;
          setBatches((prev) => {
            const exists = prev.some((b) => b.batchId === batchId);
            return exists ? prev.map((b) => (b.batchId === batchId ? { ...b, calls: snap.calls } : b)) : [snap, ...prev];
          });
          if (snap.calls.length > 0 && snap.calls.every((c) => TERMINAL_STATUSES.has(c.status))) {
            if (pollTimerRef.current) clearInterval(pollTimerRef.current);
            void refreshBatches();
          }
        }
      } catch {
        // Ignore transient poll errors.
      }
    };
    void poll();
    pollTimerRef.current = setInterval(() => void poll(), 2500);
  }, [refreshBatches]);

  const handleStartAuthorizedCalls = async (e: React.FormEvent) => {
    e.preventDefault();
    setCallLaunchError('');
    if (!authorizedChecked || !disclosureChecked) {
      setCallLaunchError('Check both explicit authorization boxes before starting AI supplier calls.');
      return;
    }
    if (selectedSuppliers.length === 0) {
      setCallLaunchError('Select at least one matched supplier above.');
      return;
    }
    if (callMode === 'real_test') {
      if (eligibleSelected.length < 1 || (!multiSupplierEnabled && eligibleSelected.length !== 1)) {
        setCallLaunchError(
          multiSupplierEnabled
            ? 'Select at least 1 supplier with active opt-in consent and a verified E.164 phone number.'
            : 'Real Test Calls require 1 supplier with active opt-in consent and a verified E.164 phone number.',
        );
        return;
      }
      if (!realReadiness?.providerReady || !realReadiness.allowlistConfigured) {
        setCallLaunchError(
          realReadiness?.missingRequirements?.join(' ') ||
          'Real calls are disabled until backend telephony credentials, allowlist number, and public HTTPS callback URL are configured.',
        );
        return;
      }
      if (!testCallConfirmed) {
        setCallLaunchError('Check the explicit TEST CALL confirmation checkbox.');
        return;
      }
    } else if (!practiceSimConfirmed) {
      setCallLaunchError(
        'Please check the Simulated Practice Mode confirmation checkbox before starting mock calls.',
      );
      return;
    }
    const user = auth.currentUser;
    if (!user || !HAS_API_ENDPOINT) {
      setCallLaunchError('Authenticated FastAPI Telephony service URL is required to initiate calls.');
      return;
    }

    const targetsForCall = callMode === 'real_test'
      ? eligibleSelected
      : selectedSuppliers;

    setLaunchingCalls(true);
    try {
      const purpose = `Check availability, unit price, MOQ, bulk pricing, shipping, warranty, payment terms, and delivery time for ${productCtx.productName || productCtx.partNumber || productCtx.modelNumber} (Qty ${productCtx.quantity}).`;
      const authRes = await authorizeBuyerCallBatch({
        idempotencyKey: crypto.randomUUID(),
        listingIds: targetsForCall.map((s) => s.listingId),
        quantity: productCtx.quantity,
        machineModel: productCtx.modelNumber,
        partNumber: productCtx.partNumber,
        brand: productCtx.brand,
        callPurpose: purpose,
        language: voiceLanguage,
        maxConcurrentCalls: callMode === 'real_test' ? 1 : maxConcurrent,
        buyerConfirmation: true,
        recordingNoticeAcknowledged: true,
        callMode,
        ...(callMode === 'mock_demo' && practiceSimConfirmed ? { practiceSimulationConfirmed: true } : {}),
        ...(callMode === 'real_test' ? { testCallConfirmation: true } : {}),
        ...(productCtx.enquiryId ? { enquiryId: productCtx.enquiryId } : {}),
        ...(productCtx.productId ? { productId: productCtx.productId } : {}),
        ...(productCtx.description ? { productDescription: productCtx.description } : {}),
        ...(productCtx.specifications ? { specifications: productCtx.specifications } : {}),
        ...(productCtx.deliveryLocation ? { deliveryLocation: productCtx.deliveryLocation } : {}),
        ...(productCtx.requiredByDate ? { requiredByDate: productCtx.requiredByDate } : {}),
      });

      const tok = await user.getIdToken();
      const startResp = await fetch(`${AGENT_API_URL}/v1/calls/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` },
        body: JSON.stringify({ batch_id: authRes.batchId }),
      });
      if (!startResp.ok) {
        const payload = await startResp.json().catch(() => ({})) as { detail?: string };
        throw new Error(payload.detail || 'Could not start AI supplier call batch.');
      }

      setAuthModalOpen(false);
      await refreshBatches();
      pollBatchStatus(authRes.batchId);
    } catch (err) {
      setCallLaunchError(formatAgentApiError(err, 'Unable to start AI supplier calls.'));
    } finally {
      setLaunchingCalls(false);
    }
  };

  const handleCancelBatch = async (batchId: string) => {
    setCancellingBatchId(batchId);
    try {
      await cancelPendingCalls({ batchId });
      const user = auth.currentUser;
      if (user && HAS_API_ENDPOINT) {
        const tok = await user.getIdToken();
        await fetch(`${AGENT_API_URL}/v1/calls/batches/${encodeURIComponent(batchId)}/cancel`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${tok}` },
        });
      }
      await refreshBatches();
    } finally {
      setCancellingBatchId(null);
    }
  };

  return (
    <DashboardLayout forcedRole="buyer" title="AI Supplier Calling">
      <div className="max-w-7xl mx-auto space-y-6 pb-8">
        {/* TOP HEADER */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h2 className="text-2xl font-bold font-display text-[#F8FAFC]">AI Supplier Calling</h2>
            <p className="text-sm text-[#94A3B8] mt-1">
              Voice sourcing and verified supplier calls.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${
              realReadiness?.omniDimensionReady
                ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                : 'border-amber-400/35 bg-amber-500/10 text-amber-200'
            }`}>
              <ShieldCheck className="h-3.5 w-3.5" />
              {realReadiness?.omniDimensionReady
                ? 'OmniDimension Live Configured'
                : 'Practice Mode Active'}
            </span>
          </div>
        </div>

        {workspaceError && (
          <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
            {workspaceError}
          </div>
        )}

        {/* ROW 1: PRODUCT SELECTION & BUYER CONTEXT */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <GlassCard className="lg:col-span-7 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-[#F97316]">1. Product Selection</h3>
              <button
                type="button"
                onClick={() => setEditingProduct((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0B1220] px-2.5 py-1 text-xs text-slate-200 hover:border-white/25 cursor-pointer"
              >
                <Edit3 className="h-3.5 w-3.5" />
                {editingProduct ? 'Done Editing' : 'Edit Selection'}
              </button>
            </div>

            {!workspaceLoading && workspace && (
              <div className="space-y-1.5">
                <label htmlFor="calling-source-select" className="block text-xs text-[#94A3B8]">
                  Load from active enquiry or open request
                </label>
                <select
                  id="calling-source-select"
                  value={selectedSourceKey}
                  onChange={(e) => handleSelectSavedSource(e.target.value)}
                  className="input-slate w-full px-3 py-2 text-xs"
                >
                  <option value="custom">Custom / Catalogue Selection</option>
                  {workspace.activeEnquiries.length > 0 && (
                    <optgroup label="Active Enquiries">
                      {workspace.activeEnquiries.map((e) => (
                        <option key={e.enquiryId} value={`enq:${e.enquiryId}`}>
                          Enquiry {e.enquiryId.slice(0, 8)} — {e.partNumber || e.modelNumber} (Qty {e.quantity})
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {workspace.activeOrders.length > 0 && (
                    <optgroup label="Open Procurement Requests">
                      {workspace.activeOrders.map((o) => (
                        <option key={o.orderId} value={`ord:${o.orderId}`}>
                          {o.buyerOrderRef} — {o.productName || o.partNumber || o.modelNumber} (Qty {o.quantity})
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
                {workspace.pastCompletedOrders.length > 0 && (
                  <p className="text-[11px] text-[#64748B]">
                    {workspace.pastCompletedOrders.length} completed past order(s) kept separate from active enquiries.
                  </p>
                )}
              </div>
            )}

            {editingProduct ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block text-[#94A3B8] mb-1">Product Name</label>
                  <input
                    type="text"
                    value={productDraft.productName || ''}
                    onChange={(e) => setProductDraft((p) => ({ ...p, productName: e.target.value }))}
                    placeholder="e.g. Deep Groove Ball Bearing"
                    className="input-slate w-full px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block text-[#94A3B8] mb-1">Part / Model Number</label>
                  <input
                    type="text"
                    value={productDraft.partNumber || productDraft.modelNumber || ''}
                    onChange={(e) => setProductDraft((p) => ({ ...p, partNumber: e.target.value, modelNumber: e.target.value }))}
                    placeholder="e.g. SKF 6205"
                    className="input-slate w-full px-3 py-2 font-mono-tech"
                  />
                </div>
                <div>
                  <label className="block text-[#94A3B8] mb-1">Required Quantity</label>
                  <input
                    type="number"
                    min={1}
                    max={1000000}
                    value={productDraft.quantity || 1}
                    onChange={(e) => setProductDraft((p) => ({ ...p, quantity: Math.max(1, Number(e.target.value) || 1) }))}
                    className="input-slate w-full px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block text-[#94A3B8] mb-1">Delivery Location</label>
                  <input
                    type="text"
                    value={productDraft.deliveryLocation || ''}
                    onChange={(e) => setProductDraft((p) => ({ ...p, deliveryLocation: e.target.value }))}
                    placeholder="City / Industrial Estate"
                    className="input-slate w-full px-3 py-2"
                  />
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-xl border border-white/[0.08] bg-[#0B1220] p-3.5 text-xs">
                <div>
                  <span className="text-[11px] text-[#64748B]">Selected Product</span>
                  <p className="font-semibold text-white mt-0.5 truncate">{productCtx.productName || productCtx.partNumber || 'Not selected'}</p>
                </div>
                <div>
                  <span className="text-[11px] text-[#64748B]">Model / Part No.</span>
                  <p className="font-mono-tech text-[#38BDF8] mt-0.5 truncate">{productCtx.partNumber || productCtx.modelNumber || '—'}</p>
                </div>
                <div>
                  <span className="text-[11px] text-[#64748B]">Quantity</span>
                  <p className="font-semibold text-white mt-0.5">{productCtx.quantity} unit(s)</p>
                </div>
                <div>
                  <span className="text-[11px] text-[#64748B]">Delivery Target</span>
                  <p className="text-slate-200 mt-0.5 truncate">{productCtx.deliveryLocation || 'Not set'}</p>
                </div>
              </div>
            )}
          </GlassCard>

          <GlassCard className="lg:col-span-5 p-5 space-y-3">
            <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-[#06B6D4]">2. Buyer Details</h3>
            <div className="rounded-xl border border-white/[0.08] bg-[#0B1220] p-3.5 space-y-2 text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-[#64748B]">Buyer Name</span>
                <span className="font-semibold text-white">{buyerCtx.buyerName || 'Not provided in profile'}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#64748B]">Company</span>
                <span className="font-semibold text-white">{buyerCtx.companyName || 'Not provided in profile'}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#64748B]">Contact</span>
                <span className="text-slate-200">{buyerCtx.phone || buyerCtx.email || 'Missing contact'}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#64748B]">Location</span>
                <span className="text-slate-200 text-right truncate max-w-[200px]">{buyerCtx.location || 'Not set'}</span>
              </div>
            </div>
          </GlassCard>
        </div>

        {/* VOICE ASSISTANT PANEL */}
        <GlassCard className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="flex items-center gap-2 text-base font-bold text-[#F8FAFC]">
                <Bot className="h-4 w-4 text-[#38BDF8]" />
                OmniDimension Buyer Voice Assistant
              </h3>
              <p className="text-xs text-[#94A3B8] mt-0.5">{sessionModeLabel}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Voice assistant language"
                value={voiceLanguage}
                onChange={(e) => setVoiceLanguage(e.target.value as AppLanguage)}
                className="input-slate px-2.5 py-1.5 text-xs"
              >
                {LANGUAGE_OPTIONS.map((opt) => (
                  <option key={opt.code} value={opt.code}>{opt.nativeLabel}</option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => {
                  if (voiceOutputEnabled) stopSpeaking(window as unknown as VoiceWindowLike);
                  setVoiceOutputEnabled((v) => !v);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#0B1220] px-2.5 py-1.5 text-xs text-slate-200 cursor-pointer"
              >
                {voiceOutputEnabled ? <Volume2 className="h-3.5 w-3.5 text-emerald-300" /> : <VolumeX className="h-3.5 w-3.5 text-slate-400" />}
                {voiceOutputEnabled ? 'Voice On' : 'Muted'}
              </button>
              {!sessionActive ? (
                <button
                  type="button"
                  disabled={sessionLoading}
                  onClick={() => void startVoiceConversation()}
                  className="btn-primary inline-flex items-center gap-1.5 px-4 py-1.5 text-xs cursor-pointer disabled:opacity-50"
                >
                  {sessionLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <PhoneCall className="h-3.5 w-3.5" />}
                  Start Conversation
                </button>
              ) : (
                <button
                  type="button"
                  onClick={endVoiceConversation}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400/40 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-200 cursor-pointer"
                >
                  <PhoneOff className="h-3.5 w-3.5" />
                  End Conversation
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#0B1220] px-3.5 py-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-2 text-slate-300">
              <span>Injected variables:</span>
              {customVars.buyer_name && <span className="rounded bg-white/5 px-2 py-0.5 text-white">Buyer: {customVars.buyer_name}</span>}
              {customVars.company_name && <span className="rounded bg-white/5 px-2 py-0.5 text-white">Company: {customVars.company_name}</span>}
              {customVars.product_name && <span className="rounded bg-white/5 px-2 py-0.5 text-[#38BDF8]">Part: {customVars.product_name}</span>}
              <span className="rounded bg-white/5 px-2 py-0.5 text-emerald-200">Qty: {customVars.requested_quantity}</span>
            </div>
            <span className="font-mono-tech uppercase text-[#38BDF8]">
              State: {voiceState}
            </span>
          </div>

          {sessionMissingReqs.length > 0 && (
            <div className="rounded-lg border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-100">
              {sessionMissingReqs.join(' ')}
            </div>
          )}

          {voiceError && <p role="alert" className="text-xs text-rose-300">{voiceError}</p>}

          <div className="max-h-52 overflow-y-auto space-y-2 rounded-xl border border-white/[0.08] bg-[#090D16] p-3">
            {turns.length === 0 ? (
              <p className="text-xs text-[#64748B]">
                Click &quot;Start Conversation&quot; to begin.
              </p>
            ) : (
              turns.map((turn) => (
                <div
                  key={turn.id}
                  className={`rounded-lg px-3 py-2 text-xs ${
                    turn.speaker === 'ai'
                      ? 'bg-[#111827] border border-white/[0.08] text-slate-200'
                      : 'bg-[#2563EB]/20 border border-[#2563EB]/40 text-white ml-8'
                  }`}
                >
                  <span className="text-[10px] uppercase tracking-wider text-[#64748B] block mb-0.5">
                    {turn.speaker === 'ai' ? 'OmniDimension Assistant' : buyerCtx.buyerName || 'Buyer'}
                  </span>
                  {turn.text}
                </div>
              ))
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendVoiceTurnMessage(voiceInputText);
            }}
            className="flex flex-wrap sm:flex-nowrap items-center gap-2"
          >
            <button
              type="button"
              onClick={toggleMicCapture}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold cursor-pointer ${
                voiceState === 'listening'
                  ? 'border-rose-400/50 bg-rose-500/20 text-rose-200'
                  : 'border-white/10 bg-[#0B1220] text-slate-200 hover:border-[#38BDF8]'
              }`}
            >
              {voiceState === 'listening' ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4 text-[#38BDF8]" />}
              {voiceState === 'listening' ? 'Stop Mic' : 'Speak'}
            </button>
            <input
              type="text"
              value={voiceInputText}
              onChange={(e) => setVoiceInputText(e.target.value)}
              placeholder="Speak or type to ask the voice assistant or adjust requirements..."
              className="input-slate flex-1 px-3 py-2 text-xs"
            />
            <button
              type="submit"
              disabled={!voiceInputText.trim() || voiceState === 'processing'}
              className="btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs disabled:opacity-40 cursor-pointer"
            >
              <Send className="h-3.5 w-3.5" />
              Send
            </button>
          </form>
        </GlassCard>

        {/* SUPPLIER DISCOVERY & VERIFIED CONTACT CARDS */}
        <GlassCard className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-[#F8FAFC]">
                3. Matching Suppliers &amp; Verified Contact Details ({suppliers.length})
              </h3>
              <p className="text-xs text-[#94A3B8] mt-0.5">
                Matched supplier directory
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void runSupplierDiscovery()}
                disabled={suppliersLoading}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0B1220] px-3 py-1.5 text-xs text-slate-200 cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${suppliersLoading ? 'animate-spin' : ''}`} />
                Refresh Suppliers
              </button>
              <button
                type="button"
                disabled={selectedSuppliers.length === 0}
                onClick={() => {
                  setCallMode('mock_demo');
                  setAuthorizedChecked(false);
                  setDisclosureChecked(false);
                  setPracticeSimConfirmed(false);
                  setTestCallConfirmed(false);
                  setCallLaunchError('');
                  setAuthModalOpen(true);
                }}
                className="inline-flex items-center gap-2 rounded-xl bg-[#F97316] px-4 py-2 text-xs font-bold text-white shadow-lg shadow-orange-500/25 hover:bg-[#EA580C] disabled:opacity-40 cursor-pointer"
              >
                <PhoneCall className="h-4 w-4" />
                Start AI Supplier Calls ({selectedSuppliers.length} selected · {eligibleSelected.length} opted in)
              </button>
            </div>
          </div>

          {suppliersError && <p role="alert" className="text-xs text-rose-300">{suppliersError}</p>}

          {suppliersLoading ? (
            <p className="text-xs text-[#94A3B8]">Searching verified supplier inventory…</p>
          ) : suppliers.length === 0 ? (
            <div className="rounded-xl border border-white/[0.08] bg-[#0B1220] p-4 text-xs text-[#94A3B8]">
              No matching suppliers are currently available for this product selection. Adjust the part number or keywords above and refresh.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {suppliers.map((s) => {
                const checked = selectedListingIds.includes(s.listingId);
                return (
                  <label
                    key={s.listingId}
                    className={`rounded-xl border p-4 space-y-2.5 text-xs cursor-pointer transition ${
                      checked ? 'border-[#38BDF8]/60 bg-[#0E192D]' : 'border-white/[0.08] bg-[#0B1220]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setSelectedListingIds((prev) =>
                              e.target.checked
                                ? [...new Set([...prev, s.listingId])].slice(0, 5)
                                : prev.filter((id) => id !== s.listingId),
                            )
                          }
                          className="mt-0.5"
                        />
                        <div>
                          <p className="font-bold text-white text-sm">{s.companyName}</p>
                          <p className="text-[#94A3B8]">
                            Contact person: <span className="text-slate-200">{s.contactPerson || 'Verified Desk'}</span>
                          </p>
                        </div>
                      </div>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        s.aiCallEligible ? 'bg-emerald-500/15 text-emerald-200' : 'bg-amber-500/15 text-amber-200'
                      }`}>
                        {s.aiCallEligible ? 'AI Call Opted In' : 'Not Opted In (Practice Only)'}
                      </span>
                    </div>

                    {!s.aiCallEligible && s.callIneligibleReason && (
                      <div className="rounded-lg border border-amber-400/25 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-100 space-y-0.5">
                        <p><strong>Consent issue:</strong> {s.callIneligibleReason}</p>
                        {s.actionRequired && <p className="text-amber-200/80">{s.actionRequired}</p>}
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-slate-300 pt-1">
                      <div className="flex items-center gap-1.5">
                        <Phone className="h-3.5 w-3.5 text-[#38BDF8] shrink-0" />
                        <span>{maskPhoneDisplay(s.phone)}</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Mail className="h-3.5 w-3.5 text-[#38BDF8] shrink-0" />
                        <span className="truncate">{s.email || 'Not listed'}</span>
                      </div>
                      <div className="flex items-center gap-1.5 sm:col-span-2">
                        <MapPin className="h-3.5 w-3.5 text-[#94A3B8] shrink-0" />
                        <span>{s.location || 'Location pending'}</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-2 text-[11px]">
                      <span className="text-slate-200">
                        {s.productName} (<span className="font-mono-tech text-[#38BDF8]">{s.partNumber}</span>)
                      </span>
                      <span className="rounded bg-white/5 px-2 py-0.5 uppercase text-emerald-200">
                        {s.availability.replaceAll('_', ' ')}
                      </span>
                    </div>
                  </label>
                );
              })}
            </div>
          )}
        </GlassCard>

        {/* CALLING ACTIVITY & COLLECTED QUOTATIONS LINKAGE */}
        <GlassCard className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-[#F8FAFC]">4. Calling Activity &amp; Results</h3>
              <p className="text-xs text-[#94A3B8] mt-0.5">
                Live call status &amp; quote sync
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void refreshBatches()}
                className="rounded-lg border border-white/10 bg-[#0B1220] px-3 py-1.5 text-xs text-slate-200 cursor-pointer"
              >
                Refresh Status
              </button>
              <Link
                to="/buyer/quotations?summary=1"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#38BDF8]/40 bg-[#38BDF8]/10 px-3 py-1.5 text-xs font-semibold text-[#38BDF8]"
              >
                View AI Collection Summary
              </Link>
              <Link
                to="/buyer/quotations"
                className="btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs"
              >
                <FileText className="h-3.5 w-3.5" />
                View Collected Quotations
              </Link>
            </div>
          </div>

          {batchesLoading ? (
            <p className="text-xs text-[#94A3B8]">Loading recent call sessions…</p>
          ) : batches.length === 0 ? (
            <p className="text-xs text-[#94A3B8]">
              No supplier calls started yet. Select matching suppliers above and click &quot;Start AI Supplier Calls&quot;.
            </p>
          ) : (
            <div className="space-y-3">
              {batches.slice(0, 4).map((batch) => {
                const summary = summarizeCallBatchStatuses(batch.calls);
                const hasPending = batch.calls.some((c) => ['queued', 'initiating', 'ringing'].includes(c.status));
                return (
                  <div key={batch.batchId} className="rounded-xl border border-white/[0.08] bg-[#0B1220] p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-tech text-[#38BDF8]">Session {batch.batchId.slice(0, 8)}</span>
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          batch.isDemoMode ? 'bg-amber-500/15 text-amber-200' : 'bg-rose-500/15 text-rose-200'
                        }`}>
                          {batch.isDemoMode ? 'Simulated Call · No real phone call' : 'Real Test Call'}
                        </span>
                        <span className="text-[#94A3B8]">
                          Qty {batch.quantity} · {batch.language}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-[11px]">
                        <span className="rounded bg-white/5 px-2 py-0.5 text-slate-300">Completed: {summary.completed}/{summary.total}</span>
                        {hasPending && (
                          <button
                            type="button"
                            disabled={cancellingBatchId === batch.batchId}
                            onClick={() => void handleCancelBatch(batch.batchId)}
                            className="rounded border border-rose-400/35 bg-rose-500/15 px-2.5 py-0.5 text-rose-200 cursor-pointer"
                          >
                            {cancellingBatchId === batch.batchId ? 'Cancelling…' : 'Cancel Pending'}
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                      {batch.calls.map((c) => {
                        const badge = callBadge(c.status);
                        return (
                          <div key={c.callId} className="rounded-lg border border-white/[0.06] bg-[#111827] p-3 text-xs space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-white">{c.supplierCompanyName || 'Verified Supplier'}</span>
                              <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${badge.cls}`}>
                                {badge.icon} {badge.label}
                              </span>
                            </div>
                            <p className="text-[11px] text-[#94A3B8]">
                              Duration: {c.durationSeconds}s · {c.productName} ({c.partNumber})
                              {c.simulatedWithoutConsent ? ' · Simulated without supplier opt-in' : ''}
                            </p>
                            {c.extracted && (
                              <p className="text-[11px] text-emerald-200">
                                Availability: {c.extracted.availability.replaceAll('_', ' ')}
                                {c.extracted.unitPrice !== null ? ` · ₹${c.extracted.unitPrice}` : ''}
                                {c.extracted.availableQuantity !== null ? ` · Qty ${c.extracted.availableQuantity}` : ''}
                                {c.extracted.deliveryTimeDays !== null ? ` · ${c.extracted.deliveryTimeDays}d delivery` : ''}
                              </p>
                            )}
                            {c.callSummary && <p className="text-[11px] text-slate-300">{c.callSummary}</p>}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </GlassCard>
      </div>

      {/* AUTHORIZATION CONFIRMATION MODAL */}
      <Modal
        isOpen={authModalOpen}
        onClose={() => !launchingCalls && setAuthModalOpen(false)}
        title="Authorize AI Supplier Calls"
        subtitle="Confirm product scope, matching suppliers, and calling mode before launching."
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleStartAuthorizedCalls} className="space-y-4 text-xs">
          <div className="rounded-xl border border-white/[0.08] bg-[#0B1220] p-3.5 space-y-1.5">
            <p className="font-semibold text-white">
              Product: {productCtx.productName || productCtx.partNumber || productCtx.modelNumber} · Qty {productCtx.quantity}
            </p>
            <p className="text-[#94A3B8]">
              Matched Suppliers Selected: {selectedSuppliers.length} · Call-Eligible (Opted In): {eligibleSelected.length}
            </p>
            {ineligibleSelected.length > 0 && (
              <div className="rounded-lg border border-amber-400/30 bg-amber-500/10 p-2.5 text-amber-100 space-y-1">
                <p className="font-semibold">Why {ineligibleSelected.length} supplier(s) are not real-call eligible:</p>
                {ineligibleSelected.map((s) => (
                  <p key={s.listingId} className="text-[11px]">
                    • <strong>{s.companyName}:</strong> {s.callIneligibleReason || 'Missing explicit voice call opt-in or verified E.164 phone number.'}{' '}
                    {s.actionRequired || 'Supplier must opt in via Supplier Dashboard or Settings.'}
                  </p>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              aria-pressed={callMode === 'mock_demo'}
              onClick={() => {
                setCallMode('mock_demo');
                setTestCallConfirmed(false);
                setCallLaunchError('');
              }}
              className={`rounded-xl border-2 p-3 text-left transition cursor-pointer ${
                callMode === 'mock_demo'
                  ? 'border-[#38BDF8] bg-[#38BDF8]/15 text-white ring-2 ring-[#38BDF8]/25'
                  : 'border-white/10 bg-[#0B1220] text-slate-300 hover:border-white/25'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 font-semibold">
                  <span className={`h-3.5 w-3.5 rounded-full border-2 flex items-center justify-center ${
                    callMode === 'mock_demo' ? 'border-[#38BDF8]' : 'border-slate-500'
                  }`}>
                    {callMode === 'mock_demo' && <span className="h-1.5 w-1.5 rounded-full bg-[#38BDF8]" />}
                  </span>
                  Simulated Practice Calls
                </span>
                {callMode === 'mock_demo' && (
                  <span className="rounded-full bg-[#38BDF8] px-2 py-0.5 text-[10px] font-bold text-[#06121F]">
                    SELECTED
                  </span>
                )}
              </div>
              <p className="mt-1 text-[11px] text-[#94A3B8]">No PSTN dialling · Zero telephony credentials required</p>
            </button>
            <button
              type="button"
              aria-pressed={callMode === 'real_test'}
              disabled={!realTestModeAllowed || launchingCalls}
              onClick={() => {
                if (!realTestModeAllowed) return;
                setCallMode('real_test');
                setMaxConcurrent(1);
                setPracticeSimConfirmed(false);
                setCallLaunchError('');
              }}
              className={`rounded-xl border-2 p-3 text-left transition ${
                !realTestModeAllowed
                  ? 'border-white/10 bg-[#070B14] text-slate-500 opacity-60 cursor-not-allowed'
                  : callMode === 'real_test'
                    ? 'border-rose-400 bg-rose-500/15 text-white ring-2 ring-rose-400/25 cursor-pointer'
                    : 'border-white/10 bg-[#0B1220] text-slate-300 hover:border-white/25 cursor-pointer'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 font-semibold">
                  <span className={`h-3.5 w-3.5 rounded-full border-2 flex items-center justify-center ${
                    callMode === 'real_test' ? 'border-rose-400' : 'border-slate-600'
                  }`}>
                    {callMode === 'real_test' && <span className="h-1.5 w-1.5 rounded-full bg-rose-400" />}
                  </span>
                  Real Test Call (Allowlist)
                </span>
                {callMode === 'real_test' && realTestModeAllowed ? (
                  <span className="rounded-full bg-rose-500 px-2 py-0.5 text-[10px] font-bold text-white">SELECTED</span>
                ) : (
                  <span className="rounded-full border border-white/15 px-2 py-0.5 text-[10px] uppercase text-slate-400">
                    {realTestCredentialsReady ? (multiSupplierEnabled ? 'Sequential 1-by-1' : 'Requires 1 Opted-In') : 'Disabled'}
                  </span>
                )}
              </div>
              <p className="mt-1 text-[11px] text-[#94A3B8]">
                {realTestCredentialsReady
                  ? `Ready (${realReadiness?.maskedAllowlistPhone})`
                  : 'Unavailable — missing telephony credentials / HTTPS callback URL'}
              </p>
            </button>
          </div>

          {callMode === 'mock_demo' && (
            <div className="rounded-xl border border-[#38BDF8]/35 bg-[#38BDF8]/10 p-3 text-cyan-100 space-y-1">
              <p className="font-semibold">Simulated Practice Calls Selected (MockDemoTelephonyProvider)</p>
              <p className="text-[11px] text-cyan-100/85">
                Runs the full voice call workflow and comparison pipeline safely without real telephony credentials or PSTN charges.
                {ineligibleSelected.length > 0 ? ' Works even when matched suppliers have 0 real-call opt-ins.' : ''}
              </p>
            </div>
          )}

          {!realTestCredentialsReady && (
            <div className="rounded-xl border border-amber-400/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-100">
              <strong>Real Test Call remains disabled:</strong>{' '}
              {realReadiness?.missingRequirements?.join(' ') || 'OmniDimension credentials, TEST_CALL_ALLOWLIST_NUMBER, and HTTPS PUBLIC_API_BASE_URL are not configured on the backend.'}
            </div>
          )}

          <div className="space-y-2">
            <label className="flex items-start gap-2 rounded-xl border border-white/10 bg-[#0B1220] p-3 text-slate-200 cursor-pointer">
              <input type="checkbox" checked={authorizedChecked} onChange={(e) => setAuthorizedChecked(e.target.checked)} className="mt-0.5" />
              <span>
                {callMode === 'mock_demo'
                  ? `I authorize a Simulated Practice Call session for ${selectedSuppliers.length} selected supplier listing(s) (no real phone call placed).`
                  : `I explicitly authorize PARTBRIDGE AI to dial ${eligibleSelected.length} opted-in supplier(s) on my behalf.`}
              </span>
            </label>
            {callMode === 'mock_demo' && (
              <label className="flex items-start gap-2 rounded-xl border border-[#38BDF8]/35 bg-[#38BDF8]/10 p-3 text-cyan-100 cursor-pointer">
                <input
                  type="checkbox"
                  checked={practiceSimConfirmed}
                  onChange={(e) => setPracticeSimConfirmed(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  <strong>Simulation Confirmation:</strong> Run <strong>Simulated Practice Mode (mock_demo)</strong> via MockDemoTelephonyProvider with zero real PSTN calls{ineligibleSelected.length > 0 ? ` (${ineligibleSelected.length} supplier(s) have no opt-in consent and consent will not be fabricated)` : ''}.
                </span>
              </label>
            )}
            <label className="flex items-start gap-2 rounded-xl border border-white/10 bg-[#0B1220] p-3 text-slate-300 cursor-pointer">
              <input type="checkbox" checked={disclosureChecked} onChange={(e) => setDisclosureChecked(e.target.checked)} className="mt-0.5" />
              <span>I understand collected phone responses are saved for comparison and require formal confirmation before ordering.</span>
            </label>
            {callMode === 'real_test' && (
              <label className="flex items-start gap-2 rounded-xl border border-rose-400/35 bg-rose-500/10 p-3 text-rose-100 cursor-pointer">
                <input type="checkbox" checked={testCallConfirmed} onChange={(e) => setTestCallConfirmed(e.target.checked)} className="mt-0.5" />
                <span>TEST CALL CONFIRMATION: Dial selected opted-in/allowlisted supplier(s) sequentially one by one.</span>
              </label>
            )}
          </div>

          {callLaunchError && <p role="alert" className="text-xs text-rose-300">{callLaunchError}</p>}

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setAuthModalOpen(false)} className="rounded-lg border border-white/15 px-4 py-2 text-slate-300 cursor-pointer">
              Cancel
            </button>
            <button
              type="submit"
              disabled={launchingCalls || !authorizedChecked || !disclosureChecked || !canLaunchSelectedInMode}
              className="btn-primary px-5 py-2 disabled:opacity-40 cursor-pointer"
            >
              {launchingCalls
                ? 'Starting Calls…'
                : callMode === 'mock_demo'
                  ? `Start Simulated Practice Calls (${selectedSuppliers.length})`
                  : `Start Sequential AI Calls (${eligibleSelected.length})`}
            </button>
          </div>
        </form>
      </Modal>
    </DashboardLayout>
  );
};
