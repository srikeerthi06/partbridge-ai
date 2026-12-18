const {HttpsError} = require("firebase-functions/v2/https");
const {FieldValue} = require("firebase-admin/firestore");
const {optionalString} = require("../security/validation");
const {
  sanitizeDiscoveryEntry,
  computeBuyerWorkflowStatus,
  appendStatusHistory,
} = require("../marketplace/procurement");

const MAX_ORDER_CALL_ATTEMPTS = 3;
const RETRYABLE_CALL_STATUSES = [
  "failed", "no_answer", "busy", "cancelled",
];
const ACTIVE_CALL_STATUSES = [
  "queued", "initiating", "ringing", "connected",
];

/**
 * Returns the current hour (0-23) in Asia/Kolkata (IST, UTC+05:30).
 * @param {number} [nowMs] Epoch milliseconds.
 * @return {number} Hour in IST.
 */
function getIstHour(nowMs = Date.now()) {
  const istMs = Number(nowMs) + (330 * 60 * 1000);
  return new Date(istMs).getUTCHours();
}

/**
 * Blocks real test calls outside India business hours (09:00-20:00 IST).
 * Simulated demo calls are always allowed for development and testing.
 * @param {string} callMode Call mode ("mock_demo" or "real_test").
 * @param {number} [nowMs] Epoch milliseconds.
 * @return {void}
 */
function assertCallingHoursAllowed(callMode, nowMs = Date.now()) {
  if (callMode !== "real_test") return;
  if (String(process.env.ALLOW_OUTSIDE_CALL_HOURS || "").trim() === "true") {
    return;
  }
  const hour = getIstHour(nowMs);
  if (hour < 9 || hour >= 20) {
    throw new HttpsError(
        "failed-precondition",
        "Real supplier voice calls are allowed only between " +
        "09:00 and 20:00 IST.",
    );
  }
}

/**
 * Maps call lifecycle status into an operational processing status.
 * @param {string} status Call lifecycle status.
 * @return {string} Processing status identifier.
 */
function deriveProcessingStatus(status) {
  if (status === "queued") return "waiting_dispatch";
  if (["initiating", "ringing", "connected"].includes(status)) {
    return "in_progress";
  }
  if (status === "completed") return "completed";
  if (["failed", "no_answer", "busy"].includes(status)) {
    return "retry_required";
  }
  if (["rejected", "cancelled"].includes(status)) return "closed";
  return "waiting_dispatch";
}

/**
 * Returns a non-secret agent reference string for call traceability.
 * @param {string} providerMode Telephony mode name.
 * @return {string} Safe non-secret agent reference.
 */
function resolveSafeAgentRef(providerMode) {
  if (providerMode === "omnidimension") {
    const agentId = String(
        process.env.OMNIDIMENSION_AGENT_ID ||
        process.env.OMNIDIM_AGENT_ID ||
        "",
    ).trim();
    return agentId ? `omnidimension:${agentId}` : "omnidimension:agent";
  }
  if (providerMode === "exotel") return "exotel:voicebot";
  if (providerMode === "twilio") return "twilio:voice";
  return "mock_demo:simulated_agent";
}

/**
 * Sanitizes all 14 structured Phase 2 extraction fields as unconfirmed info.
 * Missing fields remain "unknown" or null so values are never fabricated.
 * @param {unknown} rawExtracted Client or webhook extraction payload.
 * @return {object|null} Sanitized extraction object or null.
 */
