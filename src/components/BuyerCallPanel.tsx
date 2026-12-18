import React, { FormEvent, useEffect, useRef, useState } from 'react';
import {
  PhoneCall, PhoneOff, Loader2, CheckCircle2,
  XCircle, Clock, ShieldCheck, FileText, ChevronDown, ChevronUp,
} from 'lucide-react';
import { GlassCard } from './GlassCard';
import { Modal } from './Modal';
import { auth } from '../firebase/firebase';
import { useLanguage } from '../context/LanguageContext';
import { formatAgentApiError, getAgentApiBaseUrl, hasAgentApiEndpoint } from '../utils/agentApi';
import { AppLanguage, LANGUAGE_OPTIONS } from '../utils/languages';
import {
  authorizeBuyerCallBatch,
  cancelPendingCalls,
  listBuyerCallBatches,
  prepareBuyerCallBatch,
  type CallBatchView,
  type CallMode,
  type PreparedCallSupplier,
  type RealTestCallReadiness,
} from '../firebase/functions';
import {
  buildCallComparisonRows,
  normalizeCallStatusLabel,
  summarizeCallBatchStatuses,
} from '../utils/buyerCalling';

const AGENT_API_URL = getAgentApiBaseUrl();
const HAS_API_ENDPOINT = hasAgentApiEndpoint();
const TERMINAL_STATUSES = new Set(['completed', 'no_answer', 'busy', 'rejected', 'failed', 'cancelled']);

function statusBadge(status: string) {
  const label = normalizeCallStatusLabel(status);
  switch (status) {
    case 'completed':
      return { label, cls: 'border-emerald-400/30 bg-emerald-500/15 text-emerald-200', icon: <CheckCircle2 className="h-3 w-3" /> };
    case 'connected':
      return { label, cls: 'border-cyan-400/40 bg-cyan-500/20 text-cyan-200', icon: <PhoneCall className="h-3 w-3 animate-pulse" /> };
    case 'ringing':
    case 'initiating':
      return { label, cls: 'border-sky-400/30 bg-sky-500/15 text-sky-200', icon: <Loader2 className="h-3 w-3 animate-spin" /> };
    case 'queued':
      return { label, cls: 'border-white/15 bg-white/5 text-slate-300', icon: <Clock className="h-3 w-3" /> };
    case 'cancelled':
      return { label, cls: 'border-slate-400/30 bg-slate-500/15 text-slate-300', icon: <PhoneOff className="h-3 w-3" /> };
    default:
      return { label, cls: 'border-rose-400/30 bg-rose-500/15 text-rose-200', icon: <XCircle className="h-3 w-3" /> };
  }
}

