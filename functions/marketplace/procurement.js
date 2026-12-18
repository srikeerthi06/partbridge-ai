const {onCall, HttpsError} = require("firebase-functions/v2/https");
const {getFirestore, FieldValue} = require("firebase-admin/firestore");
const {
  validateObject,
  requiredString,
  optionalString,
  validateRequestSize,
} = require("../security/validation");
const {consumeRateLimit} = require("../security/rateLimit");
const {requirePermission} = require("../security/rbac");
const {writeAuditLog} = require("../security/audit");
const {
  CURRENCIES,
  round2,
  intInRange,
  normalizeCode,
  tokenize,
  validateGeoCoordinates,
  availabilityFromQuantity,
  publicListingView,
  validateQuoteExpiry,
  summarizeActiveQuotes,
  evaluateOrder,
  haversineDistanceKm,
  deriveSupplierPresence,
  deriveSupplierCallConsent,
} = require("./logic");
const {
  deterministicId,
  requireHexId,
  tenantDoc,
  auditEntry,
  loadActiveSupplier,
  withIdempotency,
} = require("./store");

const db = getFirestore();
const ENFORCE_APP_CHECK = process.env.PARTBRIDGE_ENFORCE_APP_CHECK === "true";
const OPTIONS = {
  region: "asia-south1",
  maxInstances: 10,
  enforceAppCheck: ENFORCE_APP_CHECK,
};
const LISTINGS = "marketplace_listings";
const MAX_MATCHED_SUPPLIERS = 10;

/**
 * Wraps unexpected errors in a safe HttpsError.
 * @param {string} label Log label.
 * @param {Function} fn Async handler.
 * @return {Promise<*>} Result.
 */
async function safely(label, fn) {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    console.error(`${label} failed:`, error);
    throw new HttpsError("internal", "Unable to complete this request.");
  }
}

/**
 * Best-effort audit log entry on denied access.
 * @param {object} user Trusted user context.
 * @param {string} resourceType Resource category.
 * @param {string|undefined} resourceId Optional ID.
 * @return {void}
 */
function auditDenied(user, resourceType, resourceId) {
  if (!user || user.tenantId !== user.uid) return;
  writeAuditLog(user, {
    action: "account.access_denied",
    resourceType,
    resourceId: typeof resourceId === "string" ?
      resourceId.slice(0, 128) : undefined,
    outcome: "denied",
  }).catch(() => {});
}

/**
 * Enforces permission and exact role match.
 * @param {object} request Callable request.
 * @param {string} permission Required permission.
 * @param {string} role Required role.
 * @return {Promise<object>} Trusted user context.
 */
async function authorizeRole(request, permission, role) {
  const user = await requirePermission(request, permission);
  if (user.role !== role) {
    auditDenied(user, permission, undefined);
    throw new HttpsError("permission-denied", "Not allowed for your role.");
  }
  return user;
}

/**
 * Appends a status audit event onto a bounded array (max 30 entries).
 * @param {Array} existing Existing history.
 * @param {string} status Status identifier.
 * @param {string} actorRole Actor role.
 * @param {string} note Human-readable summary.
 * @param {number} nowMs Current epoch ms.
 * @return {Array} Updated array.
 */
function appendStatusHistory(existing, status, actorRole, note, nowMs) {
  const base = Array.isArray(existing) ? existing.slice(-29) : [];
  return base.concat([{
    status,
    actorRole,
    note: String(note || "").slice(0, 200),
    atMs: nowMs,
  }]);
}

/**
 * Produces a buyer-safe discovery entry without private UIDs or phone numbers.
 * @param {object} entry Raw match entry.
 * @return {object} Sanitized discovery object.
 */
function sanitizeDiscoveryEntry(entry) {
  if (!entry || typeof entry !== "object") return entry;
  const hidden = ["supplierUid", "itemId", "phone", "email"];
  const clean = {};
  Object.keys(entry).forEach((key) => {
    if (!hidden.includes(key)) {
      clean[key] = entry[key];
    }
  });
  return clean;
}

/**
 * Re-computes overall buyer order workflow status from child supplier entries.
 * Never promotes an order to awaiting_approval or confirmed automatically.
 * @param {object} buyerOrder Current buyer order document.
 * @param {Array<object>} entries Updated discovery entries.
 * @return {string} Next status.
 */
function computeBuyerWorkflowStatus(buyerOrder, entries) {
  const current = buyerOrder.status;
  if (["confirmed", "awaiting_approval", "pending_supplier_acceptance",
    "cancelled"].includes(current)) {
    return current;
  }
  if (!Array.isArray(entries) || entries.length === 0) {
    return "supplier_discovery_pending";
  }
  if (entries.some((e) => e.quotationStatus === "issued")) {
    return "quotation_received";
  }
  if (entries.some((e) => e.supplierResponseStatus === "available" ||
      e.discoveryStatus === "responded")) {
    return "supplier_responded";
  }
  const allRejected = entries.every((e) =>
    ["declined", "unavailable", "rejected"]
        .includes(e.supplierResponseStatus) ||
    e.discoveryStatus === "declined",
  );
  if (allRejected) {
    return "rejected";
  }
  if (entries.some((e) => e.discoveryStatus === "contacted" ||
      e.quotationStatus === "requested")) {
    return "supplier_contacted";
  }
  return "request_submitted";
}

/**
 * Server-side supplier discovery matching part, model, brand, keywords,
 * inventory availability, Nagpur location distance, presence, and consent.
 * @param {object} params Search parameters.
 * @return {Promise<Array>} Matched suppliers sorted nearest-first/score.
 */
