const crypto = require("node:crypto");
const {onCall, HttpsError} = require("firebase-functions/v2/https");
const {getFirestore, FieldValue} = require("firebase-admin/firestore");
const {
  validateObject,
  requiredString,
  optionalString,
  validatePhone,
  validateEnum,
  validateRequestSize,
} = require("../security/validation");
const {consumeRateLimit} = require("../security/rateLimit");
const {requirePermission} = require("../security/rbac");
const {getTenantCollection} = require("../security/tenant");
const {writeAuditLog} = require("../security/audit");
const {
  intInRange,
  normalizeCode,
  tokenize,
  publicListingView,
} = require("../marketplace/logic");
const {
  deterministicId,
  requireHexId,
  tenantDoc,
  loadActiveSupplier,
  withIdempotency,
} = require("../marketplace/store");
const {
  sanitizeDiscoveryEntry,
  computeBuyerWorkflowStatus,
  appendStatusHistory,
} = require("../marketplace/procurement");
const {
  MAX_ORDER_CALL_ATTEMPTS,
  RETRYABLE_CALL_STATUSES,
  assertCallingHoursAllowed,
  deriveProcessingStatus,
  resolveSafeAgentRef,
  sanitizeExtendedExtractedData,
  syncOrderCallStateTx,
} = require("./orderHelpers");

const db = getFirestore();
const ENFORCE_APP_CHECK = process.env.PARTBRIDGE_ENFORCE_APP_CHECK === "true";
const OPTIONS = {region: "asia-south1", maxInstances: 10,
  enforceAppCheck: ENFORCE_APP_CHECK};
const INTERNAL_OPTIONS = {region: "asia-south1", maxInstances: 10,
  enforceAppCheck: false};
const LISTINGS = "marketplace_listings";
const POLICY_VERSION = "2026-stage10-v1";
const CALL_LANGUAGES = ["mr-IN", "te-IN", "en-IN", "hi-IN"];
const CALL_MODES = ["mock_demo", "real_test"];
const CALL_STATUSES = [
  "queued",
  "initiating",
  "ringing",
  "connected",
  "completed",
  "no_answer",
  "busy",
  "rejected",
  "failed",
  "cancelled",
];
const TERMINAL_STATUSES = [
  "completed", "no_answer", "busy", "rejected", "failed", "cancelled",
];
const CALL_INDEX_COLLECTION = "_telephony_call_index";
const WEBHOOK_DEDUP_COLLECTION = "_security_webhook_events";
const CONCURRENCY_COLLECTION = "_telephony_concurrency";
const LEASE_TTL_MS = 15 * 60 * 1000;
const GLOBAL_MAX_CONCURRENT_CALLS = 10;

/**
 * Masks an E.164 phone number so buyers only see tail digits.
 * @param {string} phone Validated E.164 phone number.
 * @return {string} Masked display string.
 */
function maskPhone(phone) {
  if (typeof phone !== "string" || phone.length < 6) return "Verified";
  const prefix = phone.startsWith("+91") ? "+91 " : `${phone.slice(0, 3)} `;
  return `${prefix}••••••${phone.slice(-4)}`;
}

/**
 * Normalizes backend-only TEST_CALL_ALLOWLIST_NUMBER env value.
 * @return {string|null} Normalized E.164 phone or null if unconfigured.
 */
function getAllowlistedTestNumber() {
  const raw = String(process.env.TEST_CALL_ALLOWLIST_NUMBER || "").trim();
  if (!raw) return null;
  let cleaned = raw.replace(/[\s()-]/g, "");
  if (/^[6-9]\d{9}$/.test(cleaned)) cleaned = `+91${cleaned}`;
  try {
    return validatePhone(cleaned);
  } catch (err) {
    return null;
  }
}

/**
 * Constant-time equality comparison for two E.164 phone strings.
 * @param {string|null} a First phone.
 * @param {string|null} b Second phone.
 * @return {boolean} True when identical non-empty phones.
 */