export const BuyerCallPanel: React.FC<{
  modalOpen: boolean;
  onCloseModal: () => void;
  selectedListingIds: string[];
  machineModel: string;
  partNumber: string;
  brand: string;
  quantity: number;
  onRequestFormalQuote?: (listingId: string) => void;
}> = ({
  modalOpen,
  onCloseModal,
  selectedListingIds,
  machineModel,
  partNumber,
  brand,
  quantity,
  onRequestFormalQuote,
}) => {
  const [prepLoading, setPrepLoading] = useState(false);
  const [prepError, setPrepError] = useState('');
  const [preparedSuppliers, setPreparedSuppliers] = useState<PreparedCallSupplier[]>([]);
  const [prepMode, setPrepMode] = useState('mock_demo');
  const [isDemoMode, setIsDemoMode] = useState(true);
  const [estimatedCost, setEstimatedCost] = useState(0);
  const [policyNotice, setPolicyNotice] = useState('');
  const [callMode, setCallMode] = useState<CallMode>('mock_demo');
  const [realTestReadiness, setRealTestReadiness] = useState<RealTestCallReadiness | null>(null);
  const [apiCallConfig, setApiCallConfig] = useState<RealTestCallReadiness | null>(null);

  const { language: preferredAppLanguage } = useLanguage();
  const [callPurpose, setCallPurpose] = useState('');
  const [callLanguage, setCallLanguage] = useState<AppLanguage>(preferredAppLanguage);
  useEffect(() => {
    if (!modalOpen) {
      setCallLanguage(preferredAppLanguage);
    }
  }, [modalOpen, preferredAppLanguage]);
  const [maxConcurrent, setMaxConcurrent] = useState(2);
  const [callQty, setCallQty] = useState(quantity);
  const [authorizedChecked, setAuthorizedChecked] = useState(false);
  const [disclosureChecked, setDisclosureChecked] = useState(false);
  const [practiceSimConfirmed, setPracticeSimConfirmed] = useState(false);
  const [testCallConfirmed, setTestCallConfirmed] = useState(false);
  const [launching, setLaunching] = useState(false);

  const [batches, setBatches] = useState<CallBatchView[]>([]);
  const [batchesLoading, setBatchesLoading] = useState(true);
  const [batchError, setBatchError] = useState('');
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [openTranscripts, setOpenTranscripts] = useState<Record<string, boolean>>({});
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const attemptRef = useRef<{ fingerprint: string; key: string } | null>(null);

  const fetchBatches = async () => {
    try {
      const res = await listBuyerCallBatches({ limit: 8 });
      setBatches(res.batches);
      return res.batches;
    } catch (err) {
      setBatchError(err instanceof Error ? err.message : 'Unable to load call history.');
      return [];
    } finally {
      setBatchesLoading(false);
    }
  };

  useEffect(() => {
    void fetchBatches();
    return () => {
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!modalOpen || selectedListingIds.length === 0) return;
    setCallMode('mock_demo');
    setAuthorizedChecked(false);
    setDisclosureChecked(false);
    setPracticeSimConfirmed(false);
    setTestCallConfirmed(false);
    setCallQty(quantity > 0 ? quantity : 1);
    setCallPurpose(
      `Check live stock, price & delivery for ${brand ? `${brand} ` : ''}${partNumber || 'spare part'}${machineModel ? ` (${machineModel})` : ''}, quantity ${quantity}.`,
    );
    setPrepError('');
    setPrepLoading(true);
    void prepareBuyerCallBatch({ listingIds: selectedListingIds })
      .then((res) => {
        setPreparedSuppliers(res.suppliers);
        setPrepMode(res.mode);
        setIsDemoMode(res.isDemoMode);
        setEstimatedCost(res.estimatedCostPerMinInr);
        setPolicyNotice(res.policyNotice);
        setRealTestReadiness(res.realTestCall ?? null);
      })
      .catch((err) => {
        setPrepError(err instanceof Error ? err.message : 'Unable to verify selected suppliers for calling.');
      })
      .finally(() => setPrepLoading(false));

    const user = auth.currentUser;
    if (user && HAS_API_ENDPOINT) {
      void user.getIdToken()
        .then((tok) => fetch(`${AGENT_API_URL}/v1/calls/config`, { headers: { Authorization: `Bearer ${tok}` } }))
        .then((r) => (r.ok ? r.json() : null))
        .then((data: { realTestCall?: RealTestCallReadiness } | null) => {
          if (data?.realTestCall) setApiCallConfig(data.realTestCall);
        })
        .catch(() => {
          // Safe fallback: Cloud Function prepareBuyerCallBatch still reports readiness.
        });
    }
  }, [modalOpen, selectedListingIds, machineModel, partNumber, brand, quantity]);

  const startLivePolling = (batchId: string) => {
    if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    const pollOnce = async () => {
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
            if (!exists) return [snap, ...prev];
            return prev.map((b) => (b.batchId === batchId ? { ...b, calls: snap.calls } : b));
          });
          if (snap.calls.length > 0 && snap.calls.every((c) => TERMINAL_STATUSES.has(c.status))) {
            if (pollTimerRef.current) clearInterval(pollTimerRef.current);
            void fetchBatches();
          }
        }
      } catch {
        // Keep polling gracefully on transient error.
      }
    };
    void pollOnce();
    pollTimerRef.current = setInterval(() => void pollOnce(), 900);
  };

  const eligibleListings = preparedSuppliers.filter((s) => s.aiCallEligible).map((s) => s.listingId);
  const ineligibleSuppliers = preparedSuppliers.filter((s) => !s.aiCallEligible);
  const effectiveRealReadiness: RealTestCallReadiness | null = apiCallConfig || realTestReadiness;
  const realProviderReady = Boolean(realTestReadiness?.providerReady && (apiCallConfig ? apiCallConfig.providerReady : true));
  const realAllowlistMatchCount = preparedSuppliers.filter((s) => s.aiCallEligible && s.matchesTestAllowlist).length;
  const isRealModeBlocked = callMode === 'real_test' && (
    selectedListingIds.length !== 1 ||
    eligibleListings.length !== 1 ||
    !realProviderReady ||
    !effectiveRealReadiness?.allowlistConfigured ||
    realAllowlistMatchCount !== 1 ||
    !testCallConfirmed
  );
  const canLaunchMockMode = callMode === 'mock_demo' && (
    preparedSuppliers.length > 0 && practiceSimConfirmed
  );
  const canSelectRealMode = Boolean(
    selectedListingIds.length === 1 &&
    eligibleListings.length === 1 &&
    realProviderReady &&
    effectiveRealReadiness?.allowlistConfigured &&
    realAllowlistMatchCount === 1
  );

  const handleAuthorizeAndCall = async (e: FormEvent) => {
    e.preventDefault();
    if (!authorizedChecked || !disclosureChecked) {
      setPrepError('Both explicit authorization checkboxes must be checked before starting calls.');
      return;
    }
    if (callMode === 'real_test') {
      if (eligibleListings.length === 0) {
        setPrepError('No selected supplier has an opted-in, verified phone number.');
        return;
      }
      if (selectedListingIds.length !== 1 || eligibleListings.length !== 1) {
        setPrepError('Real test calls never allow batch calling. Select exactly 1 supplier.');
        return;
      }
      if (!testCallConfirmed) {
        setPrepError('Please check the explicit TEST CALL confirmation before initiating a real test call.');
        return;
      }
      if (!realProviderReady) {
        setPrepError('Real supplier calls are currently unavailable.');
        return;
      }
    } else if (!practiceSimConfirmed) {
      setPrepError('Please confirm Simulated Practice Mode below to run safe mock calls without placing real phone calls.');
      return;
    }
    const user = auth.currentUser;
    if (!user || !HAS_API_ENDPOINT) {
      setPrepError('Authenticated AI Telephony service is required.');
      return;
    }

    const targetListingIds = callMode === 'real_test'
      ? eligibleListings
      : preparedSuppliers.map((s) => s.listingId);
    const effectiveConcurrent = callMode === 'real_test' ? 1 : maxConcurrent;
    const fp = `${callMode}|${[...targetListingIds].sort().join(',')}|${callQty}|${callLanguage}|${effectiveConcurrent}|${callPurpose}|${practiceSimConfirmed}`;
    if (!attemptRef.current || attemptRef.current.fingerprint !== fp) {
      attemptRef.current = { fingerprint: fp, key: crypto.randomUUID() };
    }

    setLaunching(true);
    setPrepError('');
    try {
      const authRes = await authorizeBuyerCallBatch({
        idempotencyKey: attemptRef.current.key,
        listingIds: targetListingIds,
        quantity: callQty,
        machineModel,
        partNumber,
        brand,
        callPurpose: callPurpose.trim(),
        language: callLanguage,
        maxConcurrentCalls: effectiveConcurrent,
        buyerConfirmation: true,
        recordingNoticeAcknowledged: true,
        callMode,
        ...(callMode === 'mock_demo' && practiceSimConfirmed ? { practiceSimulationConfirmed: true } : {}),
        ...(callMode === 'real_test' ? { testCallConfirmation: true } : {}),
      });
      const idToken = await user.getIdToken();
      const startRes = await fetch(`${AGENT_API_URL}/v1/calls/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ batch_id: authRes.batchId }),
      });
      if (!startRes.ok) {
        const body = await startRes.json().catch(() => ({})) as Record<string, unknown>;
        throw new Error(typeof body.detail === 'string' ? body.detail : 'Unable to start call batch.');
      }
      attemptRef.current = null;
      onCloseModal();
      await fetchBatches();
      startLivePolling(authRes.batchId);
    } catch (err) {
      setPrepError(formatAgentApiError(err, 'Unable to authorize AI calls.'));
    } finally {
      setLaunching(false);
    }
  };

  const handleCancelPending = async (batchId: string) => {
    setCancellingId(batchId);
    setBatchError('');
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
      await fetchBatches();
    } catch (err) {
      setBatchError(err instanceof Error ? err.message : 'Unable to cancel pending calls.');
    } finally {
      setCancellingId(null);
    }
  };

  return (
    <>
      <GlassCard className="mt-6 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-base font-bold text-white">
              <PhoneCall className="h-4 w-4 text-[#00D5FF]" /> AI Supplier Voice Calls & Advisory Results
            </h3>
            <p className="mt-1 text-xs text-slate-400">
              Calls run strictly after explicit buyer authorization and supplier opt-in. Collected pricing is advisory only — never a confirmed quotation.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void fetchBatches()}
            title="Reloads call history and status updates without placing a phone call"
            className="rounded-xl border border-white/15 bg-white/5 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/10"
          >
            Refresh Calls
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-[11px] text-slate-300">
          <div className="rounded-xl border border-amber-400/20 bg-amber-500/5 p-2.5">
            <strong className="text-amber-200">Simulated Call:</strong> Runs a safe practice voice enquiry with zero real phone dialling or charges.
          </div>
          <div className="rounded-xl border border-rose-400/25 bg-rose-500/5 p-2.5">
            <strong className="text-rose-200">Real Test Call (Restricted):</strong> Permits calling only the single approved test number. Currently unavailable when live calling is not enabled.
          </div>
          <div className="rounded-xl border border-white/10 bg-[#091222] p-2.5">
            <strong className="text-cyan-200">How to Open &amp; Refresh:</strong> Search parts above, then click <em>Authorize AI Agent to Make Calls</em>. <em>Refresh Calls</em> only reloads history.
          </div>
        </div>

        {batchError && <p role="alert" className="text-xs text-rose-300">{batchError}</p>}

        {batchesLoading ? (
          <p className="text-xs text-slate-400">Loading your call history…</p>
        ) : batches.length === 0 ? (
          <p className="text-xs text-slate-400">No supplier call batches authorized yet. Search catalogue results above, select eligible suppliers, and click Authorize AI Agent to Make Calls.</p>
        ) : (
          <div className="space-y-4">
            {batches.map((batch) => {
              const hasPending = batch.calls.some((c) => ['queued', 'initiating', 'ringing'].includes(c.status));
              const summary = summarizeCallBatchStatuses(batch.calls);
              const comparisonRows = buildCallComparisonRows(batch.calls);
              return (
                <div key={batch.batchId} className="rounded-xl border border-white/10 bg-[#091222] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono-tech text-[#00D5FF]">Batch {batch.batchId.slice(0, 8)}…</span>
                      {batch.isDemoMode ? (
                        <span className="rounded-full border border-amber-400/40 bg-amber-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-amber-200">
                          SIMULATED CALL · No phone call placed
                        </span>
                      ) : (
                        <span className="rounded-full border border-rose-400/40 bg-rose-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-rose-200">
                          REAL TEST CALL · Approved Test #
                        </span>
                      )}
                      <span className="text-slate-400">
                        {batch.language} · Max {batch.maxConcurrentCalls} concurrent · Qty {batch.quantity}
                      </span>
                    </div>
                    {hasPending && (
                      <button
                        type="button"
                        disabled={cancellingId === batch.batchId}
                        onClick={() => void handleCancelPending(batch.batchId)}
                        className="rounded-lg border border-rose-400/40 bg-rose-500/15 px-3 py-1 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
                      >
                        {cancellingId === batch.batchId ? 'Cancelling…' : 'Cancel Pending Calls'}
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span className="rounded-md border border-white/10 bg-[#070B16] px-2 py-0.5 text-slate-300">Queued: {summary.queued}</span>
                    <span className="rounded-md border border-sky-400/25 bg-sky-500/10 px-2 py-0.5 text-sky-200">Calling: {summary.calling}</span>
                    <span className="rounded-md border border-cyan-400/25 bg-cyan-500/10 px-2 py-0.5 text-cyan-200">Connected: {summary.connected}</span>
                    <span className="rounded-md border border-emerald-400/25 bg-emerald-500/10 px-2 py-0.5 text-emerald-200">Completed: {summary.completed}</span>
                    <span className="rounded-md border border-amber-400/25 bg-amber-500/10 px-2 py-0.5 text-amber-200">No answer: {summary.noAnswer}</span>
                    <span className="rounded-md border border-rose-400/25 bg-rose-500/10 px-2 py-0.5 text-rose-200">Failed: {summary.failed}</span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {batch.calls.map((c) => {
                      const badge = statusBadge(c.status);
                      const showTx = Boolean(openTranscripts[c.callId]);
                      return (
                        <div key={c.callId} className="rounded-xl border border-white/10 bg-[#0C1324] p-3.5 text-xs space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <p className="font-semibold text-white">{c.supplierCompanyName || 'Verified Supplier'}</p>
                              <p className="text-[11px] text-slate-400">{c.maskedPhone || 'Masked'} · {c.productName} ({c.partNumber})</p>
                            </div>
                            <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${badge.cls}`}>
                              {badge.icon} {badge.label}
                            </span>
                          </div>

                          {c.callSummary && <p className="text-slate-300 leading-5">{c.callSummary}</p>}

                          {c.extracted && (
                            <div className="rounded-lg border border-amber-400/20 bg-amber-500/5 p-2.5 space-y-1 text-[11px]">
                              <div className="flex items-center justify-between text-amber-200 font-semibold">
                                <span>Call-Collected Details (Unconfirmed)</span>
                                <span>{c.durationSeconds}s</span>
                              </div>
                              <p className="text-slate-200">
                                Availability: <strong>{c.extracted.availability}</strong>
                                {c.extracted.availableQuantity !== null ? ` · Qty: ${c.extracted.availableQuantity}` : ''}
                                {c.extracted.unitPrice !== null ? ` · Unit: ${c.extracted.currency} ${c.extracted.unitPrice}` : ''}
                              </p>
                              <p className="text-slate-300">
                                Delivery: {c.extracted.deliveryTimeDays !== null ? `${c.extracted.deliveryTimeDays} days` : '—'}
                                {c.extracted.deliveryCharges !== null ? ` · Freight: ${c.extracted.currency} ${c.extracted.deliveryCharges}` : ''}
                                {c.extracted.taxInfo ? ` · Tax: ${c.extracted.taxInfo}` : ''}
                              </p>
                              {c.extracted.supplierNotes && <p className="text-slate-400">Notes: {c.extracted.supplierNotes}</p>}
                            </div>
                          )}

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            {c.transcriptAvailable && c.transcript ? (
                              <button
                                type="button"
                                onClick={() => setOpenTranscripts((p) => ({ ...p, [c.callId]: !p[c.callId] }))}
                                className="inline-flex items-center gap-1 text-[11px] text-cyan-300 hover:underline"
                              >
                                <FileText className="h-3 w-3" />
                                {showTx ? 'Hide Transcript' : 'View Transcript'}
                                {showTx ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                              </button>
                            ) : (
                              <span className="text-[10px] text-slate-500">Not a formal quote</span>
                            )}
                            {onRequestFormalQuote && c.listingId && c.status === 'completed' && (
                              <button
                                type="button"
                                onClick={() => onRequestFormalQuote(c.listingId)}
                                className="rounded-lg border border-blue-400/30 bg-blue-500/15 px-2.5 py-1 text-[11px] font-semibold text-blue-200 hover:bg-blue-500/25"
                              >
                                Request Official Quote
                              </button>
                            )}
                          </div>

                          {showTx && c.transcript && (
                            <pre className="max-h-36 overflow-y-auto whitespace-pre-wrap rounded-lg border border-white/10 bg-[#070B16] p-2.5 text-[11px] text-slate-300">
                              {c.transcript}
                            </pre>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {comparisonRows.length > 0 && (
                    <div className="rounded-xl border border-white/10 bg-[#070B16] p-3 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-white">Supplier Response Comparison (Advisory Call Extracts)</p>
                        <span className="text-[10px] text-amber-200">Unconfirmed phone extracts — request a formal quotation before ordering</span>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-[11px] text-slate-300 border-collapse">
                          <thead>
                            <tr className="border-b border-white/10 text-slate-400">
                              <th className="py-1.5 pr-3 font-medium">Supplier</th>
                              <th className="py-1.5 pr-3 font-medium">Availability</th>
                              <th className="py-1.5 pr-3 font-medium">Qty Confirmed</th>
                              <th className="py-1.5 pr-3 font-medium">Price Quoted</th>
                              <th className="py-1.5 pr-3 font-medium">Delivery Estimate</th>
                              <th className="py-1.5 pr-3 font-medium">Supplier Notes</th>
                              <th className="py-1.5 pr-3 font-medium">Call Status</th>
                              <th className="py-1.5 font-medium">Action</th>
                            </tr>
                          </thead>
                          <tbody>
                            {comparisonRows.map((row) => (
                              <tr key={row.callId} className="border-b border-white/5 last:border-b-0">
                                <td className="py-2 pr-3 font-semibold text-white">{row.supplierName}</td>
                                <td className="py-2 pr-3">{row.availability}</td>
                                <td className="py-2 pr-3">{row.quantityConfirmed}</td>
                                <td className="py-2 pr-3">{row.priceQuoted}</td>
                                <td className="py-2 pr-3">{row.deliveryEstimate}</td>
                                <td className="py-2 pr-3 max-w-xs truncate" title={row.supplierNotes}>{row.supplierNotes}</td>
                                <td className="py-2 pr-3">{row.callStatus}</td>
                                <td className="py-2">
                                  {onRequestFormalQuote && row.listingId && row.rawStatus === 'completed' ? (
                                    <button
                                      type="button"
                                      onClick={() => onRequestFormalQuote(row.listingId)}
                                      className="rounded-md border border-blue-400/35 bg-blue-500/15 px-2 py-0.5 text-[10px] font-semibold text-blue-200 hover:bg-blue-500/25"
                                    >
                                      Request Official Quote
                                    </button>
                                  ) : (
                                    <span className="text-slate-500">Advisory only</span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </GlassCard>

      <Modal
        isOpen={modalOpen}
        onClose={() => !launching && onCloseModal()}
        title="Authorize AI Agent to Make Calls"
        subtitle="The AI agent will contact only the selected suppliers below on your behalf after explicit confirmation."
        maxWidth="max-w-2xl"
      >
        {prepLoading ? (
          <div className="flex items-center gap-2 py-8 text-xs text-cyan-200">
            <Loader2 className="h-4 w-4 animate-spin" /> Checking supplier call opt-in consent and verified contacts…
          </div>
        ) : (
          <form onSubmit={handleAuthorizeAndCall} className="space-y-4 text-xs">
            <div className="rounded-xl border border-white/10 bg-[#070B16] p-3 space-y-2">
              <p className="font-semibold text-white">Calling Mode</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={launching}
                  aria-pressed={callMode === 'mock_demo'}
                  onClick={() => {
                    setCallMode('mock_demo');
                    setTestCallConfirmed(false);
                    setPrepError('');
                  }}
                  className={`rounded-xl border-2 px-3 py-2 text-left transition ${
                    callMode === 'mock_demo'
                      ? 'border-[#38BDF8] bg-[#38BDF8]/15 text-white ring-2 ring-[#38BDF8]/25'
                      : 'border-white/10 bg-[#0C1324] text-slate-300 hover:bg-white/5'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">Simulated Call (Practice)</span>
                    {callMode === 'mock_demo' && (
                      <span className="rounded-full bg-[#38BDF8] px-2 py-0.5 text-[10px] font-bold text-[#06121F]">SELECTED</span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-400">Safe practice AI call · Supports batch selection</p>
                </button>
                <button
                  type="button"
                  aria-pressed={callMode === 'real_test'}
                  disabled={launching || !canSelectRealMode}
                  onClick={() => {
                    if (!canSelectRealMode) return;
                    setCallMode('real_test');
                    setMaxConcurrent(1);
                    setPracticeSimConfirmed(false);
                    setTestCallConfirmed(false);
                    setPrepError('');
                  }}
                  className={`rounded-xl border-2 px-3 py-2 text-left transition ${
                    !canSelectRealMode
                      ? 'border-white/10 bg-[#070B14] text-slate-500 opacity-55 cursor-not-allowed'
                      : callMode === 'real_test'
                        ? 'border-rose-400 bg-rose-500/15 text-white'
                        : 'border-white/10 bg-[#0C1324] text-slate-300 hover:bg-white/5'
                  }`}
                >
                  <p className="font-semibold">Real Test Call (Restricted)</p>
                  <p className="text-[11px] text-slate-400">
                    {realProviderReady ? `Approved test #: ${effectiveRealReadiness?.maskedAllowlistPhone || 'Not set'}` : 'Disabled — Missing telephony config'}
                  </p>
                </button>
              </div>
            </div>

            {callMode === 'mock_demo' && isDemoMode && (
              <div className="rounded-xl border border-amber-400/40 bg-amber-500/10 p-3 text-amber-100">
                <strong>Call Simulation ({prepMode === 'mock_demo' ? 'Practice Mode' : prepMode}):</strong> Runs a simulated supplier enquiry conversation with no real phone calls or charges.
              </div>
            )}

            {callMode === 'real_test' && (
              <div className="rounded-xl border border-rose-400/40 bg-rose-500/10 p-3 space-y-1.5 text-rose-100">
                <p className="font-semibold">
                  Test Call Mode — Restricted exclusively to the approved test number ({effectiveRealReadiness?.maskedAllowlistPhone || 'Not configured'}).
                </p>
                {selectedListingIds.length !== 1 && (
                  <p className="text-rose-200">Batch calling is blocked in test call mode. Close this window and select only 1 supplier.</p>
                )}
                {selectedListingIds.length === 1 && realAllowlistMatchCount !== 1 && (
                  <p className="text-rose-200">This supplier&apos;s verified number does not match the approved test number; all other numbers are blocked.</p>
                )}
                {!realProviderReady && (
                  <div className="text-amber-200 space-y-1">
                    <p className="font-semibold">Real supplier calls are currently unavailable (simulated calls remain active):</p>
                    <p className="text-[11px] text-amber-100/90">
                      Live phone calling is not enabled on this workspace. {!effectiveRealReadiness?.allowlistConfigured ? 'No approved test number is configured.' : 'You can still test the full voice call workflow using Simulated Call above.'}
                    </p>
                  </div>
                )}
              </div>
            )}

            <div className="rounded-xl border border-white/10 bg-[#070B16] p-3 space-y-2 max-h-48 overflow-y-auto">
              <p className="font-semibold text-white">Selected Suppliers ({preparedSuppliers.length})</p>
              {preparedSuppliers.map((s) => (
                <div key={s.listingId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/5 bg-[#0C1324] px-3 py-2">
                  <div>
                    <p className="font-semibold text-white">{s.supplierCompanyName} · {s.maskedPhone}</p>
                    <p className="text-slate-400">{s.productName} ({s.partNumber}) · {s.brand}</p>
                    {!s.aiCallEligible && s.ineligibleReason && (
                      <p className="text-rose-300">{s.ineligibleReason}</p>
                    )}
                  </div>
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    s.aiCallEligible ? 'bg-emerald-500/15 text-emerald-200' : 'bg-rose-500/15 text-rose-200'
                  }`}>
                    {s.aiCallEligible ? 'Eligible (Opted In)' : 'Blocked / Opted Out'}
                  </span>
                </div>
              ))}
              {preparedSuppliers.length > 0 && eligibleListings.length === 0 && (
                <p className="rounded-lg border border-amber-400/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-100">
                  None of the matched suppliers above have opted into AI voice calls yet. Suppliers must opt in and save a verified contact number in Supplier Settings before calls can begin, or you can request a formal written quotation directly.
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[#9AA9C2] mb-1">Quantity *</label>
                <input type="number" min={1} max={1000000} required value={callQty} disabled={launching} onChange={(e) => setCallQty(Number(e.target.value) || 1)} className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2 text-white" />
              </div>
              <div>
                <label className="block text-[#9AA9C2] mb-1">Call Language</label>
                <select value={callLanguage} disabled={launching} onChange={(e) => setCallLanguage(e.target.value as AppLanguage)} className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2 text-white">
                  {LANGUAGE_OPTIONS.map((opt) => (
                    <option key={opt.code} value={opt.code}>
                      {opt.nativeLabel} ({opt.code})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[#9AA9C2] mb-1">Simultaneous Calls</label>
                <select
                  value={callMode === 'real_test' ? 1 : maxConcurrent}
                  disabled={launching || callMode === 'real_test'}
                  onChange={(e) => setMaxConcurrent(Number(e.target.value))}
                  className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2 text-white disabled:opacity-60"
                >
                  <option value={1}>1 at a time</option>
                  <option value={2}>Up to 2 concurrently</option>
                  <option value={3}>Up to 3 concurrently</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[#9AA9C2] mb-1">Call Purpose & Part Details *</label>
              <textarea rows={2} maxLength={500} required value={callPurpose} disabled={launching} onChange={(e) => setCallPurpose(e.target.value)} className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2 text-white" />
              <p className="mt-1 text-[11px] text-slate-400">
                Part: {partNumber || '—'} · Machine: {machineModel || '—'} · Brand: {brand || '—'} · Estimated tariff: ₹{estimatedCost.toFixed(2)}/min
              </p>
            </div>

            <div className="space-y-2">
              <label className="flex items-start gap-2 rounded-xl border border-amber-400/30 bg-amber-500/10 p-3 text-amber-100">
                <input type="checkbox" checked={authorizedChecked} disabled={launching} onChange={(e) => setAuthorizedChecked(e.target.checked)} className="mt-0.5" />
                <span>
                  {callMode === 'mock_demo'
                    ? `I explicitly authorize Simulated Practice Calls for ${practiceSimConfirmed ? preparedSuppliers.length : eligibleListings.length} supplier(s) (zero real phone dialling).`
                    : `I explicitly authorize PARTBRIDGE AI to call the ${eligibleListings.length} eligible supplier(s) above on my behalf (max ${maxConcurrent} concurrent call(s)).`}
                </span>
              </label>
              {callMode === 'mock_demo' && (
                <label className="flex items-start gap-2 rounded-xl border border-cyan-400/30 bg-cyan-500/10 p-3 text-cyan-100">
                  <input type="checkbox" checked={practiceSimConfirmed} disabled={launching} onChange={(e) => setPracticeSimConfirmed(e.target.checked)} className="mt-0.5" />
                  <span>
                    <strong>Simulation Confirmation:</strong> Run <strong>Simulated Practice Mode</strong> on {preparedSuppliers.length} selected supplier(s) via MockDemoTelephonyProvider with zero real calls{ineligibleSuppliers.length > 0 ? ` (${ineligibleSuppliers.length} without opt-in consent)` : ''}.
                  </span>
                </label>
              )}
              <label className="flex items-start gap-2 rounded-xl border border-white/10 bg-[#070B16] p-3 text-slate-300">
                <input type="checkbox" checked={disclosureChecked} disabled={launching} onChange={(e) => setDisclosureChecked(e.target.checked)} className="mt-0.5" />
                <span>{policyNotice || 'I acknowledge AI disclosure, recording/consent policies, and that phone results are advisory until the supplier issues a confirmed quotation.'}</span>
              </label>
              {callMode === 'real_test' && (
                <label className="flex items-start gap-2 rounded-xl border border-rose-400/40 bg-rose-500/15 p-3 text-rose-100">
                  <input type="checkbox" checked={testCallConfirmed} disabled={launching} onChange={(e) => setTestCallConfirmed(e.target.checked)} className="mt-0.5" />
                  <span>
                    <strong>TEST CALL CONFIRMATION:</strong> I confirm this is an authorized single-destination TEST CALL to masked number{' '}
                    <span className="font-mono-tech">{effectiveRealReadiness?.maskedAllowlistPhone || 'Not configured'}</span> and not a batch call.
                  </span>
                </label>
              )}
            </div>

            {prepError && <p role="alert" className="text-xs text-rose-300">{prepError}</p>}

            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="flex items-center gap-1 text-[11px] text-emerald-300">
                <ShieldCheck className="h-3.5 w-3.5" /> Server-verified consent & phone masking
              </span>
              <div className="flex gap-2">
                <button type="button" disabled={launching} onClick={onCloseModal} className="rounded-xl border border-white/15 px-4 py-2 text-slate-300">Cancel</button>
                <button
                  type="submit"
                  disabled={launching || !authorizedChecked || !disclosureChecked || (callMode === 'real_test' ? isRealModeBlocked : !canLaunchMockMode)}
                  className={`rounded-xl px-4 py-2 font-semibold text-white disabled:opacity-40 ${
                    callMode === 'real_test' ? 'bg-rose-600 hover:bg-rose-500' : 'bg-emerald-600 hover:bg-emerald-500'
                  }`}
                >
                  {launching
                    ? 'Starting Calls…'
                    : callMode === 'real_test'
                      ? 'Confirm & Start REAL TEST CALL (1)'
                      : `Authorize & Call (${practiceSimConfirmed ? preparedSuppliers.length : eligibleListings.length})`}
                </button>
              </div>
            </div>
          </form>
        )}
      </Modal>
    </>
  );
};