async function discoverSuppliersForRequirement(params) {
  const {
    buyerUid,
    productName,
    partNumber,
    modelNumber,
    brand,
    description,
    quantity,
    buyerLatitude,
    buyerLongitude,
    limit = MAX_MATCHED_SUPPLIERS,
  } = params;
  const col = db.collection(LISTINGS);
  const jobs = [];
  const pCode = partNumber ? normalizeCode(partNumber) : "";
  const mCode = modelNumber ? normalizeCode(modelNumber) : "";
  const bCode = brand ? normalizeCode(brand) : "";

  if (pCode) {
    jobs.push({
      reason: "part_number",
      weight: 100,
      q: col.where("partNumberNorm", "==", pCode).limit(50),
    });
  }
  if (mCode) {
    jobs.push({
      reason: "machine_model",
      weight: 60,
      q: col.where("compatibleModelsNorm", "array-contains", mCode).limit(50),
    });
  }
  if (bCode) {
    jobs.push({
      reason: "brand",
      weight: 20,
      q: col.where("brandNorm", "==", bCode).limit(50),
    });
  }
  const tokens = tokenize(
      [productName, partNumber, modelNumber, brand, description]
          .filter(Boolean).join(" "),
      10,
  );
  if (tokens.length > 0) {
    jobs.push({
      reason: "keyword",
      weight: 0,
      q: col.where("searchTokens", "array-contains-any", tokens).limit(50),
    });
  }
  if (jobs.length === 0) return [];

  const snaps = await Promise.all(jobs.map((j) => j.q.get()));
  const found = new Map();
  snaps.forEach((snap, idx) => {
    snap.forEach((doc) => {
      const listing = doc.data();
      if (!listing || listing.status !== "approved" ||
          listing.supplierUid === buyerUid) {
        return;
      }
      const entry = found.get(doc.id) ||
        {listing, score: 0, reasons: new Set()};
      entry.score += jobs[idx].weight;
      if (jobs[idx].reason === "keyword") {
        const listTokens = Array.isArray(listing.searchTokens) ?
          listing.searchTokens : [];
        const hits = tokens.filter((t) => listTokens.includes(t)).length;
        entry.score += hits * 10;
      }
      entry.reasons.add(jobs[idx].reason);
      found.set(doc.id, entry);
    });
  });

  if (found.size === 0) return [];

  const supplierUids = [...new Set(
      [...found.values()].map((e) => e.listing.supplierUid),
  )];
  const supplierPairs = await Promise.all(
      supplierUids.map(async (uid) => [uid, await loadActiveSupplier(uid)]),
  );
  const supplierMap = new Map(supplierPairs.filter(([, p]) => p !== null));

  const itemChecks = await Promise.all(
      [...found.entries()]
          .filter(([, e]) => supplierMap.has(e.listing.supplierUid))
          .map(async ([listingId, e]) => {
            const snap = await tenantDoc(
                e.listing.supplierUid, "inventory", e.listing.itemId,
            ).get();
            const item = snap.exists ? snap.data() : null;
            return {listingId, e, item};
          }),
  );

  const nowMs = Date.now();
  const bestBySupplier = new Map();
  const hasBuyerCoords = typeof buyerLatitude === "number" &&
    typeof buyerLongitude === "number";

  for (const {listingId, e, item} of itemChecks) {
    if (!item || item.status !== "active" || item.listed !== true) continue;
    const supplier = supplierMap.get(e.listing.supplierUid);
    const view = publicListingView(listingId, e.listing, supplier);
    const liveAvailability = availabilityFromQuantity(item.quantity);
    const meetsQty = Number.isInteger(item.quantity) &&
      item.quantity >= quantity;
    const stockAdj = liveAvailability === "out_of_stock" ? -50 :
      (meetsQty ? 15 : 5);
    const relevance = e.score + stockAdj;

    const distanceKm = hasBuyerCoords ?
      haversineDistanceKm(
          buyerLatitude, buyerLongitude, view.latitude, view.longitude,
      ) : null;
    const presence = deriveSupplierPresence(supplier, nowMs);
    const consent = deriveSupplierCallConsent(supplier);

    const candidate = {
      supplierUid: e.listing.supplierUid,
      itemId: e.listing.itemId,
      listingId,
      supplierCompanyName: view.companyName,
      location: view.location,
      shopAddress: view.shopAddress,
      city: view.city,
      state: view.state,
      latitude: view.latitude,
      longitude: view.longitude,
      hasCoordinates: view.latitude !== null && view.longitude !== null,
      distanceKm,
      productName: view.productName,
      partNumber: view.partNumber,
      brand: view.brand,
      compatibleModels: view.compatibleModels || [],
      availability: liveAvailability,
      meetsRequestedQuantity: meetsQty,
      leadTimeDays: view.leadTimeDays,
      verificationStatus: view.verificationStatus,
      matchReasons: [...e.reasons],
      relevance,
      presenceStatus: presence.status,
      lastSeenAtMs: presence.lastSeenAtMs,
      callConsentEligible: consent.eligible,
      callIneligibleReason: consent.reason,
      preferredLanguage: consent.preferredLanguage,
    };

    const prev = bestBySupplier.get(candidate.supplierUid);
    if (!prev || candidate.relevance > prev.relevance) {
      bestBySupplier.set(candidate.supplierUid, candidate);
    }
  }

  const ranked = [...bestBySupplier.values()];
  ranked.sort((a, b) => {
    const aAvail = a.availability === "out_of_stock" ? 1 : 0;
    const bAvail = b.availability === "out_of_stock" ? 1 : 0;
    if (aAvail !== bAvail) return aAvail - bAvail;
    if (hasBuyerCoords) {
      const aDist = a.distanceKm === null ?
        Number.MAX_SAFE_INTEGER : a.distanceKm;
      const bDist = b.distanceKm === null ?
        Number.MAX_SAFE_INTEGER : b.distanceKm;
      if (aDist !== bDist) return aDist - bDist;
    }
    if (b.relevance !== a.relevance) return b.relevance - a.relevance;
    return String(a.supplierCompanyName || "").localeCompare(
        String(b.supplierCompanyName || ""),
    );
  });

  return ranked.slice(0, limit);
}

/**
 * Updates the signed-in supplier's online/offline presence heartbeat.
 */
exports.updateMyPresence = onCall(OPTIONS, async (request) => {
  const user = await authorizeRole(request, "presence:update", "supplier");
  const data = request.data || {};
  validateRequestSize(data, 500);
  validateObject(data, ["status"]);
  if (!["online", "offline"].includes(data.status)) {
    throw new HttpsError("invalid-argument", "Invalid presence status.");
  }
  await consumeRateLimit(user, "presence_update");

  return safely("updateMyPresence", async () => {
    const nowMs = Date.now();
    await db.collection("users").doc(user.uid).update({
      presenceStatus: data.status,
      lastSeenAtMs: nowMs,
      updatedAt: FieldValue.serverTimestamp(),
    });
    return {
      success: true,
      presenceStatus: data.status,
      lastSeenAtMs: nowMs,
    };
  });
});

/**
 * Creates an idempotent buyer procurement order request, runs server-side
 * supplier discovery, and writes tenant-scoped supplier order records for
 * each matched supplier without auto-confirming purchase or deducting stock.
 */