function phonesMatchConstantTime(a, b) {
  if (!a || !b) return false;
  const bufA = Buffer.from(String(a), "utf8");
  const bufB = Buffer.from(String(b), "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Evaluates real test-call allowlist and live provider env readiness.
 * @return {object} Safe readiness summary without exposing raw secrets/phone.
 */
function getRealTestCallReadiness() {
  const allowlistPhone = getAllowlistedTestNumber();
  const hasOmniKey = Boolean(String(
      process.env.OMNIDIMENSION_API_KEY ||
      process.env.OMNIDIM_API_KEY ||
      "",
  ).trim());
  const hasOmniAgent = Boolean(String(
      process.env.OMNIDIMENSION_AGENT_ID ||
      process.env.OMNIDIM_AGENT_ID ||
      "",
  ).trim());
  const missOmni = [];
  if (!hasOmniKey) missOmni.push("OMNIDIMENSION_API_KEY");
  if (!hasOmniAgent) missOmni.push("OMNIDIMENSION_AGENT_ID");

  const exotelKeys = [
    "EXOTEL_ACCOUNT_SID",
    "EXOTEL_API_KEY",
    "EXOTEL_API_TOKEN",
    "EXOTEL_EXOPHONE",
    "EXOTEL_VOICEBOT_APP_ID",
  ];
  const twilioKeys = [
    "TWILIO_ACCOUNT_SID",
    "TWILIO_AUTH_TOKEN",
    "TWILIO_PHONE_NUMBER",
  ];
  const missExo = exotelKeys.filter(
      (k) => !String(process.env[k] || "").trim());
  const missTw = twilioKeys.filter(
      (k) => !String(process.env[k] || "").trim());
  const pref = String(process.env.PARTBRIDGE_REAL_TEST_PROVIDER || "")
      .trim().toLowerCase();

  let providerName = null;
  let providerReady = false;
  const missingRequirements = [];

  if (pref === "omnidimension") {
    providerReady = missOmni.length === 0;
    providerName = providerReady ? "omnidimension" : null;
    if (!providerReady) {
      missingRequirements.push(
          `OmniDimension credentials missing: ${missOmni.join(", ")}`);
    }
  } else if (pref === "exotel") {
    providerReady = missExo.length === 0;
    providerName = providerReady ? "exotel" : null;
    if (!providerReady) {
      missingRequirements.push(
          `Exotel credentials/number missing: ${missExo.join(", ")}`);
    }
  } else if (pref === "twilio") {
    providerReady = missTw.length === 0;
    providerName = providerReady ? "twilio" : null;
    if (!providerReady) {
      missingRequirements.push(
          `Twilio credentials/number missing: ${missTw.join(", ")}`);
    }
  } else if (missOmni.length === 0) {
    providerName = "omnidimension";
    providerReady = true;
  } else if (missExo.length === 0) {
    providerName = "exotel";
    providerReady = true;
  } else if (missTw.length === 0) {
    providerName = "twilio";
    providerReady = true;
  } else {
    missingRequirements.push(
        "Live provider credentials missing (OmniDimension requires " +
        `${missOmni.join(", ")}; Exotel requires ${missExo.join(", ")}; ` +
        `Twilio requires ${missTw.join(", ")}).`,
    );
  }

  if (!allowlistPhone) {
    missingRequirements.push(
        "Backend env TEST_CALL_ALLOWLIST_NUMBER is not configured.");
  }

  return {
    allowlistPhone,
    allowlistConfigured: Boolean(allowlistPhone),
    maskedAllowlistPhone: allowlistPhone ?
      maskPhone(allowlistPhone) : "Not configured",
    providerReady,
    providerName,
    omniDimensionReady: missOmni.length === 0,
    missingRequirements,
  };
}

/**
 * Normalizes whitespace/dashes and validates strict E.164 phone format.
 * @param {unknown} raw Raw phone input.
 * @return {string} Clean E.164 phone string.
 */
function normalizeAndValidatePhone(raw) {
  if (typeof raw !== "string") {
    throw new HttpsError(
        "invalid-argument", "A valid phone number is required.");
  }
  let cleaned = raw.trim().replace(/[\s()-]/g, "");
  if (/^[6-9]\d{9}$/.test(cleaned)) {
    cleaned = `+91${cleaned}`;
  }
  return validatePhone(cleaned);
}

/**
 * Verifies backend secret so browser clients cannot pull raw phone numbers.
 * @param {object} request Firebase callable request.
 * @return {void}
 */
function assertInternalTelephonyCaller(request) {
  const isEmulator = process.env.FUNCTIONS_EMULATOR === "true";
  const expected = process.env.PARTBRIDGE_TELEPHONY_INTERNAL_KEY ||
    (isEmulator ? "local-emulator-telephony-bridge-key" : "");
  const headers = (request.rawRequest && request.rawRequest.headers) || {};
  const provided = String(headers["x-partbridge-internal-key"] || "");
  if (!expected || !provided) {
    throw new HttpsError(
        "permission-denied",
        "Direct client access to telephony dispatch data is not permitted.",
    );
  }
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(provided, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new HttpsError(
        "permission-denied",
        "Invalid telephony dispatch authorization.",
    );
  }
}

/**
 * Reads supplier-scoped call document reference after trusted ID resolution.
 * @param {string} supplierUid Verified supplier UID.
 * @param {string} callId Call ID.
 * @return {FirebaseFirestore.DocumentReference} Document reference.
 */
function supplierCallDoc(supplierUid, callId) {
  return db.collection("tenants").doc(supplierUid)
      .collection("calls").doc(callId);
}

/**
 * Checks whether a supplier profile has active explicit opt-in consent & phone.
 * @param {object|null} supplier Supplier user profile.
 * @return {object} Eligibility flag, phone, and optional reason.
 */
function evaluateSupplierCallEligibility(supplier) {
  if (!supplier) {
    return {
      eligible: false,
      phone: null,
      issueCode: "supplier_unavailable",
      reason: "Supplier account is unavailable.",
      actionRequired: "Select an active verified supplier listing.",
    };
  }
  const consent = supplier.aiCallConsent;
  const optedIn = Boolean(consent && consent.optedIn === true);
  let cleanPhone = null;
  try {
    cleanPhone = normalizeAndValidatePhone(supplier.phone);
  } catch (err) {
    cleanPhone = null;
  }

  if (!optedIn && !cleanPhone) {
    return {
      eligible: false,
      phone: null,
      issueCode: "missing_opt_in_and_phone",
      reason:
        "Supplier has not opted in to AI voice calls and has not verified " +
        "an E.164 phone number (+country code).",
      actionRequired:
        "Supplier must verify an E.164 phone number and enable AI Voice Call " +
        "Consent in Supplier Dashboard or Settings.",
    };
  }
  if (!optedIn) {
    return {
      eligible: false,
      phone: null,
      issueCode: "missing_opt_in",
      reason: "Supplier has not opted in to AI voice calls.",
      actionRequired:
        "Supplier must explicitly opt in under Supplier Dashboard or " +
        "Settings -> AI Voice Call Consent.",
    };
  }
  if (!cleanPhone) {
    return {
      eligible: false,
      phone: null,
      issueCode: "invalid_phone",
      reason: "Supplier phone number is not in verified E.164 format.",
      actionRequired:
        "Supplier must save a valid E.164 phone number (e.g. +919876543210) " +
        "in Settings.",
    };
  }
  return {
    eligible: true,
    phone: cleanPhone,
    issueCode: "eligible",
    reason: null,
    actionRequired: null,
  };
}

/**
 * Best-effort audit denial helper.
 * @param {object} user Trusted user context.
 * @param {string} resourceType Resource category.
 * @param {string|undefined} resourceId Optional ID.
 * @return {void}
 */
function auditDenied(user, resourceType, resourceId) {
  writeAuditLog(user, {
    action: "account.access_denied",
    resourceType,
    resourceId: typeof resourceId === "string" ? resourceId : undefined,
    outcome: "denied",
  }).catch(() => {});
}

/**
 * Wraps unexpected errors safely without leaking internal state.
 * @param {string} label Operation label.
 * @param {Function} fn Async handler.
 * @return {Promise<*>} Result.
 */
async function safely(label, fn) {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    console.error(`${label} failed:`, error);
    throw new HttpsError("internal", "Unable to complete telephony request.");
  }
}

exports.getSupplierCallConsent = onCall(OPTIONS, async (request) => {
  const user = await requirePermission(request, "calls:consent");
  await consumeRateLimit(user, "record_list");
  const consent = user.profile.aiCallConsent || {};
  let validPhone = false;
  let maskedPhone = "Unverified";
  try {
    const clean = normalizeAndValidatePhone(user.profile.phone);
    validPhone = true;
    maskedPhone = maskPhone(clean);
  } catch (err) {
    validPhone = false;
  }
  return {
    success: true,
    consent: {
      optedIn: consent.optedIn === true,
      preferredLanguage: consent.preferredLanguage ||
        user.profile.preferredLanguage || "mr-IN",
      recordingConsent: consent.recordingConsent === true,
      policyVersion: consent.policyVersion || POLICY_VERSION,
      optedInAtMs: consent.optedInAtMs || null,
      withdrawnAtMs: consent.withdrawnAtMs || null,
      validPhone,
      maskedPhone,
      ownPhone: user.profile.phone || "",
    },
  };
});

exports.updateSupplierCallConsent = onCall(OPTIONS, async (request) => {
  const user = await requirePermission(request, "calls:consent");
  const data = request.data || {};
  validateRequestSize(data, 2000);
  validateObject(data, [
    "optedIn",
    "preferredLanguage",
    "policyVersion",
    "recordingConsent",
    "phone",
  ]);
  if (typeof data.optedIn !== "boolean") {
    throw new HttpsError("invalid-argument", "optedIn must be boolean.");
  }
  const policyVersion = requiredString(
      data.policyVersion, "policyVersion", 40);
  if (policyVersion !== POLICY_VERSION) {
    throw new HttpsError(
        "invalid-argument", "Unsupported call policy version.");
  }
  const preferredLanguage = data.preferredLanguage === undefined ? "mr-IN" :
    validateEnum(data.preferredLanguage, CALL_LANGUAGES, "preferredLanguage");
  const recordingConsent = data.recordingConsent === true;

  let cleanPhone = null;
  if (data.phone !== undefined) {
    cleanPhone = normalizeAndValidatePhone(data.phone);
  } else if (data.optedIn) {
    cleanPhone = normalizeAndValidatePhone(user.profile.phone);
  }
  await consumeRateLimit(user, "call_consent");

  return safely("updateSupplierCallConsent", async () => {
    const userRef = db.collection("users").doc(user.uid);
    const nowMs = Date.now();
    const consentDoc = {
      optedIn: data.optedIn,
      preferredLanguage,
      recordingConsent,
      policyVersion,
      source: "supplier_settings_ui",
      verifiedPhone: cleanPhone !== null,
      updatedAtMs: nowMs,
    };
    if (data.optedIn) {
      consentDoc.optedInAtMs = nowMs;
      consentDoc.withdrawnAtMs = null;
    } else {
      consentDoc.withdrawnAtMs = nowMs;
    }
    const updatePayload = {
      aiCallConsent: consentDoc,
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (cleanPhone !== null) updatePayload.phone = cleanPhone;

    await userRef.update(updatePayload);
    await writeAuditLog(user, {
      action: "call.consent_updated",
      resourceType: "supplier_consent",
      resourceId: user.uid,
      outcome: "success",
    }).catch(() => {});

    return {
      success: true,
      consent: {
        optedIn: data.optedIn,
        preferredLanguage,
        recordingConsent,
        policyVersion,
        optedInAtMs: consentDoc.optedInAtMs || null,
        withdrawnAtMs: consentDoc.withdrawnAtMs || null,
        maskedPhone: cleanPhone ? maskPhone(cleanPhone) : maskPhone(
            user.profile.phone || ""),
      },
    };
  });
});

exports.prepareBuyerCallBatch = onCall(OPTIONS, async (request) => {
  const user = await requirePermission(request, "calls:approve");
  if (user.role !== "buyer") {
    auditDenied(user, "call_prepare", undefined);
    throw new HttpsError("permission-denied", "Only buyers can prepare calls.");
  }
  const data = request.data || {};
  validateRequestSize(data, 2000);
  validateObject(data, ["listingIds"]);
  if (!Array.isArray(data.listingIds) || data.listingIds.length < 1 ||
      data.listingIds.length > 5) {
    throw new HttpsError("invalid-argument", "Select 1 to 5 listings.");
  }
  const listingIds = [...new Set(data.listingIds.map(
      (id) => requireHexId(id, "listingId")))];
  await consumeRateLimit(user, "call_prepare");

  return safely("prepareBuyerCallBatch", async () => {
    const providerMode = process.env.TELEPHONY_PROVIDER || "mock_demo";
    const isDemo = providerMode === "mock_demo";
    const readiness = getRealTestCallReadiness();
    const snaps = await Promise.all(
        listingIds.map((id) => db.collection(LISTINGS).doc(id).get()));
    const suppliers = [];
    for (let i = 0; i < snaps.length; i++) {
      const listing = snaps[i].exists ? snaps[i].data() : null;
      if (!listing || listing.status !== "approved" ||
          listing.supplierUid === user.uid) {
        suppliers.push({
          listingId: listingIds[i],
          supplierCompanyName: "Unavailable listing",
          location: "",
          productName: "",
          partNumber: "",
          brand: "",
          aiCallEligible: false,
          matchesTestAllowlist: false,
          maskedPhone: "Not available",
          ineligibleReason: "Listing is unavailable for calling.",
          preferredLanguage: "en-IN",
          recordingConsent: false,
        });
        continue;
      }
      const supplier = await loadActiveSupplier(listing.supplierUid);
      const check = evaluateSupplierCallEligibility(supplier);
      const consent = (supplier && supplier.aiCallConsent) || {};
      const matchesTestAllowlist = Boolean(
          check.eligible &&
          readiness.allowlistPhone &&
          phonesMatchConstantTime(check.phone, readiness.allowlistPhone),
      );
      suppliers.push({
        listingId: listingIds[i],
        supplierCompanyName: listing.supplierCompanyName ||
          (supplier && supplier.companyName) || "Verified Supplier",
        location: listing.location || "",
        productName: listing.productName || "",
        partNumber: listing.partNumber || "",
        brand: listing.brand || "",
        aiCallEligible: check.eligible,
        matchesTestAllowlist,
        maskedPhone: check.eligible ? maskPhone(check.phone) : "Not shared",
        ineligibleReason: check.reason,
        issueCode: check.issueCode || null,
        actionRequired: check.actionRequired || null,
        preferredLanguage: consent.preferredLanguage ||
          (supplier && supplier.preferredLanguage) || "mr-IN",
        recordingConsent: consent.recordingConsent === true,
      });
    }
    return {
      success: true,
      mode: providerMode,
      isDemoMode: isDemo,
      estimatedCostPerMinInr: isDemo ? 0 : 1.0,
      policyNotice:
        "Calls identify PARTBRIDGE AI, state buyer enquiry purpose, and " +
        "collect advisory info only. Summaries are NOT confirmed quotations.",
      realTestCall: {
        allowlistConfigured: readiness.allowlistConfigured,
        maskedAllowlistPhone: readiness.maskedAllowlistPhone,
        providerReady: readiness.providerReady,
        providerName: readiness.providerName,
        missingRequirements: readiness.missingRequirements,
      },
      suppliers,
    };
  });
});

exports.authorizeBuyerCallBatch = onCall(OPTIONS, async (request) => {
  const user = await requirePermission(request, "calls:approve");
  if (user.role !== "buyer") {
    auditDenied(user, "call_authorize", undefined);
    throw new HttpsError(
        "permission-denied", "Only buyers can authorize supplier calls.");
  }
  const data = request.data || {};
  validateRequestSize(data, 6000);
  validateObject(data, [
    "idempotencyKey",
    "listingIds",
    "quantity",
    "machineModel",
    "partNumber",
    "brand",
    "callPurpose",
    "language",
    "maxConcurrentCalls",
    "buyerConfirmation",
    "recordingNoticeAcknowledged",
    "callMode",
    "testCallConfirmation",
    "practiceSimulationConfirmed",
    "enquiryId",
    "productId",
    "productDescription",
    "specifications",
    "deliveryLocation",
    "requiredByDate",
  ]);
  if (data.buyerConfirmation !== true ||
      data.recordingNoticeAcknowledged !== true) {
    throw new HttpsError(
        "failed-precondition",
        "Explicit buyer authorization and disclosure acknowledgment required.",
    );
  }
  const callMode = data.callMode === undefined ? "mock_demo" :
    validateEnum(data.callMode, CALL_MODES, "callMode");
  const practiceSimulationConfirmed =
    data.practiceSimulationConfirmed === true;
  if (callMode === "real_test" && practiceSimulationConfirmed) {
    throw new HttpsError(
        "invalid-argument",
        "Practice simulation mode cannot bypass consent on real calls.",
    );
  }
  const key = requiredString(data.idempotencyKey, "idempotencyKey", 128);
  if (!Array.isArray(data.listingIds) || data.listingIds.length < 1 ||
      data.listingIds.length > 5) {
    throw new HttpsError("invalid-argument", "Choose 1 to 5 suppliers.");
  }
  const listingIds = [...new Set(data.listingIds.map(
      (id) => requireHexId(id, "listingId")))].sort();
  if (callMode === "real_test") {
    const allowMultiReal =
      process.env.ALLOW_MULTI_SUPPLIER_REAL_CALLS === "true";
    const invalidRealCount = allowMultiReal ?
      (listingIds.length < 1 || listingIds.length > 5) :
      listingIds.length !== 1;
    if (invalidRealCount) {
      throw new HttpsError(
          "invalid-argument",
          "Real test calls allow only 1 supplier; real batch calls blocked.",
      );
    }
    if (data.maxConcurrentCalls !== undefined &&
        data.maxConcurrentCalls !== 1) {
      throw new HttpsError(
          "invalid-argument",
          "Real test calls cannot use batch concurrency > 1.",
      );
    }
    if (data.testCallConfirmation !== true) {
      throw new HttpsError(
          "failed-precondition",
          "Explicit TEST CALL confirmation is required before a real call.",
      );
    }
  }
  const quantity = intInRange(data.quantity, "quantity", 1, 1000000);
  const machineModel = optionalString(
      data.machineModel, "machineModel", 80) || "";
  const partNumber = optionalString(data.partNumber, "partNumber", 80) || "";
  const brand = optionalString(data.brand, "brand", 80) || "";
  const callPurpose = requiredString(data.callPurpose, "callPurpose", 500);
  const enquiryId = optionalString(data.enquiryId, "enquiryId", 128) || "";
  const productId = optionalString(data.productId, "productId", 128) || "";
  const productDescription = optionalString(
      data.productDescription, "productDescription", 1000) || "";
  const specifications = optionalString(
      data.specifications, "specifications", 1000) || "";
  const deliveryLocation = optionalString(
      data.deliveryLocation, "deliveryLocation", 300) || "";
  const requiredByDate = optionalString(
      data.requiredByDate, "requiredByDate", 32) || "";
  const language = data.language === undefined ? "mr-IN" :
    validateEnum(data.language, CALL_LANGUAGES, "language");
  const maxConcurrentCalls = callMode === "real_test" ? 1 :
    (data.maxConcurrentCalls === undefined ? 2 :
      intInRange(data.maxConcurrentCalls, "maxConcurrentCalls", 1, 3));

  await consumeRateLimit(user, "supplier_call");

  const payload = {
    listingIds,
    quantity,
    machineModel,
    partNumber,
    brand,
    callPurpose,
    language,
    maxConcurrentCalls,
    callMode,
  };

  return withIdempotency(user, "supplier_call", key, payload, async () => {
    const readiness = callMode === "real_test" ?
      getRealTestCallReadiness() : null;
    if (callMode === "real_test" && !readiness.allowlistConfigured) {
      throw new HttpsError(
          "failed-precondition",
          "Real test-call allowlist number is not configured on backend.",
      );
    }

    const snaps = await Promise.all(
        listingIds.map((id) => db.collection(LISTINGS).doc(id).get()));
    const targets = [];
    const seenSuppliers = new Set();
    const oneHourAgoMs = Date.now() - 60 * 60 * 1000;
    const allowSimulatedWithoutConsent =
      callMode === "mock_demo" && practiceSimulationConfirmed;

    for (let i = 0; i < snaps.length; i++) {
      const listing = snaps[i].exists ? snaps[i].data() : null;
      const supplier = listing && listing.status === "approved" ?
        await loadActiveSupplier(listing.supplierUid) : null;
      const check = evaluateSupplierCallEligibility(supplier);
      if (!supplier || listing.supplierUid === user.uid) {
        throw new HttpsError(
            "failed-precondition",
            "Selected supplier listing is unavailable.",
        );
      }
      if (!check.eligible && !allowSimulatedWithoutConsent) {
        throw new HttpsError(
            "failed-precondition",
            check.reason || "A selected supplier is not eligible for AI calls.",
        );
      }
      if (callMode === "real_test" && !phonesMatchConstantTime(
          check.phone, readiness.allowlistPhone)) {
        auditDenied(user, "real_test_call_destination", listingIds[i]);
        throw new HttpsError(
            "permission-denied",
            "Destination rejected: real test calls only allow the single " +
            "backend-configured test number.",
        );
      }
      if (seenSuppliers.has(listing.supplierUid)) {
        throw new HttpsError(
            "invalid-argument",
            "Duplicate supplier selected in the same call batch.",
        );
      }
      seenSuppliers.add(listing.supplierUid);

      // Enforce per-supplier hourly limit (max 3 AI calls per hour)
      const recentCallsSnap = await db.collection("tenants")
          .doc(listing.supplierUid).collection("calls")
          .orderBy("createdAtMs", "desc").limit(10).get();
      const recentCount = recentCallsSnap.docs
          .map((d) => d.data())
          .filter((c) => (c.createdAtMs || 0) >= oneHourAgoMs).length;
      if (recentCount >= 3 && !allowSimulatedWithoutConsent) {
        throw new HttpsError(
            "resource-exhausted",
            `Supplier ${supplier.companyName} reached hourly call limit.`,
        );
      }

      const simulatedWithoutConsent = !check.eligible &&
        allowSimulatedWithoutConsent;
      targets.push({
        listingId: listingIds[i],
        listing,
        supplier,
        simulatedWithoutConsent,
        consentStatus: check.eligible ?
          "opted_in" : "not_opted_in_simulation_only",
        maskedPhone: check.eligible ?
          maskPhone(check.phone) : "Simulated (No real phone used)",
      });
    }

    if (callMode === "real_test" &&
        (!readiness.providerReady || !readiness.providerName)) {
      throw new HttpsError(
          "failed-precondition",
          "Real calling is disabled until live telephony provider " +
          "credentials and number setup are configured: " +
          readiness.missingRequirements.join(" "),
      );
    }

    const batchId = deterministicId(user.uid, "callbatch", key);
    const batchRef = getTenantCollection(user, "call_batches").doc(batchId);
    const providerMode = callMode === "real_test" ?
      readiness.providerName : "mock_demo";
    const isDemoMode = callMode !== "real_test";
    const nowMs = Date.now();
    const createdCalls = [];

    await db.runTransaction(async (tx) => {
      const existing = await tx.get(batchRef);
      if (existing.exists) return;

      tx.create(batchRef, {
        batchId,
        buyerUid: user.uid,
        tenantId: user.tenantId,
        buyerCompanyName: user.profile.companyName,
        mode: providerMode,
        callMode,
        isDemoMode,
        practiceSimulationConfirmed: allowSimulatedWithoutConsent,
        language,
        maxConcurrentCalls,
        quantity,
        machineModel,
        partNumber,
        brand,
        enquiryId,
        productId,
        productDescription,
        specifications,
        deliveryLocation,
        requiredByDate,
        callPurpose,
        authorizedAtMs: nowMs,
        status: "authorized",
        totalCalls: targets.length,
        completedCalls: 0,
        createdAtMs: nowMs,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      const auditBatch = getTenantCollection(user, "audit_logs").doc();
      tx.create(auditBatch.ref || auditBatch, {
        actorUid: user.uid,
        actorRole: "buyer",
        tenantId: user.tenantId,
        action: "call.approved",
        resourceType: "call_batch",
        resourceId: batchId,
        outcome: "success",
        createdAt: FieldValue.serverTimestamp(),
      });

      targets.forEach((t) => {
        const callId = deterministicId(
            batchId, t.listingId, t.listing.supplierUid);
        const sessionId = deterministicId(batchId, callId, "session");
        const buyerCallRef = getTenantCollection(user, "calls").doc(callId);
        const supCallRef = supplierCallDoc(t.listing.supplierUid, callId);
        const indexRef = db.collection(CALL_INDEX_COLLECTION).doc(callId);

        const common = {
          callId,
          batchId,
          sessionId,
          listingId: t.listingId,
          itemId: t.listing.itemId || "",
          buyerUid: user.uid,
          supplierUid: t.listing.supplierUid,
          productName: t.listing.productName || "",
          partNumber: partNumber || t.listing.partNumber || "",
          brand: brand || t.listing.brand || "",
          machineModel,
          enquiryId,
          productId: productId || t.listing.itemId || t.listingId,
          productDescription,
          specifications,
          deliveryLocation,
          requiredByDate,
          quantity,
          callPurpose,
          language,
          mode: providerMode,
          callMode,
          isDemoMode,
          simulatedWithoutConsent: Boolean(t.simulatedWithoutConsent),
          consentStatus: t.consentStatus || "opted_in",
          status: "queued",
          durationSeconds: 0,
          attempts: 0,
          providerCallId: "",
          informationSource: "phone_call_unconfirmed",
          extracted: null,
          transcriptAvailable: false,
          recordingEnabled: false,
          createdAtMs: nowMs,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        };

        tx.create(buyerCallRef, Object.assign({}, common, {
          supplierCompanyName: t.supplier.companyName,
          maskedPhone: t.maskedPhone,
        }));
        tx.create(supCallRef, Object.assign({}, common, {
          buyerCompanyName: user.profile.companyName,
        }));
        tx.create(indexRef, {
          callId,
          batchId,
          sessionId,
          buyerUid: user.uid,
          buyerTenantId: user.tenantId,
          supplierUid: t.listing.supplierUid,
          supplierCompanyName: t.supplier.companyName,
          maskedPhone: t.maskedPhone,
          productName: common.productName,
          partNumber: common.partNumber,
          brand: common.brand,
          machineModel,
          quantity,
          callPurpose,
          language,
          mode: providerMode,
          callMode,
          isDemoMode,
          simulatedWithoutConsent: Boolean(t.simulatedWithoutConsent),
          consentStatus: t.consentStatus || "opted_in",
          status: "queued",
          providerCallId: "",
          createdAtMs: nowMs,
          updatedAtMs: nowMs,
        });

        createdCalls.push({
          callId,
          batchId,
          sessionId,
          listingId: t.listingId,
          supplierCompanyName: t.supplier.companyName,
          maskedPhone: t.maskedPhone,
          productName: common.productName,
          partNumber: common.partNumber,
          status: "queued",
          mode: providerMode,
          callMode,
          isDemoMode,
          simulatedWithoutConsent: Boolean(t.simulatedWithoutConsent),
          consentStatus: t.consentStatus || "opted_in",
        });
      });
    });

    return {
      success: true,
      batchId,
      mode: providerMode,
      callMode,
      isDemoMode,
      maxConcurrentCalls,
      calls: createdCalls,
    };
  });
});

exports.getAuthorizedCallDispatchTargets = onCall(OPTIONS, async (request) => {
  const user = await requirePermission(request, "calls:approve");
  if (user.role !== "buyer") {
    auditDenied(user, "call_dispatch", undefined);
    throw new HttpsError(
        "permission-denied", "Only buyers can run call batches.");
  }
  assertInternalTelephonyCaller(request);

  const data = request.data || {};
  validateRequestSize(data, 1000);
  validateObject(data, ["batchId"]);
  const batchId = requireHexId(data.batchId, "batchId");

  return safely("getAuthorizedCallDispatchTargets", async () => {
    const batchRef = getTenantCollection(user, "call_batches").doc(batchId);
    const batchSnap = await batchRef.get();
    if (!batchSnap.exists || batchSnap.data().buyerUid !== user.uid) {
      auditDenied(user, "call_batch", batchId);
      throw new HttpsError("not-found", "Authorized call batch not found.");
    }
    const batch = batchSnap.data();
    const callMode = batch.callMode ||
      (batch.isDemoMode === false ? "real_test" : "mock_demo");
    const readiness = callMode === "real_test" ?
      getRealTestCallReadiness() : null;
    const callsSnap = await getTenantCollection(user, "calls")
        .orderBy("createdAtMs", "asc").limit(50).get();
    const batchCalls = callsSnap.docs
        .map((d) => d.data())
        .filter((c) => c.batchId === batchId);

    const targets = [];
    const allowSimNoConsent =
      callMode === "mock_demo" && batch.practiceSimulationConfirmed === true;
    for (const c of batchCalls) {
      if (TERMINAL_STATUSES.includes(c.status)) continue;
      const supplier = await loadActiveSupplier(c.supplierUid);
      const check = evaluateSupplierCallEligibility(supplier);
      if (!check.eligible &&
          !(allowSimNoConsent && c.simulatedWithoutConsent)) {
        await recordFailureStatus(user.uid, c.supplierUid, c.callId,
            "failed", check.reason || "Supplier no longer eligible.");
        continue;
      }
      if (callMode === "real_test" && !phonesMatchConstantTime(
          check.phone, readiness.allowlistPhone)) {
        await recordFailureStatus(user.uid, c.supplierUid, c.callId,
            "failed", "Destination is not on the backend test allowlist.");
        continue;
      }
      const consent = (supplier && supplier.aiCallConsent) || {};
      const simOnly = !check.eligible && allowSimNoConsent;
      targets.push({
        callId: c.callId,
        batchId,
        sessionId: c.sessionId || deterministicId(batchId, c.callId, "session"),
        listingId: c.listingId,
        supplierUid: c.supplierUid,
        toPhone: check.eligible ? check.phone : "+910000000000",
        maskedPhone: check.eligible ?
          maskPhone(check.phone) : "Simulated (No real phone used)",
        simulatedWithoutConsent: simOnly,
        supplierCompanyName: c.supplierCompanyName,
        productName: c.productName,
        partNumber: c.partNumber,
        brand: c.brand || "",
        machineModel: c.machineModel || "",
        quantity: c.quantity,
        callPurpose: c.callPurpose,
        language: batch.language || consent.preferredLanguage || "en-IN",
        recordingConsent: consent.recordingConsent === true,
        buyerUid: user.uid,
        buyerName: user.profile.name || "",
        buyerCompanyName: user.profile.companyName || "",
        buyerEmail: user.profile.email || "",
        buyerPhone: user.profile.phone || "",
        buyerLocation: (user.profile.deliveryAddress &&
          user.profile.deliveryAddress.formattedAddress) ||
          user.profile.location || "",
        productId: c.productId || batch.productId || "",
        enquiryId: c.enquiryId || batch.enquiryId || "",
        productDescription: c.productDescription ||
          batch.productDescription || "",
        specifications: c.specifications || batch.specifications || "",
        deliveryLocation: c.deliveryLocation || batch.deliveryLocation || "",
        requiredByDate: c.requiredByDate || batch.requiredByDate || "",
      });
    }
    const allowMultiTargets =
      process.env.ALLOW_MULTI_SUPPLIER_REAL_CALLS === "true";
    const maxRealTargets = allowMultiTargets ? 5 : 1;
    if (callMode === "real_test" && targets.length > maxRealTargets) {
      throw new HttpsError(
          "failed-precondition",
          "Real test calls permit only 1 destination.",
      );
    }
    return {
      success: true,
      batchId,
      language: batch.language || "en-IN",
      maxConcurrentCalls: callMode === "real_test" ?
        1 : (batch.maxConcurrentCalls || 2),
      mode: batch.mode || "mock_demo",
      callMode,
      liveProvider: callMode === "real_test" ? (batch.mode || null) : null,
      targets,
    };
  });
});

/**
 * Marks a single call failed if supplier consent vanished before dialing.
 * @param {string} buyerUid Buyer UID.
 * @param {string} supplierUid Supplier UID.
 * @param {string} callId Call ID.
 * @param {string} status Status.
 * @param {string} summary Failure reason.
 * @return {Promise<void>}
 */
async function recordFailureStatus(
    buyerUid, supplierUid, callId, status, summary) {
  const bRef = db.collection("tenants").doc(buyerUid)
      .collection("calls").doc(callId);
  const sRef = supplierCallDoc(supplierUid, callId);
  const patch = {
    status,
    callSummary: summary,
    updatedAt: FieldValue.serverTimestamp(),
  };
  await Promise.all([bRef.update(patch), sRef.update(patch)]);
}

/**
 * Sanitizes advisory call extraction data strictly as unconfirmed metadata.
 * @param {unknown} rawExtracted Client or backend extraction object.
 * @return {object|null} Validated extraction object or null.
 */
function sanitizeExtractedCallData(rawExtracted) {
  return sanitizeExtendedExtractedData(rawExtracted);
}

/**
 * Applies a monotonic, consent-enforced call update inside a transaction.
 * @param {FirebaseFirestore.Transaction} tx Firestore transaction.
 * @param {object} ctx Target document references and actor metadata.
 * @param {object} input Validated call status update fields.
 * @return {Promise<object>} Resulting status and duplicate flag.
 */
async function applyCallUpdateTx(tx, ctx, input) {
  const [cSnap, bSnap] = await Promise.all([
    tx.get(ctx.bCallRef), tx.get(ctx.batchRef),
  ]);
  if (!cSnap.exists || !bSnap.exists ||
      cSnap.data().batchId !== ctx.batchId ||
      cSnap.data().buyerUid !== ctx.buyerUid) {
    throw new HttpsError("not-found", "Call record not found.");
  }

  let dedupRef = null;
  if (input.eventId && input.providerName) {
    const dedupKey = crypto
        .createHash("sha256")
        .update(`${input.providerName}:${input.eventId}`)
        .digest("hex");
    dedupRef = db.collection(WEBHOOK_DEDUP_COLLECTION).doc(dedupKey);
    const dedupSnap = await tx.get(dedupRef);
    if (dedupSnap.exists) {
      return {duplicate: true, status: cSnap.data().status};
    }
  }

  const existing = cSnap.data();
  if (existing.status === "cancelled" && input.status !== "cancelled") {
    return {duplicate: false, status: existing.status};
  }
  if (TERMINAL_STATUSES.includes(existing.status) &&
      !TERMINAL_STATUSES.includes(input.status)) {
    return {duplicate: false, status: existing.status};
  }

  const sCallRef = supplierCallDoc(existing.supplierUid, ctx.callId);
  const indexRef = db.collection(CALL_INDEX_COLLECTION).doc(ctx.callId);
  const sUserRef = db.collection("users").doc(existing.supplierUid);
  const hasOrderLink = Boolean(
      existing.parentBuyerOrderId && existing.supplierOrderId,
  );
  const bOrderRef = hasOrderLink ?
    tenantDoc(existing.buyerUid, "orders", existing.parentBuyerOrderId) :
    null;
  const sOrderRef = hasOrderLink ?
    tenantDoc(existing.supplierUid, "orders", existing.supplierOrderId) :
    null;
  const [sUserSnap, bOrderSnap, sOrderSnap] = await Promise.all([
    tx.get(sUserRef),
    bOrderRef ? tx.get(bOrderRef) : Promise.resolve(null),
    sOrderRef ? tx.get(sOrderRef) : Promise.resolve(null),
  ]);

  const consentAllowed = Boolean(
      sUserSnap.exists &&
      sUserSnap.data().aiCallConsent &&
      sUserSnap.data().aiCallConsent.recordingConsent === true,
  );

  const finalTranscript = consentAllowed ?
    (input.transcript !== undefined ? input.transcript :
      (existing.transcript || null)) :
    null;
  const nowMs = Date.now();
  const processingStatus = deriveProcessingStatus(input.status);
  const errorStatuses = ["failed", "no_answer", "busy", "rejected"];
  const nextErrorStatus = errorStatuses.includes(input.status) ?
    (input.callSummary || input.status) :
    (["connected", "completed", "cancelled"].includes(input.status) ?
      "" : (existing.errorStatus || ""));
  const initiatedAtMs = existing.initiatedAtMs ||
    (["initiating", "ringing", "connected"].includes(input.status) ||
      TERMINAL_STATUSES.includes(input.status) ? nowMs : null);
  const completedAtMs = TERMINAL_STATUSES.includes(input.status) ?
    (existing.completedAtMs || nowMs) : (existing.completedAtMs || null);
  const finalSummary = input.callSummary || existing.callSummary || "";
  const finalExtracted = input.extracted !== null ?
    input.extracted : (existing.extracted || null);
  const finalAttempts = input.attempts > 0 ?
    input.attempts : (existing.attempts || 0);
  const finalDuration = input.durationSeconds > 0 ?
    input.durationSeconds : (existing.durationSeconds || 0);
  const finalSessionId = input.sessionId || existing.sessionId || "";
  const finalAgentRef = existing.agentRef ||
    resolveSafeAgentRef(existing.mode || "mock_demo");

  const update = {
    status: input.status,
    processingStatus,
    errorStatus: nextErrorStatus,
    durationSeconds: finalDuration,
    attempts: finalAttempts,
    providerCallId: input.providerCallId || existing.providerCallId || "",
    callSummary: finalSummary,
    extracted: finalExtracted,
    transcript: finalTranscript,
    transcriptAvailable: Boolean(consentAllowed && finalTranscript),
    informationSource: "phone_call_unconfirmed",
    optOutRequested: Boolean(
        input.optOutRequested || existing.optOutRequested),
    initiatedAtMs,
    completedAtMs,
    agentRef: finalAgentRef,
    updatedAt: FieldValue.serverTimestamp(),
  };
  if (input.sessionId) {
    update.sessionId = input.sessionId;
  }

  tx.update(ctx.bCallRef, update);
  tx.update(sCallRef, update);
  if (ctx.indexExists) {
    tx.update(indexRef, {
      status: input.status,
      processingStatus,
      errorStatus: nextErrorStatus,
      providerCallId: update.providerCallId,
      sessionId: finalSessionId,
      updatedAtMs: nowMs,
    });
  }

  if (hasOrderLink) {
    syncOrderCallStateTx(tx, {
      bOrderRef,
      bOrderSnap,
      sOrderRef,
      sOrderSnap,
      supplierOrderId: existing.supplierOrderId,
      existingCall: existing,
      status: input.status,
      processingStatus,
      errorStatus: nextErrorStatus,
      attempts: finalAttempts,
      durationSeconds: finalDuration,
      initiatedAtMs,
      completedAtMs,
      callSummary: finalSummary,
      extracted: finalExtracted,
      transcript: finalTranscript,
      transcriptAvailable: Boolean(consentAllowed && finalTranscript),
      sessionId: finalSessionId,
      agentRef: finalAgentRef,
      nowMs,
    });
  }

  if (TERMINAL_STATUSES.includes(input.status)) {
    const vqRef = db.collection("tenants").doc(ctx.buyerTenantId)
        .collection("voice_quotations").doc(ctx.callId);
    const sUser = sUserSnap.exists ? sUserSnap.data() : {};
    const ext = finalExtracted || {};
    const hasPrice = typeof ext.unitPrice === "number" &&
      Number.isFinite(ext.unitPrice);
    const hasResp = input.status === "completed" &&
      (hasPrice || ext.availability !== "unknown" ||
       typeof ext.availableQuantity === "number");
    tx.set(vqRef, {
      quotationId: ctx.callId,
      callId: ctx.callId,
      batchId: ctx.batchId,
      callSessionId: finalSessionId || ctx.batchId,
      buyerUid: existing.buyerUid,
      enquiryId: existing.enquiryId || existing.parentBuyerOrderId || "",
      productId: existing.productId || existing.itemId || existing.listingId ||
        "",
      listingId: existing.listingId || "",
      supplierId: deterministicId(existing.supplierUid, "sup_ref"),
      supplierCompanyName: existing.supplierCompanyName ||
        sUser.companyName || "Verified Supplier",
      supplierContactPerson: sUser.name || "",
      supplierPhone: sUser.phone ? maskPhone(sUser.phone) : "Not shared",
      supplierLocation: (sUser.shopAddress || sUser.location || ""),
      productName: existing.productName || "Spare Part",
      partNumber: existing.partNumber || "",
      modelNumber: existing.machineModel || "",
      brand: existing.brand || "",
      requestedQuantity: existing.quantity || 1,
      callStatus: input.status,
      callDuration: finalDuration,
      availability: ext.availability || "unknown",
      unitPrice: hasPrice ? ext.unitPrice : null,
      currency: ext.currency || "INR",
      availableQuantity: typeof ext.availableQuantity === "number" ?
        ext.availableQuantity : null,
      deliveryTimeDays: typeof ext.deliveryTimeDays === "number" ?
        ext.deliveryTimeDays : null,
      deliveryEstimate: ext.deliveryEstimate || "unknown",
      moq: typeof ext.moq === "number" ? ext.moq : null,
      shippingCost: typeof ext.deliveryCharges === "number" ?
        ext.deliveryCharges : null,
      bulkPricing: ext.bulkPricing || "unknown",
      warranty: ext.warranty || "unknown",
      paymentTerms: ext.paymentTerms || "unknown",
      taxInfo: ext.taxInfo || "unknown",
      supplierRemarks: ext.supplierRemarks || ext.supplierNotes || "",
      callSummary: finalSummary,
      status: hasResp ? "responded" : "no_response",
      informationSource: "ai_voice_call",
      isFormalQuotation: false,
      collectedAtMs: completedAtMs || nowMs,
      updatedAt: FieldValue.serverTimestamp(),
    }, {merge: true});
  }

  if (dedupRef) {
    tx.create(dedupRef, {
      providerName: input.providerName,
      eventId: input.eventId,
      callId: ctx.callId,
      status: input.status,
      createdAtMs: Date.now(),
    });
  }

  if (input.optOutRequested && sUserSnap.exists) {
    const curConsent = sUserSnap.data().aiCallConsent || {};
    tx.update(sUserRef, {
      aiCallConsent: Object.assign({}, curConsent, {
        optedIn: false,
        withdrawnAtMs: Date.now(),
        source: "supplier_call_opt_out",
        policyVersion: POLICY_VERSION,
      }),
      updatedAt: FieldValue.serverTimestamp(),
    });
  }

  if (TERMINAL_STATUSES.includes(input.status) &&
      !TERMINAL_STATUSES.includes(existing.status)) {
    const curCompleted = Number(bSnap.data().completedCalls || 0) + 1;
    const totalCalls = Number(bSnap.data().totalCalls || 1);
    tx.update(ctx.batchRef, {
      completedCalls: curCompleted,
      status: curCompleted >= totalCalls ? "completed" : "in_progress",
      updatedAt: FieldValue.serverTimestamp(),
    });
  }

  if (TERMINAL_STATUSES.includes(input.status)) {
    const action = input.status === "cancelled" ?
      "call.cancelled" : "call.completed";
    const audit = db.collection("tenants").doc(ctx.buyerTenantId)
        .collection("audit_logs").doc();
    tx.create(audit, {
      actorUid: ctx.buyerUid,
      actorRole: "buyer",
      tenantId: ctx.buyerTenantId,
      action,
      resourceType: "call",
      resourceId: ctx.callId,
      outcome: input.status === "failed" ? "failure" : "success",
      createdAt: FieldValue.serverTimestamp(),
    });
  } else if (input.status === "initiating" && existing.status === "queued") {
    const auditInit = db.collection("tenants").doc(ctx.buyerTenantId)
        .collection("audit_logs").doc();
    tx.create(auditInit, {
      actorUid: ctx.buyerUid,
      actorRole: "buyer",
      tenantId: ctx.buyerTenantId,
      action: "call.initiated",
      resourceType: "call",
      resourceId: ctx.callId,
      outcome: "success",
      createdAt: FieldValue.serverTimestamp(),
    });
  }

  return {duplicate: false, status: input.status};
}

exports.recordCallOutcome = onCall(OPTIONS, async (request) => {
  const user = await requirePermission(request, "calls:approve");
  if (user.role !== "buyer") {
    auditDenied(user, "call_outcome", undefined);
    throw new HttpsError("permission-denied", "Unauthorized.");
  }
  assertInternalTelephonyCaller(request);

  const data = request.data || {};
  validateRequestSize(data, 20000);
  validateObject(data, [
    "batchId",
    "callId",
    "status",
    "durationSeconds",
    "attempts",
    "providerCallId",
    "callSummary",
    "transcript",
    "extracted",
    "optOutRequested",
  ]);
  const batchId = requireHexId(data.batchId, "batchId");
  const callId = requireHexId(data.callId, "callId");
  const status = validateEnum(data.status, CALL_STATUSES, "status");
  const durationSeconds = data.durationSeconds === undefined ? 0 :
    intInRange(data.durationSeconds, "durationSeconds", 0, 3600);
  const attempts = data.attempts === undefined ? 1 :
    intInRange(data.attempts, "attempts", 0, 5);
  const providerCallId = optionalString(
      data.providerCallId, "providerCallId", 128) || "";
  const callSummary = optionalString(
      data.callSummary, "callSummary", 2000) || "";
  const transcript = optionalString(
      data.transcript, "transcript", 8000) || null;
  const optOutRequested = data.optOutRequested === true;
  const extracted = sanitizeExtractedCallData(data.extracted);

  return safely("recordCallOutcome", async () => {
    const bCallRef = getTenantCollection(user, "calls").doc(callId);
    const batchRef = getTenantCollection(user, "call_batches").doc(batchId);
    const indexSnap = await db.collection(CALL_INDEX_COLLECTION)
        .doc(callId).get();

    const result = await db.runTransaction(async (tx) => {
      try {
        return await applyCallUpdateTx(tx, {
          bCallRef,
          batchRef,
          batchId,
          callId,
          buyerUid: user.uid,
          buyerTenantId: user.tenantId,
          indexExists: indexSnap.exists,
        }, {
          status,
          durationSeconds,
          attempts,
          providerCallId,
          callSummary,
          transcript,
          extracted,
          optOutRequested,
        });
      } catch (err) {
        if (err instanceof HttpsError && err.code === "not-found") {
          auditDenied(user, "call", callId);
        }
        throw err;
      }
    });

    return {success: true, callId, status: result.status};
  });
});

exports.recordInternalCallUpdate = onCall(INTERNAL_OPTIONS, async (request) => {
  assertInternalTelephonyCaller(request);

  const data = request.data || {};
  validateRequestSize(data, 20000);
  validateObject(data, [
    "callId",
    "batchId",
    "providerCallId",
    "providerName",
    "eventId",
    "sessionId",
    "status",
    "durationSeconds",
    "attempts",
    "callSummary",
    "transcript",
    "extracted",
    "optOutRequested",
  ]);
  const rawCallId = optionalString(data.callId, "callId", 128) || "";
  const providerCallId = optionalString(
      data.providerCallId, "providerCallId", 128) || "";
  if (!rawCallId && !providerCallId) {
    throw new HttpsError(
        "invalid-argument", "callId or providerCallId is required.");
  }
  const status = validateEnum(data.status, CALL_STATUSES, "status");
  const durationSeconds = data.durationSeconds === undefined ? 0 :
    intInRange(data.durationSeconds, "durationSeconds", 0, 3600);
  const attempts = data.attempts === undefined ? 0 :
    intInRange(data.attempts, "attempts", 0, 5);
  const callSummary = optionalString(
      data.callSummary, "callSummary", 2000) || "";
  const transcript = data.transcript === undefined ? undefined :
    (optionalString(data.transcript, "transcript", 8000) || null);
  const optOutRequested = data.optOutRequested === true;
  const providerName = optionalString(
      data.providerName, "providerName", 40) || "";
  const eventId = optionalString(data.eventId, "eventId", 160) || "";
  const sessionId = optionalString(data.sessionId, "sessionId", 128) || "";
  const extracted = sanitizeExtractedCallData(data.extracted);

  return safely("recordInternalCallUpdate", async () => {
    let idxData = null;
    if (rawCallId) {
      const callId = requireHexId(rawCallId, "callId");
      const snap = await db.collection(CALL_INDEX_COLLECTION).doc(callId).get();
      if (snap.exists) idxData = snap.data();
    }
    if (!idxData && providerCallId) {
      const qSnap = await db.collection(CALL_INDEX_COLLECTION)
          .where("providerCallId", "==", providerCallId).limit(1).get();
      if (!qSnap.empty) idxData = qSnap.docs[0].data();
    }
    if (!idxData) {
      throw new HttpsError("not-found", "Call index record not found.");
    }
    if (providerName && idxData.mode && idxData.mode !== providerName) {
      throw new HttpsError(
          "permission-denied",
          "Webhook provider does not match authorized call mode.",
      );
    }

    const callId = idxData.callId;
    const batchId = idxData.batchId;
    const buyerUid = idxData.buyerUid;
    const buyerTenantId = idxData.buyerTenantId || buyerUid;
    const bCallRef = db.collection("tenants").doc(buyerTenantId)
        .collection("calls").doc(callId);
    const batchRef = db.collection("tenants").doc(buyerTenantId)
        .collection("call_batches").doc(batchId);

    const res = await db.runTransaction((tx) => applyCallUpdateTx(tx, {
      bCallRef,
      batchRef,
      batchId,
      callId,
      buyerUid,
      buyerTenantId,
      indexExists: true,
    }, {
      status,
      durationSeconds,
      attempts,
      providerCallId,
      callSummary,
      transcript,
      extracted,
      optOutRequested,
      providerName,
      eventId,
      sessionId,
    }));

    return {
      success: true,
      callId,
      batchId,
      duplicate: res.duplicate,
      status: res.status,
    };
  });
});

exports.getInternalCallContext = onCall(INTERNAL_OPTIONS, async (request) => {
  assertInternalTelephonyCaller(request);
  const data = request.data || {};
  validateRequestSize(data, 1000);
  validateObject(data, ["callId"]);
  const callId = requireHexId(data.callId, "callId");

  return safely("getInternalCallContext", async () => {
    const snap = await db.collection(CALL_INDEX_COLLECTION).doc(callId).get();
    if (!snap.exists) {
      throw new HttpsError("not-found", "Call context not found.");
    }
    const idx = snap.data();
    const supplier = await loadActiveSupplier(idx.supplierUid);
    const consent = (supplier && supplier.aiCallConsent) || {};
    return {
      success: true,
      call: {
        callId: idx.callId,
        batchId: idx.batchId,
        sessionId: idx.sessionId || "",
        buyerUid: idx.buyerUid,
        supplierUid: idx.supplierUid,
        supplierCompanyName: idx.supplierCompanyName || "Verified Supplier",
        maskedPhone: idx.maskedPhone || "Verified",
        productName: idx.productName || "",
        partNumber: idx.partNumber || "",
        brand: idx.brand || "",
        machineModel: idx.machineModel || "",
        quantity: idx.quantity || 1,
        callPurpose: idx.callPurpose || "",
        language: idx.language || "mr-IN",
        mode: idx.mode || "mock_demo",
        isDemoMode: idx.isDemoMode !== false,
        status: idx.status || "queued",
        providerCallId: idx.providerCallId || "",
        recordingConsent: consent.optedIn === true &&
          consent.recordingConsent === true,
        optedIn: consent.optedIn === true,
      },
    };
  });
});

exports.acquireDistributedCallLease = onCall(INTERNAL_OPTIONS, async (req) => {
  assertInternalTelephonyCaller(req);
  const data = req.data || {};
  validateRequestSize(data, 1000);
  validateObject(data, ["callId", "buyerUid", "maxConcurrentCalls"]);
  const callId = requireHexId(data.callId, "callId");
  const buyerUid = requiredString(data.buyerUid, "buyerUid", 128);
  const maxConcurrent = data.maxConcurrentCalls === undefined ? 2 :
    intInRange(data.maxConcurrentCalls, "maxConcurrentCalls", 1, 3);

  return safely("acquireDistributedCallLease", async () => {
    const buyerRef = db.collection(CONCURRENCY_COLLECTION).doc(buyerUid);
    const globalRef = db.collection(CONCURRENCY_COLLECTION).doc("_global");
    const nowMs = Date.now();

    return db.runTransaction(async (tx) => {
      const [bSnap, gSnap] = await Promise.all([
        tx.get(buyerRef), tx.get(globalRef),
      ]);
      const prune = (raw) => {
        const out = {};
        Object.keys(raw || {}).forEach((k) => {
          if (typeof raw[k] === "number" && raw[k] > nowMs) out[k] = raw[k];
        });
        return out;
      };
      const buyerLeases = prune(bSnap.exists ? bSnap.data().leases : {});
      const globalLeases = prune(gSnap.exists ? gSnap.data().leases : {});

      if (!buyerLeases[callId] &&
          Object.keys(buyerLeases).length >= maxConcurrent) {
        return {
          success: true,
          acquired: false,
          reason: "buyer_concurrency_limit",
        };
      }
      if (!globalLeases[callId] &&
          Object.keys(globalLeases).length >= GLOBAL_MAX_CONCURRENT_CALLS) {
        return {
          success: true,
          acquired: false,
          reason: "global_concurrency_limit",
        };
      }

      const expMs = nowMs + LEASE_TTL_MS;
      buyerLeases[callId] = expMs;
      globalLeases[callId] = expMs;
      tx.set(buyerRef, {leases: buyerLeases, updatedAtMs: nowMs});
      tx.set(globalRef, {leases: globalLeases, updatedAtMs: nowMs});
      return {success: true, acquired: true, expiresAtMs: expMs};
    });
  });
});

exports.releaseDistributedCallLease = onCall(INTERNAL_OPTIONS, async (req) => {
  assertInternalTelephonyCaller(req);
  const data = req.data || {};
  validateRequestSize(data, 1000);
  validateObject(data, ["callId", "buyerUid"]);
  const callId = requireHexId(data.callId, "callId");
  const buyerUid = requiredString(data.buyerUid, "buyerUid", 128);

  return safely("releaseDistributedCallLease", async () => {
    const buyerRef = db.collection(CONCURRENCY_COLLECTION).doc(buyerUid);
    const globalRef = db.collection(CONCURRENCY_COLLECTION).doc("_global");
    const nowMs = Date.now();

    await db.runTransaction(async (tx) => {
      const [bSnap, gSnap] = await Promise.all([
        tx.get(buyerRef), tx.get(globalRef),
      ]);
      if (bSnap.exists) {
        const leases = Object.assign({}, bSnap.data().leases || {});
        delete leases[callId];
        tx.set(buyerRef, {leases, updatedAtMs: nowMs});
      }
      if (gSnap.exists) {
        const leases = Object.assign({}, gSnap.data().leases || {});
        delete leases[callId];
        tx.set(globalRef, {leases, updatedAtMs: nowMs});
      }
    });
    return {success: true, released: true};
  });
});

exports.cancelPendingCalls = onCall(OPTIONS, async (request) => {
  const user = await requirePermission(request, "calls:approve");
  if (user.role !== "buyer") {
    auditDenied(user, "call_cancel", undefined);
    throw new HttpsError("permission-denied", "Only buyers can cancel calls.");
  }
  const data = request.data || {};
  validateRequestSize(data, 1000);
  validateObject(data, ["batchId"]);
  const batchId = requireHexId(data.batchId, "batchId");
  await consumeRateLimit(user, "call_prepare");

  return safely("cancelPendingCalls", async () => {
    const batchRef = getTenantCollection(user, "call_batches").doc(batchId);
    const batchSnap = await batchRef.get();
    if (!batchSnap.exists || batchSnap.data().buyerUid !== user.uid) {
      auditDenied(user, "call_batch", batchId);
      throw new HttpsError("not-found", "Call batch not found.");
    }
    const callsSnap = await getTenantCollection(user, "calls")
        .orderBy("createdAtMs", "asc").limit(50).get();
    let cancelledCount = 0;
    for (const d of callsSnap.docs) {
      const c = d.data();
      if (c.batchId !== batchId) continue;
      if (["queued", "initiating", "ringing"].includes(c.status)) {
        const nowMs = Date.now();
        await db.runTransaction(async (tx) => {
          const cRef = d.ref;
          const sCallRef = supplierCallDoc(c.supplierUid, c.callId);
          const indexRef = db.collection(CALL_INDEX_COLLECTION).doc(c.callId);
          const hasOrder = Boolean(c.parentBuyerOrderId && c.supplierOrderId);
          const bOrdRef = hasOrder ?
            tenantDoc(user.uid, "orders", c.parentBuyerOrderId) : null;
          const sOrdRef = hasOrder ?
            tenantDoc(c.supplierUid, "orders", c.supplierOrderId) : null;
          const [cSnap, idxSnap, bOrdSnap, sOrdSnap] = await Promise.all([
            tx.get(cRef),
            tx.get(indexRef),
            bOrdRef ? tx.get(bOrdRef) : Promise.resolve(null),
            sOrdRef ? tx.get(sOrdRef) : Promise.resolve(null),
          ]);
          if (!cSnap.exists) return;
          const cur = cSnap.data();
          if (!["queued", "initiating", "ringing"].includes(cur.status)) return;
          const patch = {
            status: "cancelled",
            processingStatus: "closed",
            errorStatus: "",
            completedAtMs: cur.completedAtMs || nowMs,
            callSummary: "Cancelled by buyer before completion.",
            updatedAt: FieldValue.serverTimestamp(),
          };
          tx.update(cRef, patch);
          tx.update(sCallRef, patch);
          if (idxSnap.exists) {
            tx.update(indexRef, {
              status: "cancelled",
              processingStatus: "closed",
              updatedAtMs: nowMs,
            });
          }
          if (hasOrder) {
            syncOrderCallStateTx(tx, {
              bOrderRef: bOrdRef,
              bOrderSnap: bOrdSnap,
              sOrderRef: sOrdRef,
              sOrderSnap: sOrdSnap,
              supplierOrderId: cur.supplierOrderId,
              existingCall: cur,
              status: "cancelled",
              processingStatus: "closed",
              errorStatus: "",
              attempts: cur.attempts || 0,
              durationSeconds: cur.durationSeconds || 0,
              initiatedAtMs: cur.initiatedAtMs || null,
              completedAtMs: cur.completedAtMs || nowMs,
              callSummary: "Cancelled by buyer before completion.",
              extracted: cur.extracted || null,
              transcript: cur.transcript || null,
              transcriptAvailable: cur.transcriptAvailable === true,
              sessionId: cur.sessionId || "",
              agentRef: cur.agentRef || resolveSafeAgentRef(
                  cur.mode || "mock_demo"),
              nowMs,
            });
          }
        });
        cancelledCount++;
      }
    }
    if (cancelledCount > 0) {
      await writeAuditLog(user, {
        action: "call.cancelled",
        resourceType: "call_batch",
        resourceId: batchId,
        outcome: "success",
      }).catch(() => {});
    }
    return {success: true, batchId, cancelledCount};
  });
});

/**
 * Strips raw internal UIDs before sending call docs to clients.
 * @param {object} data Stored call document.
 * @return {object} Safe view.
 */
function safeCallView(data) {
  return {
    callId: data.callId,
    batchId: data.batchId,
    sessionId: data.sessionId || undefined,
    listingId: data.listingId,
    parentBuyerOrderId: data.parentBuyerOrderId || undefined,
    buyerOrderRef: data.buyerOrderRef || undefined,
    supplierOrderId: data.supplierOrderId || undefined,
    supplierOrderRef: data.supplierOrderRef || undefined,
    supplierCompanyName: data.supplierCompanyName || undefined,
    buyerCompanyName: data.buyerCompanyName || undefined,
    maskedPhone: data.maskedPhone || undefined,
    productName: data.productName,
    partNumber: data.partNumber,
    brand: data.brand || "",
    machineModel: data.machineModel || "",
    quantity: data.quantity,
    language: data.language,
    mode: data.mode || "mock_demo",
    callMode: data.callMode ||
      (data.isDemoMode === false ? "real_test" : "mock_demo"),
    isDemoMode: data.isDemoMode !== false,
    simulatedWithoutConsent: data.simulatedWithoutConsent === true,
    consentStatus: data.consentStatus || "opted_in",
    status: data.status,
    processingStatus: data.processingStatus ||
      deriveProcessingStatus(data.status || "queued"),
    errorStatus: data.errorStatus || "",
    agentRef: data.agentRef || "",
    durationSeconds: data.durationSeconds || 0,
    attempts: data.attempts || 0,
    initiatedAtMs: data.initiatedAtMs || null,
    completedAtMs: data.completedAtMs || null,
    informationSource: data.informationSource || "phone_call_unconfirmed",
    callSummary: data.callSummary || "",
    extracted: data.extracted || null,
    transcript: data.transcript || null,
    transcriptAvailable: data.transcriptAvailable === true,
    createdAtMs: data.createdAtMs || 0,
  };
}

exports.listBuyerCallBatches = onCall(OPTIONS, async (request) => {
  const user = await requirePermission(request, "calls:read");
  if (user.role !== "buyer") {
    auditDenied(user, "call_batches", undefined);
    throw new HttpsError(
        "permission-denied", "Only buyers can view call batches.");
  }
  const data = request.data || {};
  validateRequestSize(data, 1000);
  validateObject(data, ["limit"]);
  const limit = data.limit === undefined ? 10 :
    intInRange(data.limit, "limit", 1, 25);
  await consumeRateLimit(user, "record_list");

  return safely("listBuyerCallBatches", async () => {
    const [bSnap, cSnap] = await Promise.all([
      getTenantCollection(user, "call_batches")
          .orderBy("createdAtMs", "desc").limit(limit).get(),
      getTenantCollection(user, "calls")
          .orderBy("createdAtMs", "desc").limit(60).get(),
    ]);
    const callsByBatch = new Map();
    cSnap.docs.forEach((doc) => {
      const c = safeCallView(doc.data());
      if (!callsByBatch.has(c.batchId)) callsByBatch.set(c.batchId, []);
      callsByBatch.get(c.batchId).push(c);
    });
    const batches = bSnap.docs.map((doc) => {
      const b = doc.data();
      return {
        batchId: b.batchId,
        mode: b.mode || "mock_demo",
        callMode: b.callMode ||
          (b.isDemoMode === false ? "real_test" : "mock_demo"),
        isDemoMode: b.isDemoMode !== false,
        language: b.language || "en-IN",
        maxConcurrentCalls: b.maxConcurrentCalls || 2,
        quantity: b.quantity,
        machineModel: b.machineModel || "",
        partNumber: b.partNumber || "",
        brand: b.brand || "",
        callPurpose: b.callPurpose || "",
        authorizedAtMs: b.authorizedAtMs || b.createdAtMs || 0,
        calls: callsByBatch.get(b.batchId) || [],
      };
    });
    return {success: true, batches};
  });
});

exports.listSupplierCalls = onCall(OPTIONS, async (request) => {
  const user = await requirePermission(request, "calls:read");
  if (user.role !== "supplier") {
    auditDenied(user, "supplier_calls", undefined);
    throw new HttpsError(
        "permission-denied", "Only suppliers can view incoming calls.");
  }
  const data = request.data || {};
  validateRequestSize(data, 1000);
  validateObject(data, ["limit"]);
  const limit = data.limit === undefined ? 25 :
    intInRange(data.limit, "limit", 1, 50);
  await consumeRateLimit(user, "record_list");

  return safely("listSupplierCalls", async () => {
    const snap = await getTenantCollection(user, "calls")
        .orderBy("createdAtMs", "desc").limit(limit).get();
    return {
      success: true,
      calls: snap.docs.map((d) => safeCallView(d.data())),
    };
  });
});

exports.authorizeOrderSupplierCalls = onCall(OPTIONS, async (request) => {
  const user = await requirePermission(request, "calls:approve");
  if (user.role !== "buyer") {
    auditDenied(user, "order_call_authorize", undefined);
    throw new HttpsError(
        "permission-denied",
        "Only buyers can authorize order supplier calls.",
    );
  }
  const data = request.data || {};
  validateRequestSize(data, 6000);
  validateObject(data, [
    "idempotencyKey",
    "orderId",
    "supplierMatchIds",
    "callPurpose",
    "language",
    "maxConcurrentCalls",
    "buyerConfirmation",
    "recordingNoticeAcknowledged",
    "callMode",
    "testCallConfirmation",
  ]);
  if (data.buyerConfirmation !== true ||
      data.recordingNoticeAcknowledged !== true) {
    throw new HttpsError(
        "failed-precondition",
        "Explicit buyer authorization and disclosure acknowledgment required.",
    );
  }
  const key = requiredString(data.idempotencyKey, "idempotencyKey", 128);
  const orderId = requireHexId(data.orderId, "orderId");
  if (!Array.isArray(data.supplierMatchIds) ||
      data.supplierMatchIds.length < 1 ||
      data.supplierMatchIds.length > 5) {
    throw new HttpsError(
        "invalid-argument", "Select 1 to 5 matched suppliers for calls.",
    );
  }
  const supplierMatchIds = [...new Set(
      data.supplierMatchIds.map((id) => requireHexId(id, "supplierMatchId")),
  )].sort();
  const callMode = data.callMode === undefined ? "mock_demo" :
    validateEnum(data.callMode, CALL_MODES, "callMode");
  const practiceSimulationConfirmed =
    data.practiceSimulationConfirmed === true;
  if (callMode === "real_test" && practiceSimulationConfirmed) {
    throw new HttpsError(
        "invalid-argument",
        "Practice simulation mode cannot bypass consent on real calls.",
    );
  }
  if (callMode === "real_test") {
    if (supplierMatchIds.length !== 1) {
      throw new HttpsError(
          "invalid-argument",
          "Real test calls allow only 1 supplier; real batch calls blocked.",
      );
    }
    if (data.maxConcurrentCalls !== undefined &&
        data.maxConcurrentCalls !== 1) {
      throw new HttpsError(
          "invalid-argument",
          "Real test calls cannot use batch concurrency > 1.",
      );
    }
    if (data.testCallConfirmation !== true) {
      throw new HttpsError(
          "failed-precondition",
          "Explicit TEST CALL confirmation is required before a real call.",
      );
    }
  }
  const callPurpose = optionalString(
      data.callPurpose, "callPurpose", 500) ||
    "Verify spare part availability, pricing, warranty, and delivery time.";
  const language = data.language === undefined ? "mr-IN" :
    validateEnum(data.language, CALL_LANGUAGES, "language");
  const maxConcurrentCalls = callMode === "real_test" ? 1 :
    (data.maxConcurrentCalls === undefined ? 2 :
      intInRange(data.maxConcurrentCalls, "maxConcurrentCalls", 1, 3));

  await consumeRateLimit(user, "supplier_call");

  const idemPayload = {
    orderId,
    supplierMatchIds,
    callPurpose,
    language,
    maxConcurrentCalls,
    callMode,
  };
  return withIdempotency(
      user, "order_call_authorize", key, idemPayload, async () => {
        const readiness = callMode === "real_test" ?
          getRealTestCallReadiness() : null;
        if (callMode === "real_test" && !readiness.allowlistConfigured) {
          throw new HttpsError(
              "failed-precondition",
              "Real test-call allowlist number is not configured on backend.",
          );
        }
        if (callMode === "real_test" &&
            (!readiness.providerReady || !readiness.providerName)) {
          throw new HttpsError(
              "failed-precondition",
              "Real calling is disabled until live telephony provider " +
              "credentials and number setup are configured: " +
              readiness.missingRequirements.join(" "),
          );
        }
        if (callMode === "real_test") {
          assertCallingHoursAllowed(callMode);
        }

        const bOrderRef = tenantDoc(user.uid, "orders", orderId);
        const bOrderPreSnap = await bOrderRef.get();
        if (!bOrderPreSnap.exists ||
            bOrderPreSnap.data().buyerUid !== user.uid) {
          auditDenied(user, "order", orderId);
          throw new HttpsError("not-found", "Buyer order not found.");
        }
        const preOrder = bOrderPreSnap.data();
        if (["confirmed", "cancelled"].includes(preOrder.status)) {
          throw new HttpsError(
              "failed-precondition",
              "Calls cannot be started on a confirmed or cancelled order.",
          );
        }
        const matchMap = preOrder.supplierMatchMap || {};
        const oneHourAgoMs = Date.now() - 60 * 60 * 1000;
        const targets = [];
        const seenSuppliers = new Set();

        for (const matchId of supplierMatchIds) {
          const meta = matchMap[matchId];
          if (!meta || !meta.supplierUid) {
            throw new HttpsError(
                "not-found", "Matched supplier entry not found on this order.",
            );
          }
          if (seenSuppliers.has(meta.supplierUid)) {
            throw new HttpsError(
                "invalid-argument",
                "Duplicate supplier selected in the same order call batch.",
            );
          }
          seenSuppliers.add(meta.supplierUid);

          const supplier = await loadActiveSupplier(meta.supplierUid);
          const check = evaluateSupplierCallEligibility(supplier);
          if (!supplier || meta.supplierUid === user.uid || !check.eligible) {
            throw new HttpsError(
                "failed-precondition",
                check.reason || "Selected supplier is not eligible for calls.",
            );
          }
          if (callMode === "real_test" && !phonesMatchConstantTime(
              check.phone, readiness.allowlistPhone)) {
            auditDenied(user, "real_test_call_destination", matchId);
            throw new HttpsError(
                "permission-denied",
                "Destination rejected: real test calls only allow the single " +
                "backend-configured test number.",
            );
          }

          const recentCallsSnap = await db.collection("tenants")
              .doc(meta.supplierUid).collection("calls")
              .orderBy("createdAtMs", "desc").limit(10).get();
          const recentCount = recentCallsSnap.docs
              .map((d) => d.data())
              .filter((c) => (c.createdAtMs || 0) >= oneHourAgoMs).length;
          if (recentCount >= 3) {
            throw new HttpsError(
                "resource-exhausted",
                `Supplier ${supplier.companyName} reached hourly call limit.`,
            );
          }

          targets.push({
            matchId,
            meta,
            supplier,
            maskedPhone: maskPhone(check.phone),
          });
        }

        const batchId = deterministicId(user.uid, "ordercallbatch", key);
        const batchRef = getTenantCollection(user, "call_batches").doc(batchId);
        const providerMode = callMode === "real_test" ?
          readiness.providerName : "mock_demo";
        const isDemoMode = callMode !== "real_test";
        const agentRef = resolveSafeAgentRef(providerMode);
        const nowMs = Date.now();
        const createdCalls = [];

        await db.runTransaction(async (tx) => {
          const existingBatch = await tx.get(batchRef);
          if (existingBatch.exists) return;

          const bOrderSnap = await tx.get(bOrderRef);
          if (!bOrderSnap.exists || bOrderSnap.data().buyerUid !== user.uid) {
            throw new HttpsError("not-found", "Buyer order not found.");
          }
          const bOrder = bOrderSnap.data();
          if (["confirmed", "cancelled"].includes(bOrder.status)) {
            throw new HttpsError(
                "failed-precondition",
                "Calls cannot be started on a confirmed or cancelled order.",
            );
          }

          const callIds = targets.map((t) =>
            deterministicId(orderId, t.matchId, "order_call_v1"),
          );
          const bCallRefs = callIds.map((cid) =>
            getTenantCollection(user, "calls").doc(cid),
          );
          const sOrderRefs = targets.map((t) =>
            tenantDoc(t.meta.supplierUid, "orders", t.matchId),
          );
          const [bCallSnaps, sOrderSnaps] = await Promise.all([
            Promise.all(bCallRefs.map((r) => tx.get(r))),
            Promise.all(sOrderRefs.map((r) => tx.get(r))),
          ]);

          for (let i = 0; i < bCallSnaps.length; i++) {
            if (bCallSnaps[i].exists) {
              const curStatus = bCallSnaps[i].data().status;
              if (RETRYABLE_CALL_STATUSES.includes(curStatus)) {
                throw new HttpsError(
                    "failed-precondition",
                    "Use Retry Call to re-attempt a failed or missed call.",
                );
              }
              throw new HttpsError(
                  "failed-precondition",
                  "Call job already exists for a selected supplier on " +
                  "this order.",
              );
            }
          }

          const productName = bOrder.productName || "";
          const partNumber = bOrder.partNumber || "";
          const brand = bOrder.brand || "";
          const machineModel = bOrder.modelNumber || "";
          const quantity = bOrder.quantity || 1;
          const buyerOrderRef = bOrder.buyerOrderRef ||
            `PO-${orderId.slice(0, 8).toUpperCase()}`;

          tx.create(batchRef, {
            batchId,
            parentBuyerOrderId: orderId,
            buyerOrderRef,
            buyerUid: user.uid,
            tenantId: user.tenantId,
            buyerCompanyName: user.profile.companyName,
            mode: providerMode,
            callMode,
            isDemoMode,
            agentRef,
            language,
            maxConcurrentCalls,
            quantity,
            machineModel,
            partNumber,
            brand,
            callPurpose,
            authorizedAtMs: nowMs,
            status: "authorized",
            totalCalls: targets.length,
            completedCalls: 0,
            createdAtMs: nowMs,
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });

          const auditBatch = getTenantCollection(user, "audit_logs").doc();
          tx.create(auditBatch.ref || auditBatch, {
            actorUid: user.uid,
            actorRole: "buyer",
            tenantId: user.tenantId,
            action: "order_call.approved",
            resourceType: "call_batch",
            resourceId: batchId,
            outcome: "success",
            createdAt: FieldValue.serverTimestamp(),
          });

          const prevEntries = Array.isArray(bOrder.discoverySuppliers) ?
            bOrder.discoverySuppliers : [];
          const nextEntries = prevEntries.map((e) => Object.assign({}, e));

          targets.forEach((t, idx) => {
            const callId = callIds[idx];
            const sessionId = deterministicId(batchId, callId, "session");
            const bCallRef = bCallRefs[idx];
            const supCallRef = supplierCallDoc(t.meta.supplierUid, callId);
            const indexRef = db.collection(CALL_INDEX_COLLECTION).doc(callId);
            const sOrderSnap = sOrderSnaps[idx];
            const sOrderData = sOrderSnap.exists ? sOrderSnap.data() : {};

            const common = {
              callId,
              batchId,
              sessionId,
              parentBuyerOrderId: orderId,
              buyerOrderRef,
              supplierOrderId: t.matchId,
              supplierOrderRef: t.meta.supplierOrderRef || "",
              listingId: t.meta.listingId,
              itemId: t.meta.itemId || "",
              buyerUid: user.uid,
              supplierUid: t.meta.supplierUid,
              productName: sOrderData.matchedProductName || productName,
              partNumber: partNumber || sOrderData.matchedPartNumber || "",
              brand: brand || sOrderData.brand || "",
              machineModel,
              quantity,
              callPurpose,
              language,
              mode: providerMode,
              callMode,
              isDemoMode,
              agentRef,
              status: "queued",
              processingStatus: "waiting_dispatch",
              errorStatus: "",
              durationSeconds: 0,
              attempts: 0,
              providerCallId: "",
              informationSource: "phone_call_unconfirmed",
              extracted: null,
              transcriptAvailable: false,
              recordingEnabled: false,
              initiatedAtMs: null,
              completedAtMs: null,
              createdAtMs: nowMs,
              createdAt: FieldValue.serverTimestamp(),
              updatedAt: FieldValue.serverTimestamp(),
            };

            tx.create(bCallRef, Object.assign({}, common, {
              supplierCompanyName: t.supplier.companyName,
              maskedPhone: t.maskedPhone,
            }));
            tx.create(supCallRef, Object.assign({}, common, {
              buyerCompanyName: user.profile.companyName,
            }));
            tx.create(indexRef, {
              callId,
              batchId,
              sessionId,
              parentBuyerOrderId: orderId,
              buyerOrderRef,
              supplierOrderId: t.matchId,
              supplierOrderRef: t.meta.supplierOrderRef || "",
              buyerUid: user.uid,
              buyerTenantId: user.tenantId,
              supplierUid: t.meta.supplierUid,
              supplierCompanyName: t.supplier.companyName,
              maskedPhone: t.maskedPhone,
              productName: common.productName,
              partNumber: common.partNumber,
              brand: common.brand,
              machineModel,
              quantity,
              callPurpose,
              language,
              mode: providerMode,
              callMode,
              isDemoMode,
              agentRef,
              status: "queued",
              processingStatus: "waiting_dispatch",
              errorStatus: "",
              providerCallId: "",
              createdAtMs: nowMs,
              updatedAtMs: nowMs,
            });

            if (sOrderSnap.exists &&
                sOrderData.supplierUid === t.meta.supplierUid) {
              const sNextStatus = sOrderData.status === "request_submitted" ?
                "supplier_contacted" : sOrderData.status;
              tx.update(sOrderRefs[idx], {
                callId,
                callBatchId: batchId,
                callStatus: "queued",
                callProcessingStatus: "waiting_dispatch",
                callErrorStatus: "",
                callAttemptCount: 0,
                callAgentRef: agentRef,
                callSessionId: sessionId,
                callInformationSource: "phone_call_unconfirmed",
                discoveryStatus: sOrderData.discoveryStatus === "matched" ?
                  "contacted" : sOrderData.discoveryStatus,
                status: sNextStatus,
                statusHistory: appendStatusHistory(
                    sOrderData.statusHistory,
                    sNextStatus,
                    "buyer",
                    "Buyer authorized AI voice outreach call.",
                    nowMs,
                ),
                updatedAt: FieldValue.serverTimestamp(),
              });
            }

            const entryIdx = nextEntries.findIndex(
                (e) => e.supplierOrderId === t.matchId,
            );
            if (entryIdx >= 0) {
              nextEntries[entryIdx].callId = callId;
              nextEntries[entryIdx].callBatchId = batchId;
              nextEntries[entryIdx].callStatus = "queued";
              nextEntries[entryIdx].callProcessingStatus = "waiting_dispatch";
              nextEntries[entryIdx].callErrorStatus = "";
              nextEntries[entryIdx].callAttemptCount = 0;
              nextEntries[entryIdx].callAgentRef = agentRef;
              nextEntries[entryIdx].callInformationSource =
                "phone_call_unconfirmed";
              if (nextEntries[entryIdx].discoveryStatus === "matched") {
                nextEntries[entryIdx].discoveryStatus = "contacted";
                nextEntries[entryIdx].contactedAtMs =
                  nextEntries[entryIdx].contactedAtMs || nowMs;
              }
            }

            createdCalls.push({
              callId,
              batchId,
              sessionId,
              supplierOrderId: t.matchId,
              listingId: t.meta.listingId,
              supplierCompanyName: t.supplier.companyName,
              maskedPhone: t.maskedPhone,
              productName: common.productName,
              partNumber: common.partNumber,
              status: "queued",
              processingStatus: "waiting_dispatch",
              mode: providerMode,
              callMode,
              isDemoMode,
            });
          });

          const nextBuyerStatus = computeBuyerWorkflowStatus(
              bOrder, nextEntries,
          );
          tx.update(bOrderRef, {
            discoverySuppliers: nextEntries.map(sanitizeDiscoveryEntry),
            status: nextBuyerStatus,
            statusHistory: appendStatusHistory(
                bOrder.statusHistory,
                nextBuyerStatus,
                "buyer",
                `Authorized AI voice calls for ${targets.length} supplier(s).`,
                nowMs,
            ),
            updatedAt: FieldValue.serverTimestamp(),
          });
        });

        return {
          success: true,
          orderId,
          batchId,
          mode: providerMode,
          callMode,
          isDemoMode,
          maxConcurrentCalls,
          calls: createdCalls,
        };
      },
  );
});

exports.retryOrderSupplierCall = onCall(OPTIONS, async (request) => {
  const user = await requirePermission(request, "calls:approve");
  if (user.role !== "buyer") {
    auditDenied(user, "order_call_retry", undefined);
    throw new HttpsError(
        "permission-denied", "Only buyers can retry order supplier calls.",
    );
  }
  const data = request.data || {};
  validateRequestSize(data, 4000);
  validateObject(data, [
    "idempotencyKey",
    "orderId",
    "supplierOrderId",
    "language",
    "callMode",
    "buyerConfirmation",
    "recordingNoticeAcknowledged",
    "testCallConfirmation",
  ]);
  if (data.buyerConfirmation !== true ||
      data.recordingNoticeAcknowledged !== true) {
    throw new HttpsError(
        "failed-precondition",
        "Explicit buyer authorization and disclosure acknowledgment required.",
    );
  }
  const key = requiredString(data.idempotencyKey, "idempotencyKey", 128);
  const orderId = requireHexId(data.orderId, "orderId");
  const supplierOrderId = requireHexId(data.supplierOrderId, "supplierOrderId");
  const callMode = data.callMode === undefined ? "mock_demo" :
    validateEnum(data.callMode, CALL_MODES, "callMode");
  const practiceSimulationConfirmed =
    data.practiceSimulationConfirmed === true;
  if (callMode === "real_test" && practiceSimulationConfirmed) {
    throw new HttpsError(
        "invalid-argument",
        "Practice simulation mode cannot bypass consent on real calls.",
    );
  }
  if (callMode === "real_test") {
    if (data.testCallConfirmation !== true) {
      throw new HttpsError(
          "failed-precondition",
          "Explicit TEST CALL confirmation is required before a real call.",
      );
    }
  }
  const language = data.language === undefined ? "mr-IN" :
    validateEnum(data.language, CALL_LANGUAGES, "language");
  await consumeRateLimit(user, "order_call_retry");

  const idemPayload = {orderId, supplierOrderId, language, callMode};
  return withIdempotency(
      user, "order_call_authorize", key, idemPayload, async () => {
        const readiness = callMode === "real_test" ?
          getRealTestCallReadiness() : null;
        if (callMode === "real_test" &&
            (!readiness.allowlistConfigured || !readiness.providerReady)) {
          throw new HttpsError(
              "failed-precondition",
              "Real calling is unavailable: " +
              readiness.missingRequirements.join(" "),
          );
        }
        if (callMode === "real_test") {
          assertCallingHoursAllowed(callMode);
        }

        const bOrderRef = tenantDoc(user.uid, "orders", orderId);
        const bOrderPre = await bOrderRef.get();
        if (!bOrderPre.exists || bOrderPre.data().buyerUid !== user.uid) {
          auditDenied(user, "order", orderId);
          throw new HttpsError("not-found", "Buyer order not found.");
        }
        const preOrder = bOrderPre.data();
        const meta = (preOrder.supplierMatchMap || {})[supplierOrderId];
        if (!meta || !meta.supplierUid) {
          throw new HttpsError(
              "not-found", "Supplier match not found on this order.",
          );
        }

        const supplier = await loadActiveSupplier(meta.supplierUid);
        const check = evaluateSupplierCallEligibility(supplier);
        if (!supplier || !check.eligible) {
          throw new HttpsError(
              "failed-precondition",
              check.reason || "Supplier is not eligible for AI calls.",
          );
        }
        if (callMode === "real_test" && !phonesMatchConstantTime(
            check.phone, readiness.allowlistPhone)) {
          throw new HttpsError(
              "permission-denied",
              "Destination rejected: real test calls only allow the single " +
              "backend-configured test number.",
          );
        }

        const oneHourAgoMs = Date.now() - 60 * 60 * 1000;
        const recentCallsSnap = await db.collection("tenants")
            .doc(meta.supplierUid).collection("calls")
            .orderBy("createdAtMs", "desc").limit(10).get();
        const recentCount = recentCallsSnap.docs
            .map((d) => d.data())
            .filter((c) => (c.createdAtMs || 0) >= oneHourAgoMs).length;
        if (recentCount >= 3) {
          throw new HttpsError(
              "resource-exhausted",
              `Supplier ${supplier.companyName} reached hourly call limit.`,
          );
        }

        const callId = deterministicId(
            orderId, supplierOrderId, "order_call_v1");
        const retryBatchId = deterministicId(user.uid, "ordercallretry", key);
        const providerMode = callMode === "real_test" ?
          readiness.providerName : "mock_demo";
        const isDemoMode = callMode !== "real_test";
        const agentRef = resolveSafeAgentRef(providerMode);
        const nowMs = Date.now();
        let responseCall = null;

        await db.runTransaction(async (tx) => {
          const retryBatchRef = getTenantCollection(user, "call_batches")
              .doc(retryBatchId);
          const bCallRef = getTenantCollection(user, "calls").doc(callId);
          const sCallRef = supplierCallDoc(meta.supplierUid, callId);
          const indexRef = db.collection(CALL_INDEX_COLLECTION).doc(callId);
          const sOrderRef = tenantDoc(
              meta.supplierUid, "orders", supplierOrderId,
          );
          const [batchSnap, bOrderSnap, bCallSnap, sOrderSnap, idxSnap] =
            await Promise.all([
              tx.get(retryBatchRef),
              tx.get(bOrderRef),
              tx.get(bCallRef),
              tx.get(sOrderRef),
              tx.get(indexRef),
            ]);
          if (batchSnap.exists) return;
          if (!bOrderSnap.exists || bOrderSnap.data().buyerUid !== user.uid) {
            throw new HttpsError("not-found", "Buyer order not found.");
          }
          if (!bCallSnap.exists) {
            throw new HttpsError(
                "not-found", "No existing call record found to retry.",
            );
          }
          const bOrder = bOrderSnap.data();
          if (["confirmed", "cancelled"].includes(bOrder.status)) {
            throw new HttpsError(
                "failed-precondition",
                "Cannot retry calls on a confirmed or cancelled order.",
            );
          }
          const existing = bCallSnap.data();
          if (!RETRYABLE_CALL_STATUSES.includes(existing.status)) {
            throw new HttpsError(
                "failed-precondition",
                "Only failed, missed, busy, or cancelled calls can be retried.",
            );
          }
          const priorAttempts = Number(existing.attempts || 0);
          if (priorAttempts >= MAX_ORDER_CALL_ATTEMPTS) {
            throw new HttpsError(
                "failed-precondition",
                "Maximum retry attempts reached for this supplier on order.",
            );
          }

          const newSessionId = deterministicId(retryBatchId, callId, "session");
          tx.create(retryBatchRef, {
            batchId: retryBatchId,
            parentBuyerOrderId: orderId,
            buyerOrderRef: bOrder.buyerOrderRef || "",
            buyerUid: user.uid,
            tenantId: user.tenantId,
            buyerCompanyName: user.profile.companyName,
            mode: providerMode,
            callMode,
            isDemoMode,
            agentRef,
            language,
            maxConcurrentCalls: 1,
            quantity: bOrder.quantity || 1,
            machineModel: bOrder.modelNumber || "",
            partNumber: bOrder.partNumber || "",
            brand: bOrder.brand || "",
            callPurpose: existing.callPurpose ||
              "Retry spare part availability and quotation inquiry.",
            authorizedAtMs: nowMs,
            status: "authorized",
            totalCalls: 1,
            completedCalls: 0,
            isRetry: true,
            createdAtMs: nowMs,
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });

          const callPatch = {
            batchId: retryBatchId,
            sessionId: newSessionId,
            language,
            mode: providerMode,
            callMode,
            isDemoMode,
            agentRef,
            status: "queued",
            processingStatus: "waiting_dispatch",
            errorStatus: "",
            completedAtMs: null,
            providerCallId: "",
            updatedAt: FieldValue.serverTimestamp(),
          };
          tx.update(bCallRef, callPatch);
          tx.update(sCallRef, callPatch);
          if (idxSnap.exists) {
            tx.update(indexRef, {
              batchId: retryBatchId,
              sessionId: newSessionId,
              language,
              mode: providerMode,
              callMode,
              isDemoMode,
              agentRef,
              status: "queued",
              processingStatus: "waiting_dispatch",
              errorStatus: "",
              providerCallId: "",
              updatedAtMs: nowMs,
            });
          }

          syncOrderCallStateTx(tx, {
            bOrderRef,
            bOrderSnap,
            sOrderRef,
            sOrderSnap,
            supplierOrderId,
            existingCall: Object.assign({}, existing, {batchId: retryBatchId}),
            status: "queued",
            processingStatus: "waiting_dispatch",
            errorStatus: "",
            attempts: priorAttempts,
            durationSeconds: existing.durationSeconds || 0,
            initiatedAtMs: existing.initiatedAtMs || null,
            completedAtMs: null,
            callSummary: existing.callSummary || "",
            extracted: existing.extracted || null,
            transcript: existing.transcript || null,
            transcriptAvailable: existing.transcriptAvailable === true,
            sessionId: newSessionId,
            agentRef,
            nowMs,
          });

          responseCall = {
            callId,
            batchId: retryBatchId,
            sessionId: newSessionId,
            supplierOrderId,
            status: "queued",
            processingStatus: "waiting_dispatch",
            mode: providerMode,
            callMode,
            isDemoMode,
          };
        });

        return {
          success: true,
          orderId,
          batchId: retryBatchId,
          callMode,
          isDemoMode,
          mode: providerMode,
          calls: responseCall ? [responseCall] : [],
        };
      },
  );
});

exports.listOrderCalls = onCall(OPTIONS, async (request) => {
  const user = await requirePermission(request, "calls:read");
  const data = request.data || {};
  validateRequestSize(data, 1000);
  validateObject(data, ["orderId"]);
  const orderId = requireHexId(data.orderId, "orderId");
  await consumeRateLimit(user, "record_list");

  return safely("listOrderCalls", async () => {
    const orderSnap = await getTenantCollection(user, "orders")
        .doc(orderId).get();
    if (!orderSnap.exists) {
      auditDenied(user, "order", orderId);
      throw new HttpsError("not-found", "Order not found.");
    }
    const order = orderSnap.data();
    const isBuyer = user.role === "buyer" && order.buyerUid === user.uid;
    const isSupplier = user.role === "supplier" &&
      order.supplierUid === user.uid;
    if (!isBuyer && !isSupplier) {
      auditDenied(user, "order", orderId);
      throw new HttpsError("not-found", "Order not found.");
    }

    const callsSnap = await getTenantCollection(user, "calls")
        .orderBy("createdAtMs", "desc").limit(60).get();
    const matching = callsSnap.docs
        .map((d) => d.data())
        .filter((c) => isBuyer ?
          c.parentBuyerOrderId === orderId :
          c.supplierOrderId === orderId)
        .map((c) => safeCallView(c));

    return {success: true, orderId, calls: matching};
  });
});

exports.getBuyerCallingWorkspaceContext = onCall(OPTIONS, async (request) => {
  const user = await requirePermission(request, "calls:approve");
  if (user.role !== "buyer") {
    auditDenied(user, "buyer_voice_workspace", undefined);
    throw new HttpsError(
        "permission-denied",
        "Only authenticated buyers can access voice calling.",
    );
  }
  await consumeRateLimit(user, "record_list");

  return safely("getBuyerCallingWorkspaceContext", async () => {
    const [enqSnap, ordSnap, quoSnap] = await Promise.all([
      getTenantCollection(user, "enquiries")
          .orderBy("createdAt", "desc").limit(20).get(),
      getTenantCollection(user, "orders")
          .orderBy("createdAt", "desc").limit(25).get(),
      getTenantCollection(user, "quotations")
          .orderBy("createdAt", "desc").limit(20).get(),
    ]);

    const toMillis = (v) => (v && typeof v.toMillis === "function" ?
      v.toMillis() : (typeof v === "number" ? v : null));

    const activeEnquiries = enqSnap.docs
        .map((d) => {
          const e = d.data();
          return {
            enquiryId: d.id,
            modelNumber: e.modelNumber || "",
            partNumber: e.partNumber || "",
            brand: e.brand || "",
            quantity: e.quantity || 1,
            description: e.description || "",
            deliveryAddress: e.deliveryAddress || "",
            status: e.status || "submitted",
            createdAtMs: toMillis(e.createdAt),
          };
        })
        .filter((e) => !["cancelled", "archived"].includes(e.status));

    const allOrders = ordSnap.docs.map((d) => {
      const o = d.data();
      return {
        orderId: o.orderId || d.id,
        buyerOrderRef: o.buyerOrderRef || d.id.slice(0, 8).toUpperCase(),
        enquiryId: o.enquiryId || "",
        productName: o.productName || "",
        partNumber: o.partNumber || "",
        modelNumber: o.modelNumber || "",
        brand: o.brand || "",
        description: o.description || "",
        quantity: o.quantity || 1,
        deliveryAddress: o.deliveryAddress || "",
        status: o.status || "request_submitted",
        createdAtMs: toMillis(o.createdAt),
      };
    });

    const completedStatuses = new Set(["confirmed", "completed", "cancelled"]);
    const activeOrders = allOrders.filter(
        (o) => !completedStatuses.has(o.status),
    );
    const pastCompletedOrders = allOrders.filter(
        (o) => completedStatuses.has(o.status),
    );

    const savedQuotations = quoSnap.docs.map((d) => {
      const q = d.data();
      return {
        quoteId: q.quoteId || d.id,
        productName: q.productName || "",
        partNumber: q.partNumber || "",
        brand: q.brand || "",
        requestedQuantity: q.requestedQuantity || 1,
        deliveryLocation: q.deliveryLocation || "",
        status: q.status || "requested",
      };
    });

    const addr = user.profile.deliveryAddress;
    const formattedLoc = (addr && typeof addr.formattedAddress === "string" ?
      addr.formattedAddress : "") || user.profile.location || "";

    return {
      success: true,
      buyerContext: {
        uid: user.uid,
        name: user.profile.name || "",
        companyName: user.profile.companyName || "",
        email: user.profile.email || "",
        phone: user.profile.phone || "",
        location: formattedLoc,
        preferredLanguage: user.profile.preferredLanguage || "en-IN",
      },
      activeEnquiries,
      activeOrders,
      pastCompletedOrders,
      savedQuotations,
    };
  });
});

exports.discoverSuppliersForCalling = onCall(OPTIONS, async (request) => {
  const user = await requirePermission(request, "marketplace:search");
  if (user.role !== "buyer") {
    auditDenied(user, "buyer_supplier_discovery", undefined);
    throw new HttpsError(
        "permission-denied",
        "Only buyers can discover verified supplier contacts for calling.",
    );
  }
  const data = request.data || {};
  validateRequestSize(data, 2000);
  validateObject(data, [
    "partNumber", "machineModel", "brand", "keywords", "limit",
  ]);
  const partNumber = optionalString(data.partNumber, "partNumber", 80);
  const machineModel = optionalString(data.machineModel, "machineModel", 100);
  const brand = optionalString(data.brand, "brand", 80);
  const keywords = optionalString(data.keywords, "keywords", 200);
  const limit = data.limit === undefined ? 10 :
    intInRange(data.limit, "limit", 1, 20);
  if (!partNumber && !machineModel && !brand && !keywords) {
    throw new HttpsError(
        "invalid-argument",
        "Select a product or provide search terms first.",
    );
  }
  await consumeRateLimit(user, "catalogue_search");

  return safely("discoverSuppliersForCalling", async () => {
    const col = db.collection(LISTINGS);
    const jobs = [];
    const safeCode = (v) => normalizeCode(v);

    if (partNumber && safeCode(partNumber)) {
      jobs.push({
        reason: "part_number",
        weight: 100,
        q: col.where("partNumberNorm", "==", safeCode(partNumber)).limit(50),
      });
    }
    if (machineModel && safeCode(machineModel)) {
      jobs.push({
        reason: "machine_model",
        weight: 60,
        q: col.where(
            "compatibleModelsNorm", "array-contains", safeCode(machineModel),
        ).limit(50),
      });
    }
    if (brand && safeCode(brand)) {
      jobs.push({
        reason: "brand",
        weight: 20,
        q: col.where("brandNorm", "==", safeCode(brand)).limit(50),
      });
    }
    const tokens = tokenize(
        [keywords, partNumber, machineModel, brand].filter(Boolean).join(" "),
        10,
    );
    if (tokens.length > 0) {
      jobs.push({
        reason: "keyword",
        weight: 0,
        q: col.where("searchTokens", "array-contains-any", tokens).limit(50),
      });
    }
    if (jobs.length === 0) {
      return {success: true, suppliers: []};
    }

    const snaps = await Promise.all(jobs.map((j) => j.q.get()));
    const found = new Map();
    snaps.forEach((snap, i) => {
      snap.forEach((doc) => {
        const listing = doc.data();
        if (!listing || listing.status !== "approved" ||
            listing.supplierUid === user.uid) {
          return;
        }
        const entry = found.get(doc.id) || {
          listing, score: 0, reasons: new Set(),
        };
        entry.score += jobs[i].weight;
        if (jobs[i].reason === "keyword") {
          const listTokens = Array.isArray(listing.searchTokens) ?
            listing.searchTokens : [];
          const hits = tokens.filter((t) => listTokens.includes(t)).length;
          entry.score += hits * 10;
        }
        entry.reasons.add(jobs[i].reason);
        found.set(doc.id, entry);
      });
    });

    const supUids = [...new Set(
        [...found.values()].map((e) => e.listing.supplierUid),
    )];
    const supPairs = await Promise.all(
        supUids.map(async (uid) => [uid, await loadActiveSupplier(uid)]),
    );
    const supMap = new Map(supPairs.filter(([, p]) => p !== null));

    const suppliers = [...found.entries()]
        .filter(([, e]) => supMap.has(e.listing.supplierUid))
        .map(([listingId, e]) => {
          const sup = supMap.get(e.listing.supplierUid);
          const pub = publicListingView(listingId, e.listing, sup);
          const check = evaluateSupplierCallEligibility(sup);
          const penalty = e.listing.availability === "out_of_stock" ? 50 : 0;
          const locParts = [pub.shopAddress, pub.city, pub.state]
              .filter(Boolean);
          return {
            listingId,
            supplierRef: deterministicId(e.listing.supplierUid, "sup_ref"),
            companyName: sup.companyName || pub.companyName,
            contactPerson: sup.name || "",
            phone: check.phone ?
              maskPhone(check.phone) :
              (sup.phone ? maskPhone(sup.phone) : "Not shared"),
            email: "",
            location: locParts.length > 0 ?
              [...new Set(locParts)].join(", ") : pub.location,
            latitude: pub.latitude,
            longitude: pub.longitude,
            productName: pub.productName,
            partNumber: pub.partNumber,
            brand: pub.brand,
            compatibleModels: pub.compatibleModels || [],
            availability: pub.availability,
            leadTimeDays: pub.leadTimeDays,
            aiCallEligible: check.eligible,
            callIneligibleReason: check.reason,
            issueCode: check.issueCode || null,
            actionRequired: check.actionRequired || null,
            preferredLanguage: (sup.aiCallConsent &&
              sup.aiCallConsent.preferredLanguage) ||
              sup.preferredLanguage || "mr-IN",
            matchReasons: [...e.reasons],
            relevance: e.score - penalty,
          };
        })
        .sort((a, b) => b.relevance - a.relevance)
        .slice(0, limit);

    return {success: true, suppliers};
  });
});

exports.listBuyerVoiceQuotations = onCall(OPTIONS, async (request) => {
  const user = await requirePermission(request, "quotations:read");
  if (user.role !== "buyer") {
    auditDenied(user, "buyer_voice_quotations", undefined);
    throw new HttpsError(
        "permission-denied",
        "Only buyers can access AI voice quotation results.",
    );
  }
  const data = request.data || {};
  validateRequestSize(data, 1000);
  validateObject(data, ["limit"]);
  const limit = data.limit === undefined ? 40 :
    intInRange(data.limit, "limit", 1, 100);
  await consumeRateLimit(user, "record_list");

  return safely("listBuyerVoiceQuotations", async () => {
    const snap = await getTenantCollection(user, "voice_quotations")
        .orderBy("collectedAtMs", "desc").limit(limit).get();
    const records = snap.docs.map((d) => {
      const r = d.data();
      return {
        id: d.id,
        quotationId: r.quotationId || d.id,
        callId: r.callId || d.id,
        batchId: r.batchId || "",
        callSessionId: r.callSessionId || "",
        enquiryId: r.enquiryId || "",
        productId: r.productId || "",
        listingId: r.listingId || "",
        supplierId: r.supplierId || "",
        supplierCompanyName: r.supplierCompanyName || "Verified Supplier",
        supplierContactPerson: r.supplierContactPerson || "",
        supplierPhone: r.supplierPhone || "",
        supplierLocation: r.supplierLocation || "",
        productName: r.productName || "Spare Part",
        partNumber: r.partNumber || "",
        modelNumber: r.modelNumber || "",
        brand: r.brand || "",
        requestedQuantity: r.requestedQuantity || 1,
        callStatus: r.callStatus || "completed",
        callDuration: r.callDuration || 0,
        availability: r.availability || "unknown",
        unitPrice: typeof r.unitPrice === "number" ? r.unitPrice : null,
        currency: r.currency || "INR",
        availableQuantity: typeof r.availableQuantity === "number" ?
          r.availableQuantity : null,
        deliveryTimeDays: typeof r.deliveryTimeDays === "number" ?
          r.deliveryTimeDays : null,
        deliveryEstimate: r.deliveryEstimate || "unknown",
        moq: typeof r.moq === "number" ? r.moq : null,
        shippingCost: typeof r.shippingCost === "number" ?
          r.shippingCost : null,
        bulkPricing: r.bulkPricing || "unknown",
        warranty: r.warranty || "unknown",
        paymentTerms: r.paymentTerms || "unknown",
        taxInfo: r.taxInfo || "unknown",
        supplierRemarks: r.supplierRemarks || "",
        callSummary: r.callSummary || "",
        status: r.status || "no_response",
        informationSource: r.informationSource || "ai_voice_call",
        isFormalQuotation: false,
        collectedAtMs: r.collectedAtMs || 0,
      };
    });
    return {success: true, records};
  });
});