function sanitizeExtendedExtractedData(rawExtracted) {
  if (rawExtracted === undefined || rawExtracted === null) return null;
  if (typeof rawExtracted !== "object" || Array.isArray(rawExtracted)) {
    throw new HttpsError("invalid-argument", "Invalid extracted details.");
  }
  const ext = rawExtracted;
  const totalEst = typeof ext.totalEstimatedPrice === "number" &&
    Number.isFinite(ext.totalEstimatedPrice) &&
    ext.totalEstimatedPrice >= 0 ?
    Math.round(ext.totalEstimatedPrice * 100) / 100 : null;
  return {
    requestedPartNumber: optionalString(
        ext.requestedPartNumber, "requestedPartNumber", 80) || "unknown",
    compatibleModels: optionalString(
        ext.compatibleModels, "compatibleModels", 200) || "unknown",
    availability: optionalString(
        ext.availability, "availability", 60) || "unknown",
    availableQuantity: Number.isInteger(ext.availableQuantity) &&
      ext.availableQuantity >= 0 ? ext.availableQuantity : null,
    partGrade: optionalString(
        ext.partGrade, "partGrade", 60) || "unknown",
    condition: optionalString(
        ext.condition, "condition", 60) || "unknown",
    unitPrice: typeof ext.unitPrice === "number" &&
      Number.isFinite(ext.unitPrice) && ext.unitPrice > 0 ?
      Math.round(ext.unitPrice * 100) / 100 : null,
    currency: optionalString(ext.currency, "currency", 10) || "INR",
    bulkPricing: optionalString(ext.bulkPricing, "bulkPricing", 160) ||
      "unknown",
    moq: Number.isInteger(ext.moq) && ext.moq >= 1 ? ext.moq : null,
    deliveryTimeDays: Number.isInteger(ext.deliveryTimeDays) &&
      ext.deliveryTimeDays >= 0 ? ext.deliveryTimeDays : null,
    deliveryCharges: typeof ext.deliveryCharges === "number" &&
      Number.isFinite(ext.deliveryCharges) && ext.deliveryCharges >= 0 ?
      Math.round(ext.deliveryCharges * 100) / 100 : null,
    totalEstimatedPrice: totalEst,
    taxInfo: optionalString(ext.taxInfo, "taxInfo", 120) || "unknown",
    warranty: optionalString(ext.warranty, "warranty", 160) || "unknown",
    returnPolicy: optionalString(
        ext.returnPolicy, "returnPolicy", 160) || "unknown",
    paymentTerms: optionalString(
        ext.paymentTerms, "paymentTerms", 160) || "unknown",
    deliveryEstimate: optionalString(
        ext.deliveryEstimate, "deliveryEstimate", 160) || "unknown",
    supplierDecision: optionalString(
        ext.supplierDecision, "supplierDecision", 60) || "unknown",
    validityNote: optionalString(ext.validityNote, "validityNote", 120) || "",
    supplierNotes: optionalString(
        ext.supplierNotes, "supplierNotes", 500) || "",
    supplierRemarks: optionalString(
        ext.supplierRemarks, "supplierRemarks", 500) || "",
    informationSource: "phone_call_unconfirmed",
  };
}

/**
 * Syncs call state, timestamps, summary, and 14-field unconfirmed extract
 * onto linked Buyer and Supplier order documents inside a transaction.
 * Never auto-issues formal quotations, confirms orders, or deducts stock.
 * @param {FirebaseFirestore.Transaction} tx Firestore transaction.
 * @param {object} params Order references, snapshots, and call state.
 * @return {void}
 */