exports.createBuyerOrderRequest = onCall(OPTIONS, async (request) => {
  const user = await authorizeRole(request, "orders:create", "buyer");
  const data = request.data;
  validateRequestSize(data, 10000);
  validateObject(data, [
    "idempotencyKey",
    "enquiryId",
    "productName",
    "partNumber",
    "modelNumber",
    "brand",
    "description",
    "quantity",
    "deliveryAddress",
    "buyerLatitude",
    "buyerLongitude",
    "contactMatchedSuppliers",
    "buyerConfirmation",
  ]);

  const idempotencyKey = requiredString(
      data.idempotencyKey, "idempotencyKey", 128,
  );
  const enquiryId = data.enquiryId !== undefined && data.enquiryId !== null &&
    data.enquiryId !== "" ? requireHexId(data.enquiryId, "enquiryId") : null;
  const productName = optionalString(data.productName, "productName", 150) ||
    "";
  const partNumber = optionalString(data.partNumber, "partNumber", 80) || "";
  const modelNumber = optionalString(data.modelNumber, "modelNumber", 100) ||
    "";
  const brand = optionalString(data.brand, "brand", 80) || "";
  const description = requiredString(data.description, "description", 3000);
  const quantity = intInRange(data.quantity, "quantity", 1, 1000000);
  const deliveryAddress = requiredString(
      data.deliveryAddress, "deliveryAddress", 500,
  );
  if (!productName && !partNumber && !modelNumber && !brand) {
    throw new HttpsError(
        "invalid-argument",
        "Provide a product name, part number, machine model, or brand.",
    );
  }
  const {latitude: buyerLatitude, longitude: buyerLongitude} =
    validateGeoCoordinates(data.buyerLatitude, data.buyerLongitude);

  const autoContact = data.contactMatchedSuppliers === true;
  if (data.contactMatchedSuppliers !== undefined &&
      typeof data.contactMatchedSuppliers !== "boolean") {
    throw new HttpsError(
        "invalid-argument", "Invalid contactMatchedSuppliers flag.",
    );
  }
  if (autoContact && data.buyerConfirmation !== true) {
    throw new HttpsError(
        "failed-precondition",
        "Explicit buyer confirmation is required to contact suppliers.",
    );
  }

  await consumeRateLimit(user, "order_request_create");

  const payload = {
    enquiryId,
    productName,
    partNumber,
    modelNumber,
    brand,
    description,
    quantity,
    deliveryAddress,
    buyerLatitude,
    buyerLongitude,
    autoContact,
  };

  return withIdempotency(
      user, "order_request_create", idempotencyKey, payload, async () => {
        if (enquiryId) {
          const enqSnap = await db.collection("tenants").doc(user.uid)
              .collection("enquiries").doc(enquiryId).get();
          if (!enqSnap.exists || enqSnap.data().buyerUid !== user.uid) {
            auditDenied(user, "enquiry", enquiryId);
            throw new HttpsError("not-found", "Referenced enquiry not found.");
          }
        }

        const buyerOrderId = deterministicId(
            user.uid, "procurement_order", idempotencyKey,
        );
        const buyerOrderRef = `PO-${buyerOrderId.slice(0, 8).toUpperCase()}`;
        const matches = await discoverSuppliersForRequirement({
          buyerUid: user.uid,
          productName,
          partNumber,
          modelNumber,
          brand,
          description,
          quantity,
          buyerLatitude,
          buyerLongitude,
          limit: MAX_MATCHED_SUPPLIERS,
        });

        const nowMs = Date.now();
        const serverNow = FieldValue.serverTimestamp();
        const bOrderDocRef = tenantDoc(user.uid, "orders", buyerOrderId);

        const supplierEntries = [];
        const supplierMatchMap = {};
        const supplierPayloads = [];

        for (const m of matches) {
          const supplierOrderId = deterministicId(buyerOrderId, m.supplierUid);
          const supplierOrderRef =
            `SO-${supplierOrderId.slice(0, 8).toUpperCase()}`;
          const quoteId = autoContact ?
            deterministicId(buyerOrderId, m.supplierUid, "quote") : null;
          const statusForMatch = autoContact ?
            "supplier_contacted" : "request_submitted";
          const discoveryStatus = autoContact ? "contacted" : "matched";
          const quotationStatus = autoContact ? "requested" : "not_started";

          supplierMatchMap[supplierOrderId] = {
            supplierUid: m.supplierUid,
            itemId: m.itemId,
            listingId: m.listingId,
            supplierOrderId,
            supplierOrderRef,
          };

          const discoveryEntry = {
            supplierMatchId: supplierOrderId,
            supplierOrderId,
            supplierOrderRef,
            listingId: m.listingId,
            supplierCompanyName: m.supplierCompanyName,
            location: m.location,
            shopAddress: m.shopAddress,
            city: m.city,
            state: m.state,
            latitude: m.latitude,
            longitude: m.longitude,
            hasCoordinates: m.hasCoordinates,
            distanceKm: m.distanceKm,
            productName: m.productName,
            partNumber: m.partNumber,
            brand: m.brand,
            compatibleModels: m.compatibleModels,
            availability: m.availability,
            meetsRequestedQuantity: m.meetsRequestedQuantity,
            leadTimeDays: m.leadTimeDays,
            verificationStatus: m.verificationStatus,
            matchReasons: m.matchReasons,
            relevance: m.relevance,
            presenceStatus: m.presenceStatus,
            lastSeenAtMs: m.lastSeenAtMs,
            callConsentEligible: m.callConsentEligible,
            callIneligibleReason: m.callIneligibleReason,
            preferredLanguage: m.preferredLanguage,
            discoveryStatus,
            supplierResponseStatus: "pending",
            quotationId: quoteId,
            quotationStatus,
            callStatus: "not_started",
            matchedAtMs: nowMs,
            contactedAtMs: autoContact ? nowMs : null,
            respondedAtMs: null,
          };
          supplierEntries.push(discoveryEntry);

          const supplierHistory = appendStatusHistory(
              [],
              statusForMatch,
              "buyer",
              autoContact ?
                "Order request created and supplier contacted for quotation." :
                "Assigned from buyer procurement request discovery.",
              nowMs,
          );

          const sOrderDoc = {
            recordType: "supplier_order_request",
            orderId: supplierOrderId,
            supplierOrderRef,
            parentBuyerOrderId: buyerOrderId,
            buyerOrderRef,
            enquiryId,
            buyerUid: user.uid,
            buyerCompanyName: user.profile.companyName,
            supplierUid: m.supplierUid,
            supplierCompanyName: m.supplierCompanyName,
            listingId: m.listingId,
            itemId: m.itemId,
            productName: productName || m.productName,
            partNumber: partNumber || m.partNumber,
            modelNumber,
            brand: brand || m.brand,
            description,
            matchedProductName: m.productName,
            matchedPartNumber: m.partNumber,
            quantity,
            deliveryAddress,
            availability: m.availability,
            meetsRequestedQuantity: m.meetsRequestedQuantity,
            discoveryStatus,
            supplierResponseStatus: "pending",
            quotationId: quoteId,
            quotationStatus,
            callStatus: "not_started",
            status: statusForMatch,
            buyerApproved: false,
            paymentStatus: "not_started",
            requestDateMs: nowMs,
            statusHistory: supplierHistory,
            createdAt: serverNow,
            updatedAt: serverNow,
          };

          const quoteCommon = quoteId ? {
            quoteId,
            listingId: m.listingId,
            itemId: m.itemId,
            parentBuyerOrderId: buyerOrderId,
            buyerOrderRef,
            supplierOrderId,
            supplierOrderRef,
            buyerUid: user.uid,
            supplierUid: m.supplierUid,
            requestedQuantity: quantity,
            requirementSummary: [
              modelNumber ? `Model: ${modelNumber}` : "",
              partNumber ? `Part: ${partNumber}` : "",
              brand ? `Brand: ${brand}` : "",
              description,
            ].filter(Boolean).join(" — ").slice(0, 2000),
            deliveryLocation: deliveryAddress.slice(0, 200),
            requiredByDate: null,
            brand: m.brand || brand || "",
            status: "requested",
            createdAt: serverNow,
          } : null;

          supplierPayloads.push({
            supplierUid: m.supplierUid,
            supplierOrderId,
            sOrderRef: tenantDoc(m.supplierUid, "orders", supplierOrderId),
            sOrderDoc,
            quoteId,
            bQuoteRef: quoteId ?
              tenantDoc(user.uid, "quotations", quoteId) : null,
            sQuoteRef: quoteId ?
              tenantDoc(m.supplierUid, "quotations", quoteId) : null,
            bQuoteDoc: quoteCommon ? Object.assign({}, quoteCommon, {
              supplierCompanyName: m.supplierCompanyName,
              productName: m.productName,
              partNumber: m.partNumber,
              informationSource: "none_yet",
            }) : null,
            sQuoteDoc: quoteCommon ? Object.assign({}, quoteCommon, {
              buyerCompanyName: user.profile.companyName,
              productName: m.productName,
              partNumber: m.partNumber,
            }) : null,
          });
        }

        const initialOrderStatus = supplierEntries.length === 0 ?
          "supplier_discovery_pending" :
          (autoContact ? "supplier_contacted" : "request_submitted");
        const discoveryState = supplierEntries.length === 0 ?
          "pending_matches" : "completed";
        const buyerHistory = appendStatusHistory(
            [],
            initialOrderStatus,
            "buyer",
            supplierEntries.length === 0 ?
              "Request submitted; awaiting matching suppliers." :
              `Matched ${supplierEntries.length} supplier(s).`,
            nowMs,
        );

        await db.runTransaction(async (tx) => {
          const bSnap = await tx.get(bOrderDocRef);
          if (bSnap.exists) return;
          const sSnaps = await Promise.all(
              supplierPayloads.map((p) => tx.get(p.sOrderRef)),
          );
          tx.create(bOrderDocRef, {
            recordType: "procurement_request",
            orderId: buyerOrderId,
            buyerOrderRef,
            enquiryId,
            buyerUid: user.uid,
            buyerCompanyName: user.profile.companyName,
            productName,
            partNumber,
            modelNumber,
            brand,
            description,
            quantity,
            deliveryAddress,
            buyerLatitude,
            buyerLongitude,
            status: initialOrderStatus,
            discoveryStatus: discoveryState,
            matchedSupplierCount: supplierEntries.length,
            discoverySuppliers: supplierEntries.map(sanitizeDiscoveryEntry),
            supplierMatchMap,
            selectedQuoteId: null,
            selectedSupplierOrderId: null,
            buyerApproved: false,
            paymentStatus: "not_started",
            requestDateMs: nowMs,
            statusHistory: buyerHistory,
            createdAt: serverNow,
            updatedAt: serverNow,
          });
          const bAudit = auditEntry(user.uid, {
            actorUid: user.uid,
            actorRole: "buyer",
            action: "order.request_created",
            resourceType: "order",
            resourceId: buyerOrderId,
          });
          tx.create(bAudit.ref, bAudit.data);

          supplierPayloads.forEach((p, idx) => {
            if (!sSnaps[idx].exists) {
              tx.create(p.sOrderRef, p.sOrderDoc);
              const sAudit = auditEntry(p.supplierUid, {
                actorRole: "buyer",
                action: "order.request_assigned",
                resourceType: "order",
                resourceId: p.supplierOrderId,
              });
              tx.create(sAudit.ref, sAudit.data);
            }
            if (p.quoteId && p.bQuoteRef && p.sQuoteRef) {
              tx.create(p.bQuoteRef, p.bQuoteDoc);
              tx.create(p.sQuoteRef, p.sQuoteDoc);
            }
          });
        });

        return {
          success: true,
          orderId: buyerOrderId,
          buyerOrderRef,
          status: initialOrderStatus,
          discoveryStatus: discoveryState,
          matchedSupplierCount: supplierEntries.length,
          discoverySuppliers: supplierEntries.map(sanitizeDiscoveryEntry),
        };
      },
  );
});

/**
 * Refreshes supplier discovery (availability, distance, presence, consent,
 * and newly matching suppliers) on an existing buyer procurement order.
 */
exports.refreshOrderDiscovery = onCall(OPTIONS, async (request) => {
  const user = await authorizeRole(request, "orders:create", "buyer");
  const data = request.data || {};
  validateRequestSize(data, 2000);
  validateObject(data, ["orderId", "buyerLatitude", "buyerLongitude"]);
  const orderId = requireHexId(data.orderId, "orderId");
  const hasCoordsInput = data.buyerLatitude !== undefined ||
    data.buyerLongitude !== undefined;
  const {latitude: inLat, longitude: inLng} = hasCoordsInput ?
    validateGeoCoordinates(data.buyerLatitude, data.buyerLongitude) :
    {latitude: null, longitude: null};
  await consumeRateLimit(user, "order_discovery_refresh");

  return safely("refreshOrderDiscovery", async () => {
    const bRef = tenantDoc(user.uid, "orders", orderId);
    const bPreSnap = await bRef.get();
    if (!bPreSnap.exists || bPreSnap.data().buyerUid !== user.uid) {
      auditDenied(user, "order", orderId);
      throw new HttpsError("not-found", "Order not found.");
    }
    const existing = bPreSnap.data();
    const useLat = hasCoordsInput ? inLat : existing.buyerLatitude;
    const useLng = hasCoordsInput ? inLng : existing.buyerLongitude;
    const matches = await discoverSuppliersForRequirement({
      buyerUid: user.uid,
      productName: existing.productName,
      partNumber: existing.partNumber,
      modelNumber: existing.modelNumber,
      brand: existing.brand,
      description: existing.description,
      quantity: existing.quantity || 1,
      buyerLatitude: typeof useLat === "number" ? useLat : null,
      buyerLongitude: typeof useLng === "number" ? useLng : null,
      limit: MAX_MATCHED_SUPPLIERS,
    });

    const nowMs = Date.now();
    const serverNow = FieldValue.serverTimestamp();
    const newSupplierPayloads = [];

    const out = await db.runTransaction(async (tx) => {
      const bSnap = await tx.get(bRef);
      if (!bSnap.exists || bSnap.data().buyerUid !== user.uid) {
        throw new HttpsError("not-found", "Order not found.");
      }
      const order = bSnap.data();
      const prevEntries = Array.isArray(order.discoverySuppliers) ?
        order.discoverySuppliers : [];
      const prevById = new Map(
          prevEntries.map((e) => [e.supplierOrderId, e]),
      );
      const nextMap = Object.assign({}, order.supplierMatchMap || {});
      const matchedMap = new Map();

      for (const m of matches) {
        const sOrderId = deterministicId(orderId, m.supplierUid);
        const sOrderRef = `SO-${sOrderId.slice(0, 8).toUpperCase()}`;
        const prev = prevById.get(sOrderId);
        nextMap[sOrderId] = {
          supplierUid: m.supplierUid,
          itemId: m.itemId,
          listingId: m.listingId,
          supplierOrderId: sOrderId,
          supplierOrderRef: sOrderRef,
        };
        const merged = {
          supplierMatchId: sOrderId,
          supplierOrderId: sOrderId,
          supplierOrderRef: sOrderRef,
          listingId: m.listingId,
          supplierCompanyName: m.supplierCompanyName,
          location: m.location,
          shopAddress: m.shopAddress,
          city: m.city,
          state: m.state,
          latitude: m.latitude,
          longitude: m.longitude,
          hasCoordinates: m.hasCoordinates,
          distanceKm: m.distanceKm,
          productName: m.productName,
          partNumber: m.partNumber,
          brand: m.brand,
          compatibleModels: m.compatibleModels,
          availability: m.availability,
          meetsRequestedQuantity: m.meetsRequestedQuantity,
          leadTimeDays: m.leadTimeDays,
          verificationStatus: m.verificationStatus,
          matchReasons: m.matchReasons,
          relevance: m.relevance,
          presenceStatus: m.presenceStatus,
          lastSeenAtMs: m.lastSeenAtMs,
          callConsentEligible: m.callConsentEligible,
          callIneligibleReason: m.callIneligibleReason,
          preferredLanguage: m.preferredLanguage,
          discoveryStatus: prev ? prev.discoveryStatus : "matched",
          supplierResponseStatus: prev ?
            prev.supplierResponseStatus : "pending",
          quotationId: prev ? prev.quotationId : null,
          quotationStatus: prev ? prev.quotationStatus : "not_started",
          callStatus: prev ? (prev.callStatus || "not_started") : "not_started",
          matchedAtMs: prev ? prev.matchedAtMs : nowMs,
          contactedAtMs: prev ? prev.contactedAtMs : null,
          respondedAtMs: prev ? prev.respondedAtMs : null,
        };
        matchedMap.set(sOrderId, merged);

        if (!prev) {
          newSupplierPayloads.push({
            supplierUid: m.supplierUid,
            supplierOrderId: sOrderId,
            sRef: tenantDoc(m.supplierUid, "orders", sOrderId),
            sDoc: {
              recordType: "supplier_order_request",
              orderId: sOrderId,
              supplierOrderRef: sOrderRef,
              parentBuyerOrderId: orderId,
              buyerOrderRef: order.buyerOrderRef ||
                `PO-${orderId.slice(0, 8).toUpperCase()}`,
              enquiryId: order.enquiryId || null,
              buyerUid: user.uid,
              buyerCompanyName: user.profile.companyName,
              supplierUid: m.supplierUid,
              supplierCompanyName: m.supplierCompanyName,
              listingId: m.listingId,
              itemId: m.itemId,
              productName: order.productName || m.productName,
              partNumber: order.partNumber || m.partNumber,
              modelNumber: order.modelNumber || "",
              brand: order.brand || m.brand,
              description: order.description || "",
              matchedProductName: m.productName,
              matchedPartNumber: m.partNumber,
              quantity: order.quantity || 1,
              deliveryAddress: order.deliveryAddress || "",
              availability: m.availability,
              meetsRequestedQuantity: m.meetsRequestedQuantity,
              discoveryStatus: "matched",
              supplierResponseStatus: "pending",
              quotationId: null,
              quotationStatus: "not_started",
              callStatus: "not_started",
              status: "request_submitted",
              buyerApproved: false,
              paymentStatus: "not_started",
              requestDateMs: order.requestDateMs || nowMs,
              statusHistory: appendStatusHistory(
                  [], "request_submitted", "buyer",
                  "Assigned from refreshed supplier discovery.", nowMs,
              ),
              createdAt: serverNow,
              updatedAt: serverNow,
            },
          });
        }
      }

      // Preserve previously linked suppliers even if temporarily delisted.
      prevEntries.forEach((prev) => {
        if (!matchedMap.has(prev.supplierOrderId)) {
          matchedMap.set(prev.supplierOrderId, prev);
        }
      });

      const sSnaps = await Promise.all(
          newSupplierPayloads.map((p) => tx.get(p.sRef)),
      );
      const nextEntries = [...matchedMap.values()];
      const nextStatus = computeBuyerWorkflowStatus(order, nextEntries);
      const nextDiscoveryState = nextEntries.length > 0 ?
        "completed" : "pending_matches";

      tx.update(bRef, {
        buyerLatitude: useLat !== undefined ? useLat : null,
        buyerLongitude: useLng !== undefined ? useLng : null,
        discoverySuppliers: nextEntries.map(sanitizeDiscoveryEntry),
        supplierMatchMap: nextMap,
        matchedSupplierCount: nextEntries.length,
        discoveryStatus: nextDiscoveryState,
        status: nextStatus,
        updatedAt: serverNow,
      });

      newSupplierPayloads.forEach((p, idx) => {
        if (!sSnaps[idx].exists) {
          tx.create(p.sRef, p.sDoc);
          const sAudit = auditEntry(p.supplierUid, {
            actorRole: "buyer",
            action: "order.request_assigned",
            resourceType: "order",
            resourceId: p.supplierOrderId,
          });
          tx.create(sAudit.ref, sAudit.data);
        }
      });

      return {
        success: true,
        orderId,
        status: nextStatus,
        discoveryStatus: nextDiscoveryState,
        matchedSupplierCount: nextEntries.length,
        discoverySuppliers: nextEntries.map(sanitizeDiscoveryEntry),
      };
    });
    return out;
  });
});

/**
 * Buyer explicitly authorizes contacting selected matched suppliers from a
 * procurement order to open formal quotation requests.
 */