function syncOrderCallStateTx(tx, params) {
  const {
    bOrderRef,
    bOrderSnap,
    sOrderRef,
    sOrderSnap,
    supplierOrderId,
    existingCall,
    status,
    processingStatus,
    errorStatus,
    attempts,
    durationSeconds,
    initiatedAtMs,
    completedAtMs,
    callSummary,
    extracted,
    transcript,
    transcriptAvailable,
    sessionId,
    agentRef,
    nowMs,
  } = params;

  const isTerminal = [
    "completed", "no_answer", "busy", "rejected", "failed", "cancelled",
  ].includes(status);
  const completedWithReply = status === "completed";
  const extDecision = extracted && extracted.supplierDecision ?
    String(extracted.supplierDecision).toLowerCase() : "";
  const extAvail = extracted && extracted.availability ?
    String(extracted.availability).toLowerCase() : "";
  const declinedOnCall = extDecision === "declined" ||
    extAvail === "out_of_stock";

  if (sOrderSnap && sOrderSnap.exists &&
      sOrderSnap.data().supplierUid === existingCall.supplierUid) {
    const sOrder = sOrderSnap.data();
    const sPatch = {
      callId: existingCall.callId,
      callBatchId: existingCall.batchId,
      callStatus: status,
      callProcessingStatus: processingStatus,
      callErrorStatus: errorStatus,
      callAttemptCount: attempts,
      callDurationSeconds: durationSeconds,
      callDateMs: initiatedAtMs || sOrder.callDateMs || nowMs,
      callCompletedAtMs: completedAtMs || sOrder.callCompletedAtMs || null,
      callSummary,
      callExtracted: extracted,
      callTranscript: transcript,
      callTranscriptAvailable: transcriptAvailable,
      callSessionId: sessionId,
      callAgentRef: agentRef,
      callInformationSource: "phone_call_unconfirmed",
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (completedWithReply &&
        ["request_submitted", "supplier_contacted"].includes(sOrder.status)) {
      sPatch.status = "supplier_responded";
      sPatch.discoveryStatus = "responded";
      sPatch.supplierResponseStatus = declinedOnCall ?
        "unavailable" : "available";
      sPatch.respondedAt = FieldValue.serverTimestamp();
      sPatch.statusHistory = appendStatusHistory(
          sOrder.statusHistory,
          "supplier_responded",
          "ai_voice_call",
          declinedOnCall ?
            "AI call completed: supplier reported stock unavailable/declined." :
            "AI call completed: recorded supplier advisory response.",
          nowMs,
      );
    }
    tx.update(sOrderRef, sPatch);
  }

  if (bOrderSnap && bOrderSnap.exists &&
      bOrderSnap.data().buyerUid === existingCall.buyerUid) {
    const bOrder = bOrderSnap.data();
    const prevEntries = Array.isArray(bOrder.discoverySuppliers) ?
      bOrder.discoverySuppliers : [];
    const nextEntries = prevEntries.map((entry) => {
      if (entry.supplierOrderId !== supplierOrderId) return entry;
      const next = Object.assign({}, entry, {
        callId: existingCall.callId,
        callBatchId: existingCall.batchId,
        callStatus: status,
        callProcessingStatus: processingStatus,
        callErrorStatus: errorStatus,
        callAttemptCount: attempts,
        callDurationSeconds: durationSeconds,
        callDateMs: initiatedAtMs || entry.callDateMs || nowMs,
        callCompletedAtMs: completedAtMs || entry.callCompletedAtMs || null,
        callSummary,
        callExtracted: extracted,
        callTranscript: transcript,
        callTranscriptAvailable: transcriptAvailable,
        callAgentRef: agentRef,
        callInformationSource: "phone_call_unconfirmed",
      });
      if (completedWithReply &&
          ["matched", "contacted"].includes(entry.discoveryStatus)) {
        next.discoveryStatus = "responded";
        next.supplierResponseStatus = declinedOnCall ?
          "unavailable" : "available";
        next.respondedAtMs = entry.respondedAtMs || nowMs;
      } else if (status === "initiating" &&
                 entry.discoveryStatus === "matched") {
        next.discoveryStatus = "contacted";
        next.contactedAtMs = entry.contactedAtMs || nowMs;
      }
      return next;
    });
    const nextBuyerStatus = computeBuyerWorkflowStatus(bOrder, nextEntries);
    const bPatch = {
      discoverySuppliers: nextEntries.map(sanitizeDiscoveryEntry),
      status: nextBuyerStatus,
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (nextBuyerStatus !== bOrder.status && isTerminal) {
      bPatch.statusHistory = appendStatusHistory(
          bOrder.statusHistory,
          nextBuyerStatus,
          "ai_voice_call",
          "Supplier AI voice call response recorded.",
          nowMs,
      );
    }
    tx.update(bOrderRef, bPatch);
  }
}

module.exports = {
  MAX_ORDER_CALL_ATTEMPTS,
  RETRYABLE_CALL_STATUSES,
  ACTIVE_CALL_STATUSES,
  getIstHour,
  assertCallingHoursAllowed,
  deriveProcessingStatus,
  resolveSafeAgentRef,
  sanitizeExtendedExtractedData,
  syncOrderCallStateTx,
};