exports.contactOrderSuppliers = onCall(OPTIONS, async (request) => {
  const user = await authorizeRole(request, "orders:create", "buyer");
  const data = request.data || {};
  validateRequestSize(data, 6000);
  validateObject(data, [
    "idempotencyKey", "orderId", "supplierMatchIds",
    "requiredByDate", "notes", "buyerConfirmation",
  ]);
  if (data.buyerConfirmation !== true) {
    throw new HttpsError(
        "failed-precondition", "Explicit buyer confirmation is required.",
    );
  }
  const idempotencyKey = requiredString(
      data.idempotencyKey, "idempotencyKey", 128,
  );
  const orderId = requireHexId(data.orderId, "orderId");
  if (!Array.isArray(data.supplierMatchIds) ||
      data.supplierMatchIds.length < 1 ||
      data.supplierMatchIds.length > MAX_MATCHED_SUPPLIERS) {
    throw new HttpsError("invalid-argument", "Choose 1 to 10 suppliers.");
  }
  const supplierMatchIds = [...new Set(
      data.supplierMatchIds.map((id) => requireHexId(id, "supplierMatchId")),
  )];
  const requiredByDate = optionalString(
      data.requiredByDate, "requiredByDate", 10,
  );
  if (requiredByDate !== null &&
      (!/^\d{4}-\d{2}-\d{2}$/.test(requiredByDate) ||
       Number.isNaN(Date.parse(requiredByDate)))) {
    throw new HttpsError("invalid-argument", "Invalid requiredByDate.");
  }
  const notes = optionalString(data.notes, "notes", 1000) || "";
  await consumeRateLimit(user, "quotation_request");

  const payload = {orderId, supplierMatchIds, requiredByDate, notes};
  return withIdempotency(
      user, "quotation_request", idempotencyKey, payload, async () => {
        const bRef = tenantDoc(user.uid, "orders", orderId);
        const nowMs = Date.now();
        const serverNow = FieldValue.serverTimestamp();

        return db.runTransaction(async (tx) => {
          const bSnap = await tx.get(bRef);
          if (!bSnap.exists || bSnap.data().buyerUid !== user.uid) {
            throw new HttpsError("not-found", "Order not found.");
          }
          const order = bSnap.data();
          if (["confirmed", "cancelled", "awaiting_approval"]
              .includes(order.status)) {
            throw new HttpsError(
                "failed-precondition",
                "Cannot contact suppliers in the current order stage.",
            );
          }
          const matchMap = order.supplierMatchMap || {};
          const entries = Array.isArray(order.discoverySuppliers) ?
            order.discoverySuppliers : [];

          const targets = [];
          for (const matchId of supplierMatchIds) {
            const meta = matchMap[matchId];
            const entry = entries.find((e) => e.supplierOrderId === matchId);
            if (!meta || !entry) {
              throw new HttpsError(
                  "not-found", "Selected supplier match not found.",
              );
            }
            targets.push({matchId, meta, entry});
          }

          const sOrderRefs = targets.map((t) =>
            tenantDoc(t.meta.supplierUid, "orders", t.matchId),
          );
          const quoteIds = targets.map((t) =>
            t.entry.quotationId ||
            deterministicId(orderId, t.meta.supplierUid, "quote"),
          );
          const bQuoteRefs = quoteIds.map((qid) =>
            tenantDoc(user.uid, "quotations", qid),
          );
          const sQuoteRefs = targets.map((t, i) =>
            tenantDoc(t.meta.supplierUid, "quotations", quoteIds[i]),
          );
          const [sOrderSnaps, bQuoteSnaps] = await Promise.all([
            Promise.all(sOrderRefs.map((r) => tx.get(r))),
            Promise.all(bQuoteRefs.map((r) => tx.get(r))),
          ]);

          const contactedQuoteIds = [];
          const nextEntries = entries.map((e) => Object.assign({}, e));

          targets.forEach((t, idx) => {
            const quoteId = quoteIds[idx];
            contactedQuoteIds.push(quoteId);
            const entryIdx = nextEntries.findIndex(
                (e) => e.supplierOrderId === t.matchId,
            );
            if (entryIdx >= 0) {
              nextEntries[entryIdx].discoveryStatus = "contacted";
              nextEntries[entryIdx].quotationId = quoteId;
              if (nextEntries[entryIdx].quotationStatus === "not_started") {
                nextEntries[entryIdx].quotationStatus = "requested";
              }
              nextEntries[entryIdx].contactedAtMs =
                nextEntries[entryIdx].contactedAtMs || nowMs;
            }
            if (!bQuoteSnaps[idx].exists) {
              const summaryText = notes || [
                order.modelNumber ? `Model: ${order.modelNumber}` : "",
                order.partNumber ? `Part: ${order.partNumber}` : "",
                order.brand ? `Brand: ${order.brand}` : "",
                order.description || "",
              ].filter(Boolean).join(" — ").slice(0, 2000);
              const qCommon = {
                quoteId,
                listingId: t.meta.listingId,
                itemId: t.meta.itemId,
                parentBuyerOrderId: orderId,
                buyerOrderRef: order.buyerOrderRef ||
                  `PO-${orderId.slice(0, 8).toUpperCase()}`,
                supplierOrderId: t.matchId,
                supplierOrderRef: t.meta.supplierOrderRef,
                buyerUid: user.uid,
                supplierUid: t.meta.supplierUid,
                requestedQuantity: order.quantity || 1,
                requirementSummary: summaryText,
                deliveryLocation: (order.deliveryAddress || "").slice(0, 200),
                requiredByDate,
                brand: t.entry.brand || order.brand || "",
                status: "requested",
                createdAt: serverNow,
              };
              tx.create(bQuoteRefs[idx], Object.assign({}, qCommon, {
                supplierCompanyName: t.entry.supplierCompanyName,
                productName: t.entry.productName,
                partNumber: t.entry.partNumber,
                informationSource: "none_yet",
              }));
              tx.create(sQuoteRefs[idx], Object.assign({}, qCommon, {
                buyerCompanyName: user.profile.companyName,
                productName: t.entry.productName,
                partNumber: t.entry.partNumber,
              }));
            }
            if (sOrderSnaps[idx].exists) {
              const sData = sOrderSnaps[idx].data();
              const sNextStatus = sData.status === "request_submitted" ?
                "supplier_contacted" : sData.status;
              tx.update(sOrderRefs[idx], {
                status: sNextStatus,
                discoveryStatus: "contacted",
                quotationId: quoteId,
                quotationStatus: sData.quotationStatus === "not_started" ?
                  "requested" : sData.quotationStatus,
                statusHistory: appendStatusHistory(
                    sData.statusHistory, sNextStatus, "buyer",
                    "Buyer requested quotation for this order.", nowMs,
                ),
                updatedAt: serverNow,
              });
            }
          });

          const nextStatus = computeBuyerWorkflowStatus(order, nextEntries);
          tx.update(bRef, {
            discoverySuppliers: nextEntries.map(sanitizeDiscoveryEntry),
            status: nextStatus,
            statusHistory: appendStatusHistory(
                order.statusHistory, nextStatus, "buyer",
                `Contacted ${targets.length} selected supplier(s).`, nowMs,
            ),
            updatedAt: serverNow,
          });
          const bAudit = auditEntry(user.uid, {
            actorUid: user.uid,
            actorRole: "buyer",
            action: "order.suppliers_contacted",
            resourceType: "order",
            resourceId: orderId,
          });
          tx.create(bAudit.ref, bAudit.data);

          return {
            success: true,
            orderId,
            status: nextStatus,
            quotationIds: contactedQuoteIds,
          };
        });
      },
  );
});

/**
 * Allows the assigned supplier to acknowledge/respond on their own assigned
 * supplier order request without auto-issuing quotes or deducting stock.
 */
exports.respondToSupplierOrderRequest = onCall(OPTIONS, async (request) => {
  const user = await authorizeRole(request, "orders:respond", "supplier");
  const data = request.data || {};
  validateRequestSize(data, 2000);
  validateObject(data, ["orderId", "decision", "notes",
    "supplierConfirmation"]);
  if (data.supplierConfirmation !== true) {
    throw new HttpsError(
        "failed-precondition", "Explicit supplier confirmation is required.",
    );
  }
  const orderId = requireHexId(data.orderId, "orderId");
  if (!["available", "unavailable", "decline"].includes(data.decision)) {
    throw new HttpsError("invalid-argument", "Invalid decision.");
  }
  const notes = optionalString(data.notes, "notes", 500) || "";
  await consumeRateLimit(user, "order_respond");

  return safely("respondToSupplierOrderRequest", async () => {
    const sRef = tenantDoc(user.uid, "orders", orderId);
    const nowMs = Date.now();
    const serverNow = FieldValue.serverTimestamp();

    return db.runTransaction(async (tx) => {
      const sSnap = await tx.get(sRef);
      if (!sSnap.exists) {
        auditDenied(user, "order", orderId);
        throw new HttpsError("not-found", "Assigned order request not found.");
      }
      const sOrder = sSnap.data();
      if (sOrder.supplierUid !== user.uid) {
        auditDenied(user, "order", orderId);
        throw new HttpsError("permission-denied", "Not your order request.");
      }
      if (!sOrder.parentBuyerOrderId) {
        throw new HttpsError(
            "failed-precondition", "Order uses the final acceptance workflow.",
        );
      }
      if (["confirmed", "rejected", "rejected_by_supplier", "cancelled"]
          .includes(sOrder.status)) {
        throw new HttpsError(
            "failed-precondition", "This request is already closed.",
        );
      }

      const bRef = tenantDoc(sOrder.buyerUid, "orders",
          sOrder.parentBuyerOrderId);
      const bSnap = await tx.get(bRef);
      if (!bSnap.exists || bSnap.data().buyerUid !== sOrder.buyerUid) {
        throw new HttpsError("failed-precondition", "Buyer order missing.");
      }
      const bOrder = bSnap.data();

      const isAvail = data.decision === "available";
      const nextSupplierStatus = isAvail ? "supplier_responded" : "rejected";
      const nextResponseStatus = isAvail ? "available" : data.decision;
      const nextDiscoveryStatus = isAvail ? "responded" : "declined";

      const entries = Array.isArray(bOrder.discoverySuppliers) ?
        bOrder.discoverySuppliers : [];
      const nextEntries = entries.map((e) => {
        if (e.supplierOrderId !== orderId) return e;
        return Object.assign({}, e, {
          discoveryStatus: nextDiscoveryStatus,
          supplierResponseStatus: nextResponseStatus,
          respondedAtMs: nowMs,
        });
      });
      const nextBuyerStatus = computeBuyerWorkflowStatus(bOrder, nextEntries);

      tx.update(sRef, {
        status: nextSupplierStatus,
        supplierResponseStatus: nextResponseStatus,
        discoveryStatus: nextDiscoveryStatus,
        supplierNotes: notes,
        respondedAt: serverNow,
        statusHistory: appendStatusHistory(
            sOrder.statusHistory, nextSupplierStatus, "supplier",
            isAvail ? "Supplier confirmed availability." :
              `Supplier marked ${data.decision}.`,
            nowMs,
        ),
        updatedAt: serverNow,
      });
      tx.update(bRef, {
        discoverySuppliers: nextEntries.map(sanitizeDiscoveryEntry),
        status: nextBuyerStatus,
        statusHistory: appendStatusHistory(
            bOrder.statusHistory, nextBuyerStatus, "supplier",
            `${sOrder.supplierCompanyName || "Supplier"} responded ` +
            `(${nextResponseStatus}).`,
            nowMs,
        ),
        updatedAt: serverNow,
      });
      const a1 = auditEntry(user.uid, {
        actorUid: user.uid,
        actorRole: "supplier",
        action: `order.supplier_${data.decision}`,
        resourceType: "order",
        resourceId: orderId,
      });
      const a2 = auditEntry(sOrder.buyerUid, {
        actorRole: "supplier",
        action: `order.supplier_${data.decision}`,
        resourceType: "order",
        resourceId: sOrder.parentBuyerOrderId,
      });
      tx.create(a1.ref, a1.data);
      tx.create(a2.ref, a2.data);

      return {
        success: true,
        orderId,
        status: nextSupplierStatus,
        supplierResponseStatus: nextResponseStatus,
      };
    });
  });
});

/**
 * Allows the assigned supplier to issue a stock-verified formal quotation
 * directly from their assigned Supplier Order record.
 */
exports.submitQuotationForSupplierOrder = onCall(OPTIONS, async (request) => {
  const user = await authorizeRole(request, "quotations:create", "supplier");
  const data = request.data || {};
  validateRequestSize(data, 6000);
  validateObject(data, [
    "idempotencyKey", "orderId", "unitPrice", "offeredQuantity",
    "currency", "deliveryCharges", "taxInfo", "termsAndConditions",
    "validUntilMs", "notes", "leadTimeDays", "supplierConfirmation",
  ]);
  if (data.supplierConfirmation !== true) {
    throw new HttpsError(
        "failed-precondition", "Explicit supplier confirmation is required.",
    );
  }
  const idempotencyKey = requiredString(
      data.idempotencyKey, "idempotencyKey", 128,
  );
  const orderId = requireHexId(data.orderId, "orderId");
  const validUntilMs = validateQuoteExpiry(data.validUntilMs, Date.now());
  if (typeof data.unitPrice !== "number" || !Number.isFinite(data.unitPrice) ||
      data.unitPrice <= 0 || data.unitPrice > 1e9) {
    throw new HttpsError("invalid-argument", "Invalid unitPrice.");
  }
  const unitPrice = round2(data.unitPrice);
  const offeredQuantity = intInRange(
      data.offeredQuantity, "offeredQuantity", 1, 1000000,
  );
  const currency = data.currency === undefined ? "INR" : data.currency;
  if (!CURRENCIES.includes(currency)) {
    throw new HttpsError("invalid-argument", "Invalid currency.");
  }
  const deliveryCharges = data.deliveryCharges === undefined ? 0 :
    Number(data.deliveryCharges);
  if (!Number.isFinite(deliveryCharges) || deliveryCharges < 0 ||
      deliveryCharges > 1e9) {
    throw new HttpsError("invalid-argument", "Invalid deliveryCharges.");
  }
  const cleanDelivery = round2(deliveryCharges);
  const leadTimeDays = intInRange(
      data.leadTimeDays === undefined ? 2 : data.leadTimeDays,
      "leadTimeDays", 0, 365,
  );
  const taxInfo = optionalString(data.taxInfo, "taxInfo", 200) || "";
  const termsAndConditions = optionalString(
      data.termsAndConditions, "termsAndConditions", 1000) || "";
  const notes = optionalString(data.notes, "notes", 500) || "";
  await consumeRateLimit(user, "quotation_respond");

  const idemPayload = {
    orderId, unitPrice, offeredQuantity, currency,
    deliveryCharges: cleanDelivery,
    leadTimeDays, validUntilMs, taxInfo, termsAndConditions, notes,
  };
  return withIdempotency(
      user, "quotation_respond", idempotencyKey, idemPayload, async () => {
        const sRef = tenantDoc(user.uid, "orders", orderId);
        const nowMs = Date.now();
        const serverNow = FieldValue.serverTimestamp();

        return db.runTransaction(async (tx) => {
          const sSnap = await tx.get(sRef);
          if (!sSnap.exists) {
            auditDenied(user, "order", orderId);
            throw new HttpsError("not-found", "Assigned order not found.");
          }
          const sOrder = sSnap.data();
          if (sOrder.supplierUid !== user.uid) {
            auditDenied(user, "order", orderId);
            throw new HttpsError("permission-denied", "Not your order.");
          }
          if (!sOrder.parentBuyerOrderId || !sOrder.itemId) {
            throw new HttpsError(
                "failed-precondition",
                "This order cannot receive a supplier quotation.",
            );
          }
          if (["confirmed", "rejected", "rejected_by_supplier", "cancelled",
            "awaiting_approval"].includes(sOrder.status)) {
            throw new HttpsError(
                "failed-precondition", "This order is already finalized.",
            );
          }
          if (offeredQuantity > (sOrder.quantity || 1)) {
            throw new HttpsError(
                "invalid-argument",
                "Offered quantity cannot exceed requested quantity.",
            );
          }

          const quoteId = sOrder.quotationId ||
            deterministicId(sOrder.parentBuyerOrderId, user.uid, "quote");
          const bOrderRef = tenantDoc(
              sOrder.buyerUid, "orders", sOrder.parentBuyerOrderId,
          );
          const itemRef = tenantDoc(user.uid, "inventory", sOrder.itemId);
          const bQuoteRef = tenantDoc(sOrder.buyerUid, "quotations", quoteId);
          const sQuoteRef = tenantDoc(user.uid, "quotations", quoteId);

          const [bOrderSnap, iSnap, bQSnap, sQSnap] = await Promise.all([
            tx.get(bOrderRef),
            tx.get(itemRef),
            tx.get(bQuoteRef),
            tx.get(sQuoteRef),
          ]);
          if (!bOrderSnap.exists ||
              bOrderSnap.data().buyerUid !== sOrder.buyerUid) {
            throw new HttpsError("failed-precondition", "Buyer order missing.");
          }
          const item = iSnap.exists ? iSnap.data() : null;
          if (!item || item.status !== "active" || item.quantity < 1) {
            throw new HttpsError(
                "failed-precondition",
                "Inventory item is out of stock or inactive.",
            );
          }
          const {cleaned, reserved} = summarizeActiveQuotes(
              item.activeQuotes, nowMs, quoteId,
          );
          const availableStock = item.quantity - reserved;
          if (offeredQuantity > availableStock) {
            throw new HttpsError(
                "failed-precondition",
                "Insufficient uncommitted stock available for this quotation.",
            );
          }
          if ((sQSnap.exists && sQSnap.data().status !== "requested") ||
              (bQSnap.exists && bQSnap.data().status !== "requested")) {
            throw new HttpsError(
                "failed-precondition", "Quotation was already issued.",
            );
          }

          const subtotalAmount = round2(unitPrice * offeredQuantity);
          const totalAmount = round2(subtotalAmount + cleanDelivery);
          cleaned[quoteId] = {quantity: offeredQuantity, validUntilMs};
          tx.update(itemRef, {activeQuotes: cleaned, updatedAt: serverNow});

          const qBase = {
            quoteId,
            listingId: sOrder.listingId || "",
            itemId: sOrder.itemId,
            parentBuyerOrderId: sOrder.parentBuyerOrderId,
            buyerOrderRef: sOrder.buyerOrderRef || "",
            supplierOrderId: orderId,
            supplierOrderRef: sOrder.supplierOrderRef || "",
            buyerUid: sOrder.buyerUid,
            supplierUid: user.uid,
            requestedQuantity: sOrder.quantity || 1,
            requirementSummary: sOrder.description || "",
            deliveryLocation: sOrder.deliveryAddress || "",
            brand: sOrder.brand || item.brand || "",
            productName: sOrder.matchedProductName || item.productName,
            partNumber: sOrder.matchedPartNumber || item.partNumber,
            status: "issued",
            quotedUnitPrice: unitPrice,
            quotedQuantity: offeredQuantity,
            subtotalAmount,
            deliveryCharges: cleanDelivery,
            totalAmount,
            currency,
            grade: item.grade,
            leadTimeDays,
            validUntilMs,
            taxInfo,
            termsAndConditions,
            notes,
            respondedAt: serverNow,
            updatedAt: serverNow,
            informationSource: "supplier_confirmed",
          };

          if (bQSnap.exists) {
            tx.update(bQuoteRef, qBase);
          } else {
            tx.create(bQuoteRef, Object.assign({}, qBase, {
              supplierCompanyName: sOrder.supplierCompanyName,
              createdAt: serverNow,
            }));
          }
          const sQPayload = Object.assign({}, qBase, {
            inventoryUnitPriceAtQuote: item.unitPrice,
          });
          if (sQSnap.exists) {
            tx.update(sQuoteRef, sQPayload);
          } else {
            tx.create(sQuoteRef, Object.assign({}, sQPayload, {
              buyerCompanyName: sOrder.buyerCompanyName,
              createdAt: serverNow,
            }));
          }

          const bOrder = bOrderSnap.data();
          const prevEntries = Array.isArray(bOrder.discoverySuppliers) ?
            bOrder.discoverySuppliers : [];
          const nextEntries = prevEntries.map((e) => {
            if (e.supplierOrderId !== orderId) return e;
            return Object.assign({}, e, {
              discoveryStatus: "quotation_received",
              supplierResponseStatus: "available",
              quotationId: quoteId,
              quotationStatus: "issued",
              quotedUnitPrice: unitPrice,
              quotedQuantity: offeredQuantity,
              deliveryCharges: cleanDelivery,
              totalAmount,
              currency,
              leadTimeDays,
              validUntilMs,
              taxInfo,
              termsAndConditions,
              respondedAtMs: nowMs,
            });
          });
          const nextBuyerStatus = computeBuyerWorkflowStatus(
              bOrder, nextEntries,
          );

          tx.update(sRef, {
            status: "quotation_received",
            supplierResponseStatus: "available",
            discoveryStatus: "quotation_received",
            quotationId: quoteId,
            quotationStatus: "issued",
            unitPrice,
            quotedQuantity: offeredQuantity,
            subtotalAmount,
            deliveryCharges: cleanDelivery,
            totalAmount,
            currency,
            leadTimeDays,
            validUntilMs,
            taxInfo,
            termsAndConditions,
            supplierNotes: notes,
            respondedAt: serverNow,
            statusHistory: appendStatusHistory(
                sOrder.statusHistory, "quotation_received", "supplier",
                "Supplier issued stock-verified quotation.", nowMs,
            ),
            updatedAt: serverNow,
          });
          tx.update(bOrderRef, {
            discoverySuppliers: nextEntries.map(sanitizeDiscoveryEntry),
            status: nextBuyerStatus,
            statusHistory: appendStatusHistory(
                bOrder.statusHistory, nextBuyerStatus, "supplier",
                `${sOrder.supplierCompanyName || "Supplier"} submitted quote.`,
                nowMs,
            ),
            updatedAt: serverNow,
          });

          const a1 = auditEntry(user.uid, {
            actorUid: user.uid,
            actorRole: "supplier",
            action: "quotation.issued",
            resourceType: "quotation",
            resourceId: quoteId,
          });
          const a2 = auditEntry(sOrder.buyerUid, {
            actorRole: "supplier",
            action: "quotation.updated",
            resourceType: "quotation",
            resourceId: quoteId,
          });
          tx.create(a1.ref, a1.data);
          tx.create(a2.ref, a2.data);

          return {
            success: true,
            orderId,
            quoteId,
            status: "quotation_received",
            totalAmount,
            currency,
          };
        });
      },
  );
});

/**
 * Step 4 of Approval Flow: Buyer selects and explicitly approves one received
 * supplier quotation inside their Buyer Order. Moves both buyer and chosen
 * supplier orders to `awaiting_approval` without deducting stock or paying.
 */
exports.approveOrderQuotation = onCall(OPTIONS, async (request) => {
  const user = await authorizeRole(request, "orders:create", "buyer");
  const data = request.data || {};
  validateRequestSize(data, 4000);
  validateObject(data, [
    "idempotencyKey", "orderId", "quoteId", "quantity",
    "deliveryAddress", "buyerConfirmation",
  ]);
  if (data.buyerConfirmation !== true) {
    throw new HttpsError(
        "failed-precondition", "Explicit buyer confirmation is required.",
    );
  }
  const idempotencyKey = requiredString(
      data.idempotencyKey, "idempotencyKey", 128,
  );
  const orderId = requireHexId(data.orderId, "orderId");
  const quoteId = requireHexId(data.quoteId, "quoteId");
  const quantity = intInRange(data.quantity, "quantity", 1, 1000000);
  const deliveryAddress = requiredString(
      data.deliveryAddress, "deliveryAddress", 500,
  );
  await consumeRateLimit(user, "order_create");

  const payload = {orderId, quoteId, quantity, deliveryAddress};
  return withIdempotency(
      user, "order_approve", idempotencyKey, payload, async () => {
        const bOrderRef = tenantDoc(user.uid, "orders", orderId);
        const bQuoteRef = tenantDoc(user.uid, "quotations", quoteId);
        const nowMs = Date.now();
        const serverNow = FieldValue.serverTimestamp();

        return db.runTransaction(async (tx) => {
          const [bOrderSnap, bQuoteSnap] = await Promise.all([
            tx.get(bOrderRef),
            tx.get(bQuoteRef),
          ]);
          if (!bOrderSnap.exists ||
              bOrderSnap.data().buyerUid !== user.uid) {
            auditDenied(user, "order", orderId);
            throw new HttpsError("not-found", "Buyer order not found.");
          }
          if (!bQuoteSnap.exists ||
              bQuoteSnap.data().buyerUid !== user.uid) {
            throw new HttpsError("not-found", "Quotation not found.");
          }
          const bOrder = bOrderSnap.data();
          const bq = bQuoteSnap.data();
          if (bq.parentBuyerOrderId !== orderId || !bq.supplierOrderId) {
            throw new HttpsError(
                "failed-precondition",
                "Quotation is not linked to this procurement order.",
            );
          }
          if (["confirmed", "awaiting_approval", "cancelled"]
              .includes(bOrder.status)) {
            throw new HttpsError(
                "failed-precondition",
                "This order already has an approved selection or is closed.",
            );
          }

          const sOrderRef = tenantDoc(
              bq.supplierUid, "orders", bq.supplierOrderId,
          );
          const sQuoteRef = tenantDoc(bq.supplierUid, "quotations", quoteId);
          const itemRef = tenantDoc(bq.supplierUid, "inventory", bq.itemId);
          const supUserRef = db.collection("users").doc(bq.supplierUid);

          const [sOrderSnap, sQuoteSnap, iSnap, pSnap] = await Promise.all([
            tx.get(sOrderRef),
            tx.get(sQuoteRef),
            tx.get(itemRef),
            tx.get(supUserRef),
          ]);
          if (!sOrderSnap.exists ||
              sOrderSnap.data().supplierUid !== bq.supplierUid) {
            throw new HttpsError(
                "failed-precondition", "Assigned supplier order missing.",
            );
          }
          const p = pSnap.exists ? pSnap.data() : null;
          const item = iSnap.exists ? iSnap.data() : null;
          const check = evaluateOrder({
            buyerQuote: bq,
            supplierQuote: sQuoteSnap.exists ? sQuoteSnap.data() : null,
            item,
            supplierActive: Boolean(p && p.role === "supplier" &&
              p.status === "active" && p.uid === bq.supplierUid),
            buyerUid: user.uid,
            quantity,
            nowMs,
          });

          const deliveryCharges = typeof bq.deliveryCharges === "number" &&
            Number.isFinite(bq.deliveryCharges) && bq.deliveryCharges >= 0 ?
            bq.deliveryCharges : 0;
          const subtotalAmount = round2(bq.quotedUnitPrice * quantity);
          const {cleaned} = summarizeActiveQuotes(
              item ? item.activeQuotes : null, nowMs, quoteId,
          );
          cleaned[quoteId] = {
            quantity,
            validUntilMs: Math.max(
                Number(bq.validUntilMs || 0),
                nowMs + 7 * 24 * 60 * 60 * 1000,
            ),
          };
          tx.update(itemRef, {activeQuotes: cleaned, updatedAt: serverNow});

          const entries = Array.isArray(bOrder.discoverySuppliers) ?
            bOrder.discoverySuppliers : [];
          const nextEntries = entries.map((e) => {
            if (e.supplierOrderId === bq.supplierOrderId) {
              return Object.assign({}, e, {
                discoveryStatus: "selected",
                quotationStatus: "ordered",
              });
            }
            return e;
          });

          const sharedSelection = {
            status: "awaiting_approval",
            buyerApproved: true,
            buyerApprovedAtMs: nowMs,
            quoteId,
            itemId: bq.itemId,
            quantity,
            unitPrice: bq.quotedUnitPrice,
            subtotalAmount,
            deliveryCharges,
            totalAmount: check.totalAmount,
            currency: bq.currency,
            leadTimeDays: bq.leadTimeDays,
            taxInfo: bq.taxInfo || "",
            termsAndConditions: bq.termsAndConditions || "",
            deliveryAddress,
            paymentStatus: "not_started",
            updatedAt: serverNow,
          };

          tx.update(bOrderRef, Object.assign({}, sharedSelection, {
            selectedQuoteId: quoteId,
            selectedSupplierOrderId: bq.supplierOrderId,
            supplierCompanyName: bq.supplierCompanyName || "",
            discoverySuppliers: nextEntries.map(sanitizeDiscoveryEntry),
            statusHistory: appendStatusHistory(
                bOrder.statusHistory, "awaiting_approval", "buyer",
                `Buyer selected and approved quote from ` +
                `${bq.supplierCompanyName || "supplier"}; ` +
                `awaiting supplier confirmation.`,
                nowMs,
            ),
          }));

          const sOrderData = sOrderSnap.data();
          tx.update(sOrderRef, Object.assign({}, sharedSelection, {
            quotationStatus: "ordered",
            discoveryStatus: "selected",
            statusHistory: appendStatusHistory(
                sOrderData.statusHistory, "awaiting_approval", "buyer",
                "Buyer approved your quotation; awaiting your confirmation.",
                nowMs,
            ),
          }));

          const qOrdered = {
            status: "ordered",
            orderId: bq.supplierOrderId,
            parentBuyerOrderId: orderId,
          };
          tx.update(bQuoteRef, qOrdered);
          tx.update(sQuoteRef, qOrdered);

          const a1 = auditEntry(user.uid, {
            actorUid: user.uid,
            actorRole: "buyer",
            action: "order.buyer_approved",
            resourceType: "order",
            resourceId: orderId,
          });
          const a2 = auditEntry(bq.supplierUid, {
            actorRole: "buyer",
            action: "order.awaiting_supplier_confirmation",
            resourceType: "order",
            resourceId: bq.supplierOrderId,
          });
          tx.create(a1.ref, a1.data);
          tx.create(a2.ref, a2.data);

          return {
            success: true,
            orderId,
            supplierOrderId: bq.supplierOrderId,
            quoteId,
            status: "awaiting_approval",
            paymentStatus: "not_started",
            totalAmount: check.totalAmount,
            currency: bq.currency,
          };
        });
      },
  );
});

/**
 * Allows an authenticated buyer to cancel an unconfirmed procurement request.
 */
exports.cancelBuyerOrderRequest = onCall(OPTIONS, async (request) => {
  const user = await authorizeRole(request, "orders:create", "buyer");
  const data = request.data || {};
  validateRequestSize(data, 2000);
  validateObject(data, ["orderId", "reason", "buyerConfirmation"]);
  if (data.buyerConfirmation !== true) {
    throw new HttpsError(
        "failed-precondition", "Explicit buyer confirmation is required.",
    );
  }
  const orderId = requireHexId(data.orderId, "orderId");
  const reason = optionalString(data.reason, "reason", 500) ||
    "Cancelled by buyer.";
  await consumeRateLimit(user, "order_respond");

  return safely("cancelBuyerOrderRequest", async () => {
    const bRef = tenantDoc(user.uid, "orders", orderId);
    const nowMs = Date.now();
    const serverNow = FieldValue.serverTimestamp();

    return db.runTransaction(async (tx) => {
      const bSnap = await tx.get(bRef);
      if (!bSnap.exists || bSnap.data().buyerUid !== user.uid) {
        auditDenied(user, "order", orderId);
        throw new HttpsError("not-found", "Order not found.");
      }
      const order = bSnap.data();
      if (order.status === "cancelled") {
        return {success: true, orderId, status: "cancelled"};
      }
      if (order.status === "confirmed") {
        throw new HttpsError(
            "failed-precondition", "Confirmed orders cannot be cancelled here.",
        );
      }
      const matchMap = order.supplierMatchMap || {};
      const matchEntries = Object.values(matchMap);
      const sOrderRefs = matchEntries.map((m) =>
        tenantDoc(m.supplierUid, "orders", m.supplierOrderId),
      );
      const sSnaps = await Promise.all(sOrderRefs.map((r) => tx.get(r)));

      tx.update(bRef, {
        status: "cancelled",
        cancellationReason: reason,
        statusHistory: appendStatusHistory(
            order.statusHistory, "cancelled", "buyer", reason, nowMs,
        ),
        updatedAt: serverNow,
      });
      sSnaps.forEach((snap, idx) => {
        if (!snap.exists) return;
        const sData = snap.data();
        if (sData.status === "confirmed" || sData.status === "cancelled") {
          return;
        }
        tx.update(sOrderRefs[idx], {
          status: "cancelled",
          cancellationReason: reason,
          statusHistory: appendStatusHistory(
              sData.statusHistory, "cancelled", "buyer", reason, nowMs,
          ),
          updatedAt: serverNow,
        });
        const sAudit = auditEntry(matchEntries[idx].supplierUid, {
          actorRole: "buyer",
          action: "order.cancelled",
          resourceType: "order",
          resourceId: matchEntries[idx].supplierOrderId,
        });
        tx.create(sAudit.ref, sAudit.data);
      });
      const bAudit = auditEntry(user.uid, {
        actorUid: user.uid,
        actorRole: "buyer",
        action: "order.cancelled",
        resourceType: "order",
        resourceId: orderId,
      });
      tx.create(bAudit.ref, bAudit.data);

      return {success: true, orderId, status: "cancelled"};
    });
  });
});

module.exports = {
  sanitizeDiscoveryEntry,
  computeBuyerWorkflowStatus,
  appendStatusHistory,
  updateMyPresence: exports.updateMyPresence,
  createBuyerOrderRequest: exports.createBuyerOrderRequest,
  refreshOrderDiscovery: exports.refreshOrderDiscovery,
  contactOrderSuppliers: exports.contactOrderSuppliers,
  respondToSupplierOrderRequest: exports.respondToSupplierOrderRequest,
  submitQuotationForSupplierOrder: exports.submitQuotationForSupplierOrder,
  approveOrderQuotation: exports.approveOrderQuotation,
  cancelBuyerOrderRequest: exports.cancelBuyerOrderRequest,
};
