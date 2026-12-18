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
const {getTenantCollection} = require("../security/tenant");
const {writeAuditLog} = require("../security/audit");
const {
  CURRENCIES,
  round2,
  intInRange,
  normalizeCode,
  tokenize,
  validateInventoryInput,
  buildListing,
  publicListingView,
  availabilityFromQuantity,
  validateQuoteExpiry,
  summarizeActiveQuotes,
  evaluateOrder,
} = require("./logic");
const {
  deterministicId,
  requireHexId,
  tenantDoc,
  auditEntry,
  loadActiveSupplier,
  withIdempotency,
} = require("./store");
const procurement = require("./procurement");

const db = getFirestore();
const ENFORCE_APP_CHECK = process.env.PARTBRIDGE_ENFORCE_APP_CHECK === "true";
const OPTIONS = {region: "asia-south1", maxInstances: 10,
  enforceAppCheck: ENFORCE_APP_CHECK};
const LISTINGS = "marketplace_listings";

/**
 * Best-effort audit record for authorization or cross-tenant denials.
 * @param {object} user Trusted user context.
 * @param {string} resourceType Resource category.
 * @param {string|undefined} resourceId Optional resource ID.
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
 * Authenticates the caller and requires a role and permission.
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
 * Converts unexpected errors into a safe generic error.
 * @param {string} label Log label.
 * @param {Function} fn Async work.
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
 * Removes server-only fields and converts timestamps for API output.
 * @param {string} id Document ID.
 * @param {object} data Stored data.
 * @return {object} Safe record.
 */
function safeRecord(id, data) {
  const hidden = [
    "buyerUid",
    "supplierUid",
    "requestHash",
    "inventoryUnitPriceAtQuote",
    "activeQuotes",
    "supplierMatchMap",
    "itemId",
  ];
  const out = {id};
  Object.keys(data).forEach((key) => {
    if (hidden.includes(key)) return;
    if (key === "discoverySuppliers" && Array.isArray(data[key])) {
      out[key] = data[key].map(procurement.sanitizeDiscoveryEntry);
      return;
    }
    const v = data[key];
    out[key] = v && typeof v.toMillis === "function" ? v.toMillis() : v;
  });
  if (out.status === "issued" && out.validUntilMs <= Date.now()) {
    out.status = "expired";
  }
  return out;
}

exports.upsertInventoryItem = onCall(OPTIONS, async (request) => {
  const user = await authorizeRole(request, "inventory:manage", "supplier");
  const data = request.data;
  validateRequestSize(data, 20000);
  const clean = validateInventoryInput(data);
  const isUpdate = data.itemId !== undefined;
  let itemId;
  if (isUpdate) {
    itemId = requireHexId(data.itemId, "itemId");
  } else {
    const key = requiredString(data.idempotencyKey, "idempotencyKey", 128);
    itemId = deterministicId(user.uid, "inventory", key);
  }
  await consumeRateLimit(user, "inventory_write");

  return safely("upsertInventoryItem", async () => {
    const itemRef = tenantDoc(user.uid, "inventory", itemId);
    const listingId = deterministicId(user.uid, "listing", itemId);
    const listingRef = db.collection(LISTINGS).doc(listingId);
    const requestHash = deterministicId(JSON.stringify(clean));
    const shouldList = clean.listed && clean.status === "active";

    await db.runTransaction(async (tx) => {
      const snap = await tx.get(itemRef);
      if (isUpdate && !snap.exists) {
        auditDenied(user, "inventory_item", itemId);
        throw new HttpsError("not-found", "Inventory item not found.");
      }
      if (!isUpdate && snap.exists) {
        if (snap.data().requestHash !== requestHash) {
          throw new HttpsError(
              "already-exists", "This request key is already used.");
        }
        return;
      }
      const record = Object.assign({}, clean, {
        itemId, supplierUid: user.uid, listingId,
        updatedAt: FieldValue.serverTimestamp(),
      });
      if (isUpdate) {
        tx.update(itemRef, record);
      } else {
        record.requestHash = requestHash;
        record.createdAt = FieldValue.serverTimestamp();
        tx.create(itemRef, record);
      }
      if (shouldList) {
        const listing = buildListing(
            Object.assign({itemId}, clean), user.profile);
        listing.listingId = listingId;
        listing.updatedAt = FieldValue.serverTimestamp();
        tx.set(listingRef, listing);
      } else {
        tx.delete(listingRef);
      }
      const audit = auditEntry(user.uid, {
        actorUid: user.uid, actorRole: "supplier",
        action: isUpdate ? "inventory.updated" : "inventory.created",
        resourceType: "inventory_item", resourceId: itemId,
      });
      tx.create(audit.ref, audit.data);
    });
    return {success: true, itemId, listed: shouldList};
  });
});

exports.searchCatalogue = onCall(OPTIONS, async (request) => {
  const user = await authorizeRole(request, "marketplace:search", "buyer");
  const data = request.data;
  validateRequestSize(data, 2000);
  validateObject(data, [
    "partNumber", "machineModel", "brand", "keywords", "limit"]);
  const partNumber = optionalString(data.partNumber, "partNumber", 80);
  const machineModel = optionalString(data.machineModel, "machineModel", 80);
  const brand = optionalString(data.brand, "brand", 80);
  const keywords = optionalString(data.keywords, "keywords", 200);
  const limit = data.limit === undefined ? 10 :
    intInRange(data.limit, "limit", 1, 20);
  if (!partNumber && !machineModel && !brand && !keywords) {
    throw new HttpsError("invalid-argument", "Provide a search term.");
  }
  await consumeRateLimit(user, "catalogue_search");

  return safely("searchCatalogue", async () => {
    const col = db.collection(LISTINGS);
    const jobs = [];
    const code = (v, f) => {
      const c = normalizeCode(v);
      if (!c) throw new HttpsError("invalid-argument", `Invalid ${f}.`);
      return c;
    };
    if (partNumber) {
      jobs.push({reason: "part_number", weight: 100,
        q: col.where("partNumberNorm", "==", code(partNumber, "partNumber"))
            .limit(50)});
    }
    if (machineModel) {
      jobs.push({reason: "machine_model", weight: 60,
        q: col.where("compatibleModelsNorm", "array-contains",
            code(machineModel, "machineModel")).limit(50)});
    }
    if (brand) {
      jobs.push({reason: "brand", weight: 20,
        q: col.where("brandNorm", "==", code(brand, "brand")).limit(50)});
    }
    const tokens = tokenize(keywords, 10);
    if (tokens.length > 0) {
      jobs.push({reason: "keyword", weight: 0,
        q: col.where("searchTokens", "array-contains-any", tokens)
            .limit(50)});
    }
    const snaps = await Promise.all(jobs.map((j) => j.q.get()));
    const found = new Map();
    snaps.forEach((snap, i) => {
      snap.forEach((doc) => {
        const listing = doc.data();
        if (listing.status !== "approved" ||
            listing.supplierUid === user.uid) return;
        const entry = found.get(doc.id) ||
          {listing, score: 0, reasons: new Set()};
        entry.score += jobs[i].weight;
        if (jobs[i].reason === "keyword") {
          const hits = tokens.filter(
              (t) => listing.searchTokens.includes(t)).length;
          entry.score += hits * 10;
        }
        entry.reasons.add(jobs[i].reason);
        found.set(doc.id, entry);
      });
    });
    const supplierUids = [...new Set(
        [...found.values()].map((e) => e.listing.supplierUid),
    )];
    const supplierChecks = await Promise.all(
        supplierUids.map(async (uid) => [uid, await loadActiveSupplier(uid)]),
    );
    const activeSupplierMap = new Map(
        supplierChecks.filter(([, p]) => p !== null),
    );
    const results = [...found.entries()]
        .filter(([, e]) => activeSupplierMap.has(e.listing.supplierUid))
        .map(([id, e]) => {
          const penalty = e.listing.availability === "out_of_stock" ? 50 : 0;
          const supplierProfile = activeSupplierMap.get(e.listing.supplierUid);
          return Object.assign(
              publicListingView(id, e.listing, supplierProfile), {
                matchReasons: [...e.reasons],
                relevance: e.score - penalty,
              });
        }).sort((a, b) => b.relevance - a.relevance).slice(0, limit);
    return {success: true, informationSource: "catalogue", results};
  });
});

exports.requestQuotations = onCall(OPTIONS, async (request) => {
  const user = await authorizeRole(request, "quotations:request", "buyer");
  const data = request.data;
  validateRequestSize(data, 8000);
  validateObject(data, [
    "idempotencyKey", "listingIds", "quantity", "requirementSummary",
    "deliveryLocation", "requiredByDate", "buyerConfirmation"]);
  if (data.buyerConfirmation !== true) {
    throw new HttpsError(
        "failed-precondition",
        "Explicit buyer confirmation is required.",
    );
  }
  const key = requiredString(data.idempotencyKey, "idempotencyKey", 128);
  if (!Array.isArray(data.listingIds) || data.listingIds.length < 1 ||
      data.listingIds.length > 10) {
    throw new HttpsError("invalid-argument", "Choose 1 to 10 listings.");
  }
  const listingIds = [...new Set(data.listingIds.map(
      (id) => requireHexId(id, "listingId")))].sort();
  const quantity = intInRange(data.quantity, "quantity", 1, 1000000);
  const requirementSummary = requiredString(
      data.requirementSummary, "requirementSummary", 2000);
  const deliveryLocation = requiredString(
      data.deliveryLocation, "deliveryLocation", 200);
  const requiredByDate = optionalString(
      data.requiredByDate, "requiredByDate", 10);
  if (requiredByDate !== null &&
      (!/^\d{4}-\d{2}-\d{2}$/.test(requiredByDate) ||
       Number.isNaN(Date.parse(requiredByDate)))) {
    throw new HttpsError("invalid-argument", "Invalid requiredByDate.");
  }
  await consumeRateLimit(user, "quotation_request");

  const payload = {listingIds, quantity, requirementSummary,
    deliveryLocation, requiredByDate};
  return withIdempotency(user, "quotation_request", key, payload, async () => {
    const snaps = await Promise.all(
        listingIds.map((id) => db.collection(LISTINGS).doc(id).get()));
    const targets = [];
    for (let i = 0; i < snaps.length; i++) {
      const listing = snaps[i].exists ? snaps[i].data() : null;
      const supplier = listing && listing.status === "approved" ?
        await loadActiveSupplier(listing.supplierUid) : null;
      const itemSnap = supplier && listing.itemId ?
        await tenantDoc(listing.supplierUid, "inventory", listing.itemId)
            .get() :
        null;
      const item = itemSnap && itemSnap.exists ? itemSnap.data() : null;
      if (!supplier || listing.supplierUid === user.uid ||
          !item || item.status !== "active" || item.listed !== true) {
        throw new HttpsError(
            "failed-precondition", "A selected listing is unavailable.");
      }
      targets.push({listingId: listingIds[i], listing, supplier});
    }
    const quotations = [];
    for (const t of targets) {
      const quoteId = deterministicId(user.uid, key, t.listingId);
      const supplierUid = t.listing.supplierUid;
      const bRef = tenantDoc(user.uid, "quotations", quoteId);
      const sRef = tenantDoc(supplierUid, "quotations", quoteId);
      const common = {
        quoteId, listingId: t.listingId, itemId: t.listing.itemId,
        buyerUid: user.uid, supplierUid, requestedQuantity: quantity,
        requirementSummary, deliveryLocation, requiredByDate,
        brand: t.listing.brand || "",
        status: "requested", createdAt: FieldValue.serverTimestamp(),
      };
      await db.runTransaction(async (tx) => {
        const [b, s] = await Promise.all([tx.get(bRef), tx.get(sRef)]);
        if (b.exists || s.exists) return;
        tx.create(bRef, Object.assign({}, common, {
          supplierCompanyName: t.supplier.companyName,
          productName: t.listing.productName,
          partNumber: t.listing.partNumber,
          informationSource: "none_yet",
        }));
        tx.create(sRef, Object.assign({}, common, {
          buyerCompanyName: user.profile.companyName,
          productName: t.listing.productName,
          partNumber: t.listing.partNumber,
        }));
        const a1 = auditEntry(user.uid, {
          actorUid: user.uid, actorRole: "buyer",
          action: "quotation.requested",
          resourceType: "quotation", resourceId: quoteId});
        const a2 = auditEntry(supplierUid, {
          actorRole: "buyer", action: "quotation.received",
          resourceType: "quotation", resourceId: quoteId});
        tx.create(a1.ref, a1.data);
        tx.create(a2.ref, a2.data);
      });
      quotations.push({
        quoteId, supplierCompanyName: t.supplier.companyName,
        productName: t.listing.productName, status: "requested"});
    }
    return {success: true, quotations};
  });
});

exports.respondToQuotation = onCall(OPTIONS, async (request) => {
  const user = await authorizeRole(request, "quotations:create", "supplier");
  const data = request.data;
  validateRequestSize(data, 6000);
  validateObject(data, [
    "idempotencyKey", "quoteId", "decision", "unitPrice", "offeredQuantity",
    "currency", "deliveryCharges", "taxInfo", "termsAndConditions",
    "validUntilMs", "notes", "leadTimeDays", "supplierConfirmation",
  ]);
  if (data.supplierConfirmation !== true) {
    throw new HttpsError(
        "failed-precondition",
        "Explicit supplier confirmation is required.",
    );
  }
  const quoteId = requireHexId(data.quoteId, "quoteId");
  if (!["quote", "decline"].includes(data.decision)) {
    throw new HttpsError("invalid-argument", "Invalid decision.");
  }
  const notes = optionalString(data.notes, "notes", 500) || "";
  const taxInfo = optionalString(data.taxInfo, "taxInfo", 200) || "";
  const termsAndConditions = optionalString(
      data.termsAndConditions, "termsAndConditions", 1000) || "";
  let validUntilMs = null;
  let leadOverride = null;
  let unitPriceOverride = null;
  let offeredQuantityOverride = null;
  let currencyOverride = null;
  let deliveryCharges = 0;
  if (data.decision === "quote") {
    validUntilMs = validateQuoteExpiry(data.validUntilMs, Date.now());
    if (data.leadTimeDays !== undefined) {
      leadOverride = intInRange(data.leadTimeDays, "leadTimeDays", 0, 365);
    }
    if (data.unitPrice !== undefined) {
      if (typeof data.unitPrice !== "number" ||
          !Number.isFinite(data.unitPrice) ||
          data.unitPrice <= 0 || data.unitPrice > 1e9) {
        throw new HttpsError("invalid-argument", "Invalid unitPrice.");
      }
      unitPriceOverride = round2(data.unitPrice);
    }
    if (data.offeredQuantity !== undefined) {
      offeredQuantityOverride = intInRange(
          data.offeredQuantity, "offeredQuantity", 1, 1000000);
    }
    if (data.currency !== undefined) {
      if (!CURRENCIES.includes(data.currency)) {
        throw new HttpsError("invalid-argument", "Invalid currency.");
      }
      currencyOverride = data.currency;
    }
    if (data.deliveryCharges !== undefined) {
      if (typeof data.deliveryCharges !== "number" ||
          !Number.isFinite(data.deliveryCharges) ||
          data.deliveryCharges < 0 || data.deliveryCharges > 1e9) {
        throw new HttpsError("invalid-argument", "Invalid deliveryCharges.");
      }
      deliveryCharges = round2(data.deliveryCharges);
    }
  }
  const idempotencyKey = data.idempotencyKey !== undefined ?
    requiredString(data.idempotencyKey, "idempotencyKey", 128) : null;
  await consumeRateLimit(user, "quotation_respond");

  const runResponseTx = async () => {
    const sRef = tenantDoc(user.uid, "quotations", quoteId);
    return db.runTransaction(async (tx) => {
      const sSnap = await tx.get(sRef);
      if (!sSnap.exists) {
        auditDenied(user, "quotation", quoteId);
        throw new HttpsError("not-found", "Quotation request not found.");
      }
      const sq = sSnap.data();
      if (sq.supplierUid !== user.uid) {
        throw new HttpsError("permission-denied", "Not your quotation.");
      }
      if (sq.status !== "requested") {
        throw new HttpsError(
            "failed-precondition", "This request was already answered.");
      }
      const nowMs = Date.now();
      const todayUtc = new Date(nowMs).toISOString().slice(0, 10);
      if ((typeof sq.requiredByDate === "string" &&
           sq.requiredByDate.length === 10 &&
           sq.requiredByDate < todayUtc) ||
          (sq.expiresAt && typeof sq.expiresAt.toMillis === "function" &&
           sq.expiresAt.toMillis() <= nowMs)) {
        throw new HttpsError(
            "failed-precondition", "This quotation request has expired.");
      }
      const bRef = tenantDoc(sq.buyerUid, "quotations", quoteId);
      const itemRef = tenantDoc(user.uid, "inventory", sq.itemId);
      const hasLinkedOrders = Boolean(
          sq.parentBuyerOrderId && sq.supplierOrderId,
      );
      const sOrderRef = hasLinkedOrders ?
        tenantDoc(user.uid, "orders", sq.supplierOrderId) : null;
      const bOrderRef = hasLinkedOrders ?
        tenantDoc(sq.buyerUid, "orders", sq.parentBuyerOrderId) : null;
      const reads = [tx.get(bRef), tx.get(itemRef)];
      if (hasLinkedOrders) {
        reads.push(tx.get(sOrderRef), tx.get(bOrderRef));
      }
      const [bSnap, iSnap, sOrderSnap, bOrderSnap] = await Promise.all(reads);
      if (!bSnap.exists || bSnap.data().buyerUid !== sq.buyerUid ||
          bSnap.data().supplierUid !== user.uid) {
        throw new HttpsError("failed-precondition", "Request is inconsistent.");
      }
      const now = FieldValue.serverTimestamp();
      let update;
      let sUpdate;
      let action;
      if (data.decision === "decline") {
        update = {status: "declined", notes, respondedAt: now, updatedAt: now};
        sUpdate = update;
        action = "quotation.declined";
      } else {
        const item = iSnap.exists ? iSnap.data() : null;
        if (!item || item.status !== "active" || item.quantity < 1) {
          throw new HttpsError(
              "failed-precondition",
              "Product is not available. Decline the request instead.");
        }
        const {cleaned, reserved} = summarizeActiveQuotes(
            item.activeQuotes, nowMs, quoteId);
        const availableStock = item.quantity - reserved;
        if (availableStock < 1) {
          throw new HttpsError(
              "failed-precondition",
              "Insufficient uncommitted stock available for this quotation.");
        }
        if (offeredQuantityOverride !== null &&
            offeredQuantityOverride > sq.requestedQuantity) {
          throw new HttpsError(
              "invalid-argument",
              "Offered quantity cannot exceed requested quantity.");
        }
        const quotedQuantity = offeredQuantityOverride === null ?
          Math.min(sq.requestedQuantity, availableStock) :
          offeredQuantityOverride;
        if (quotedQuantity > availableStock) {
          throw new HttpsError(
              "failed-precondition",
              "Insufficient uncommitted stock available for this quotation.");
        }
        const quotedUnitPrice = unitPriceOverride === null ?
          item.unitPrice : unitPriceOverride;
        const currency = currencyOverride || item.currency || "INR";
        const leadTimeDays = leadOverride === null ?
          item.leadTimeDays : leadOverride;
        const subtotalAmount = round2(quotedUnitPrice * quotedQuantity);
        const totalAmount = round2(subtotalAmount + deliveryCharges);
        cleaned[quoteId] = {quantity: quotedQuantity, validUntilMs};
        tx.update(itemRef, {activeQuotes: cleaned, updatedAt: now});
        update = {
          status: "issued",
          quotedUnitPrice,
          quotedQuantity,
          subtotalAmount,
          deliveryCharges,
          totalAmount,
          currency,
          grade: item.grade,
          leadTimeDays,
          validUntilMs,
          taxInfo,
          termsAndConditions,
          notes,
          respondedAt: now,
          updatedAt: now,
          informationSource: "supplier_confirmed",
        };
        sUpdate = Object.assign(
            {}, update, {inventoryUnitPriceAtQuote: item.unitPrice});
        action = "quotation.issued";
      }
      tx.update(sRef, sUpdate);
      tx.update(bRef, update);
      if (hasLinkedOrders && sOrderSnap && sOrderSnap.exists &&
          bOrderSnap && bOrderSnap.exists) {
        const sOrd = sOrderSnap.data();
        const bOrd = bOrderSnap.data();
        const declined = data.decision === "decline";
        const nextSOrdStatus = declined ? "rejected" : "quotation_received";
        const sOrdPatch = {
          status: nextSOrdStatus,
          quotationStatus: declined ? "declined" : "issued",
          supplierResponseStatus: declined ? "declined" : "available",
          discoveryStatus: declined ? "declined" : "quotation_received",
          respondedAt: now,
          updatedAt: now,
          statusHistory: procurement.appendStatusHistory(
              sOrd.statusHistory, nextSOrdStatus, "supplier",
              declined ? "Supplier declined quotation." :
                "Supplier issued quotation.", nowMs,
          ),
        };
        if (!declined) {
          Object.assign(sOrdPatch, {
            unitPrice: update.quotedUnitPrice,
            quotedQuantity: update.quotedQuantity,
            subtotalAmount: update.subtotalAmount,
            deliveryCharges: update.deliveryCharges,
            totalAmount: update.totalAmount,
            currency: update.currency,
            leadTimeDays: update.leadTimeDays,
            validUntilMs: update.validUntilMs,
            taxInfo: update.taxInfo,
            termsAndConditions: update.termsAndConditions,
          });
        }
        tx.update(sOrderRef, sOrdPatch);
        const entries = Array.isArray(bOrd.discoverySuppliers) ?
          bOrd.discoverySuppliers : [];
        const nextEntries = entries.map((e) => {
          if (e.supplierOrderId !== sq.supplierOrderId) return e;
          return Object.assign({}, e, {
            discoveryStatus: declined ? "declined" : "quotation_received",
            supplierResponseStatus: declined ? "declined" : "available",
            quotationId: quoteId,
            quotationStatus: declined ? "declined" : "issued",
            respondedAtMs: nowMs,
          }, declined ? {} : {
            quotedUnitPrice: update.quotedUnitPrice,
            quotedQuantity: update.quotedQuantity,
            deliveryCharges: update.deliveryCharges,
            totalAmount: update.totalAmount,
            currency: update.currency,
            leadTimeDays: update.leadTimeDays,
            validUntilMs: update.validUntilMs,
            taxInfo: update.taxInfo,
            termsAndConditions: update.termsAndConditions,
          });
        });
        const nextBOrdStatus = procurement.computeBuyerWorkflowStatus(
            bOrd, nextEntries,
        );
        tx.update(bOrderRef, {
          discoverySuppliers: nextEntries.map(
              procurement.sanitizeDiscoveryEntry,
          ),
          status: nextBOrdStatus,
          statusHistory: procurement.appendStatusHistory(
              bOrd.statusHistory, nextBOrdStatus, "supplier",
              declined ? "Supplier declined quotation." :
                "Supplier issued quotation.", nowMs,
          ),
          updatedAt: now,
        });
      }
      const a1 = auditEntry(user.uid, {
        actorUid: user.uid, actorRole: "supplier", action,
        resourceType: "quotation", resourceId: quoteId});
      const a2 = auditEntry(sq.buyerUid, {
        actorRole: "supplier", action: "quotation.updated",
        resourceType: "quotation", resourceId: quoteId});
      tx.create(a1.ref, a1.data);
      tx.create(a2.ref, a2.data);
      return {success: true, quoteId, status: update.status};
    });
  };

  if (idempotencyKey !== null) {
    const idemPayload = {
      quoteId, decision: data.decision, unitPriceOverride,
      offeredQuantityOverride, currencyOverride, deliveryCharges,
      taxInfo, termsAndConditions, validUntilMs, notes, leadOverride,
    };
    return withIdempotency(
        user, "quotation_respond", idempotencyKey, idemPayload, runResponseTx);
  }
  return safely("respondToQuotation", runResponseTx);
});

exports.placeOrder = onCall(OPTIONS, async (request) => {
  const user = await authorizeRole(request, "orders:create", "buyer");
  const data = request.data;
  validateRequestSize(data, 4000);
  validateObject(data, [
    "idempotencyKey", "quoteId", "quantity", "deliveryAddress",
    "buyerConfirmation"]);
  if (data.buyerConfirmation !== true) {
    throw new HttpsError(
        "failed-precondition", "Explicit buyer confirmation is required.");
  }
  const key = requiredString(data.idempotencyKey, "idempotencyKey", 128);
  const quoteId = requireHexId(data.quoteId, "quoteId");
  const quantity = intInRange(data.quantity, "quantity", 1, 1000000);
  const deliveryAddress = requiredString(
      data.deliveryAddress, "deliveryAddress", 500);
  await consumeRateLimit(user, "order_create");

  const payload = {quoteId, quantity, deliveryAddress};
  return withIdempotency(user, "order_create", key, payload, async () => {
    const bRef = tenantDoc(user.uid, "quotations", quoteId);
    const orderId = deterministicId(user.uid, "order", quoteId);
    return db.runTransaction(async (tx) => {
      const bSnap = await tx.get(bRef);
      if (!bSnap.exists) {
        throw new HttpsError("not-found", "Quotation not found.");
      }
      const bq = bSnap.data();
      const sRef = tenantDoc(bq.supplierUid, "quotations", quoteId);
      const itemRef = tenantDoc(bq.supplierUid, "inventory", bq.itemId);
      const userRef = db.collection("users").doc(bq.supplierUid);
      const [sSnap, iSnap, pSnap] = await Promise.all(
          [tx.get(sRef), tx.get(itemRef), tx.get(userRef)]);
      const p = pSnap.exists ? pSnap.data() : null;
      const item = iSnap.exists ? iSnap.data() : null;
      const check = evaluateOrder({
        buyerQuote: bq,
        supplierQuote: sSnap.exists ? sSnap.data() : null,
        item,
        supplierActive: !!p && p.role === "supplier" &&
          p.status === "active" && p.uid === bq.supplierUid,
        buyerUid: user.uid, quantity, nowMs: Date.now(),
      });
      const deliveryCharges = typeof bq.deliveryCharges === "number" &&
        Number.isFinite(bq.deliveryCharges) && bq.deliveryCharges >= 0 ?
        bq.deliveryCharges : 0;
      const subtotalAmount = round2(bq.quotedUnitPrice * quantity);
      const {cleaned} = summarizeActiveQuotes(
          item ? item.activeQuotes : null, Date.now(), quoteId);
      cleaned[quoteId] = {
        quantity,
        validUntilMs: Math.max(
            Number(bq.validUntilMs || 0),
            Date.now() + 7 * 24 * 60 * 60 * 1000,
        ),
      };
      tx.update(itemRef, {
        activeQuotes: cleaned,
        updatedAt: FieldValue.serverTimestamp(),
      });
      const order = {
        orderId, quoteId, itemId: bq.itemId,
        buyerUid: user.uid, supplierUid: bq.supplierUid,
        productName: item.productName, partNumber: item.partNumber,
        brand: bq.brand || item.brand || "",
        quantity, unitPrice: bq.quotedUnitPrice,
        subtotalAmount, deliveryCharges,
        currency: bq.currency,
        totalAmount: check.totalAmount, leadTimeDays: bq.leadTimeDays,
        taxInfo: bq.taxInfo || "",
        termsAndConditions: bq.termsAndConditions || "",
        deliveryAddress, status: "pending_supplier_acceptance",
        paymentStatus: "not_started",
        createdAt: FieldValue.serverTimestamp(),
      };
      tx.create(tenantDoc(user.uid, "orders", orderId), Object.assign(
          {supplierCompanyName: bq.supplierCompanyName}, order));
      tx.create(tenantDoc(bq.supplierUid, "orders", orderId), Object.assign(
          {buyerCompanyName: user.profile.companyName}, order));
      const mark = {status: "ordered", orderId};
      tx.update(bRef, mark);
      tx.update(sRef, mark);
      const a1 = auditEntry(user.uid, {
        actorUid: user.uid, actorRole: "buyer", action: "order.placed",
        resourceType: "order", resourceId: orderId});
      const a2 = auditEntry(bq.supplierUid, {
        actorRole: "buyer", action: "order.received",
        resourceType: "order", resourceId: orderId});
      tx.create(a1.ref, a1.data);
      tx.create(a2.ref, a2.data);
      return {
        success: true, orderId, quoteId, quantity,
        status: order.status, paymentStatus: order.paymentStatus,
        totalAmount: order.totalAmount, currency: order.currency,
      };
    });
  });
});

exports.respondToOrder = onCall(OPTIONS, async (request) => {
  const user = await authorizeRole(request, "orders:respond", "supplier");
  const data = request.data;
  validateRequestSize(data, 2000);
  validateObject(data, [
    "orderId", "decision", "reason", "supplierConfirmation"]);
  if (data.supplierConfirmation !== true) {
    throw new HttpsError(
        "failed-precondition",
        "Explicit supplier confirmation is required.",
    );
  }
  const orderId = requireHexId(data.orderId, "orderId");
  if (!["accept", "reject"].includes(data.decision)) {
    throw new HttpsError("invalid-argument", "Invalid decision.");
  }
  const reason = optionalString(data.reason, "reason", 500) || "";
  await consumeRateLimit(user, "order_respond");
  const accept = data.decision === "accept";

  return safely("respondToOrder", async () => {
    const sRef = tenantDoc(user.uid, "orders", orderId);
    const nowMs = Date.now();
    return db.runTransaction(async (tx) => {
      const sSnap = await tx.get(sRef);
      if (!sSnap.exists) {
        auditDenied(user, "order", orderId);
        throw new HttpsError("not-found", "Order not found.");
      }
      const order = sSnap.data();
      if (order.supplierUid !== user.uid) {
        throw new HttpsError("permission-denied", "Not your order.");
      }
      const isProcurement = Boolean(order.parentBuyerOrderId);
      const target = accept ?
        "confirmed" : (isProcurement ? "rejected" : "rejected_by_supplier");
      if (order.status === target) {
        return {success: true, orderId, status: target};
      }
      if (!["pending_supplier_acceptance", "awaiting_approval"]
          .includes(order.status)) {
        throw new HttpsError(
            "failed-precondition",
            "Order is not awaiting supplier confirmation.");
      }
      const buyerOrderId = order.parentBuyerOrderId || orderId;
      const itemRef = tenantDoc(user.uid, "inventory", order.itemId);
      const bRef = tenantDoc(order.buyerUid, "orders", buyerOrderId);
      const [iSnap, bSnap] = await Promise.all([tx.get(itemRef), tx.get(bRef)]);
      if (!bSnap.exists || bSnap.data().buyerUid !== order.buyerUid ||
          (!isProcurement && bSnap.data().supplierUid !== user.uid)) {
        throw new HttpsError("failed-precondition", "Order is inconsistent.");
      }
      const bOrderData = bSnap.data();
      const item = iSnap.exists ? iSnap.data() : null;
      let listingRef = null;
      let listingSnap = null;
      if (item && item.listingId) {
        listingRef = db.collection(LISTINGS).doc(item.listingId);
        listingSnap = await tx.get(listingRef);
      }
      const {cleaned} = summarizeActiveQuotes(
          item ? item.activeQuotes : null, nowMs, order.quoteId);
      if (accept) {
        if (!item || item.status !== "active" ||
            item.quantity < order.quantity) {
          throw new HttpsError("failed-precondition", "Insufficient stock.");
        }
        const left = item.quantity - order.quantity;
        tx.update(itemRef, {
          quantity: left,
          activeQuotes: cleaned,
          updatedAt: FieldValue.serverTimestamp(),
        });
        if (listingSnap && listingSnap.exists) {
          tx.update(listingRef, {availability: availabilityFromQuantity(left)});
        }
      } else if (iSnap.exists && item && item.activeQuotes &&
                 item.activeQuotes[order.quoteId]) {
        tx.update(itemRef, {
          activeQuotes: cleaned,
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
      const update = {
        status: target,
        rejectionReason: accept ? "" : reason,
        respondedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        supplierResponseStatus: accept ? "accepted" : "rejected",
        discoveryStatus: accept ? "confirmed" : "declined",
        statusHistory: procurement.appendStatusHistory(
            order.statusHistory, target, "supplier",
            accept ? "Supplier confirmed final order." :
              `Supplier rejected order: ${reason}`.slice(0, 180),
            nowMs,
        ),
      };
      tx.update(sRef, update);
      const bUpdate = Object.assign({}, update);
      if (isProcurement && Array.isArray(bOrderData.discoverySuppliers)) {
        bUpdate.discoverySuppliers = bOrderData.discoverySuppliers.map((e) => {
          if (e.supplierOrderId !== orderId) return e;
          return Object.assign({}, e, {
            discoveryStatus: accept ? "confirmed" : "declined",
            supplierResponseStatus: accept ? "accepted" : "rejected",
            respondedAtMs: nowMs,
          });
        }).map(procurement.sanitizeDiscoveryEntry);
        bUpdate.statusHistory = procurement.appendStatusHistory(
            bOrderData.statusHistory, target, "supplier",
            accept ? "Supplier confirmed final order." :
              `Supplier rejected order: ${reason}`.slice(0, 180),
            nowMs,
        );
      }
      tx.update(bRef, bUpdate);
      const a1 = auditEntry(user.uid, {
        actorUid: user.uid, actorRole: "supplier",
        action: accept ? "order.accepted" : "order.rejected",
        resourceType: "order", resourceId: orderId});
      const a2 = auditEntry(order.buyerUid, {
        actorRole: "supplier",
        action: accept ? "order.accepted" : "order.rejected",
        resourceType: "order", resourceId: buyerOrderId});
      tx.create(a1.ref, a1.data);
      tx.create(a2.ref, a2.data);
      return {success: true, orderId, status: target};
    });
  });
});

exports.listTenantRecords = onCall(OPTIONS, async (request) => {
  const data = request.data;
  validateRequestSize(data, 1000);
  validateObject(data, ["kind", "limit"]);
  if (!["quotations", "orders"].includes(data.kind)) {
    throw new HttpsError("invalid-argument", "Invalid kind.");
  }
  const user = await requirePermission(request, `${data.kind}:read`);
  const limit = data.limit === undefined ? 25 :
    intInRange(data.limit, "limit", 1, 50);
  await consumeRateLimit(user, "record_list");

  return safely("listTenantRecords", async () => {
    const snap = await getTenantCollection(user, data.kind)
        .orderBy("createdAt", "desc").limit(limit).get();
    return {
      success: true,
      records: snap.docs.map((d) => safeRecord(d.id, d.data())),
    };
  });
});


// Supplier-private inventory listing. Tenant scope is always the caller UID.
exports.listSupplierInventory = onCall(OPTIONS, async (request) => {
  const user = await authorizeRole(request, "inventory:manage", "supplier");
  const data = request.data || {};
  validateRequestSize(data, 1000);
  validateObject(data, ["limit"]);
  // eslint-disable-next-line max-len
  const limit = data.limit === undefined ? 100 : intInRange(data.limit, "limit", 1, 200);
  await consumeRateLimit(user, "inventory_list");
  return safely("listSupplierInventory", async () => {
    const snap = await getTenantCollection(user, "inventory")
        .orderBy("updatedAt", "desc").limit(limit).get();
    // eslint-disable-next-line max-len
    return {success: true, records: snap.docs.map((d) => safeRecord(d.id, d.data()))};
  });
});


// Private inventory lookup for the signed-in supplier only.
exports.searchMyInventory = onCall(OPTIONS, async (request) => {
  const user = await authorizeRole(request, "inventory:manage", "supplier");
  const data = request.data || {};
  validateRequestSize(data, 2000);
  validateObject(data, ["partNumber", "machineModel", "keywords", "limit"]);
  const partNumber = optionalString(data.partNumber, "partNumber", 80);
  const machineModel = optionalString(data.machineModel, "machineModel", 80);
  const keywords = optionalString(data.keywords, "keywords", 200);
  // eslint-disable-next-line max-len
  const limit = data.limit === undefined ? 10 : intInRange(data.limit, "limit", 1, 20);
  if (!partNumber && !machineModel && !keywords) {
    // eslint-disable-next-line max-len
    throw new HttpsError("invalid-argument", "Provide a part number, machine model, or search keywords.");
  }
  await consumeRateLimit(user, "supplier_inventory_search");
  return safely("searchMyInventory", async () => {
    const snap = await getTenantCollection(user, "inventory")
        .where("status", "==", "active").limit(200).get();
    const code = partNumber ? normalizeCode(partNumber) : "";
    const modelCode = machineModel ? normalizeCode(machineModel) : "";
    const terms = tokenize(keywords || "", 10);
    // eslint-disable-next-line max-len
    const records = snap.docs.map((d) => ({id: d.id, ...d.data()})).filter((item) => {
      const partMatch = code && normalizeCode(item.partNumber) === code;
      const models = Array.isArray(item.compatibleModels) ?
        item.compatibleModels : [];
      const modelMatch = modelCode &&
        models.some((m) => normalizeCode(m) === modelCode);
      // eslint-disable-next-line max-len
      const text = [item.productName, item.partNumber, item.brand, item.category, item.specifications, models.join(" ")].join(" ").toLowerCase();
      // eslint-disable-next-line max-len
      const keywordMatch = terms.length > 0 && terms.some((term) => text.includes(term));
      return partMatch || modelMatch || keywordMatch;
    }).slice(0, limit).map((item) => ({
      // eslint-disable-next-line max-len
      itemId: item.id, productName: item.productName, partNumber: item.partNumber,
      brand: item.brand, category: item.category, exactQuantity: item.quantity,
      unitPrice: item.unitPrice, currency: item.currency, grade: item.grade,
      leadTimeDays: item.leadTimeDays, specifications: item.specifications,
      compatibleModels: item.compatibleModels || [],
      listed: item.listed === true,
    }));
    // eslint-disable-next-line max-len
    return {success: true, records, informationSource: "supplier_private_inventory"};
  });
});

exports.updateMyPresence = procurement.updateMyPresence;
exports.createBuyerOrderRequest = procurement.createBuyerOrderRequest;
exports.refreshOrderDiscovery = procurement.refreshOrderDiscovery;
exports.contactOrderSuppliers = procurement.contactOrderSuppliers;
exports.respondToSupplierOrderRequest =
  procurement.respondToSupplierOrderRequest;
exports.submitQuotationForSupplierOrder =
  procurement.submitQuotationForSupplierOrder;
exports.approveOrderQuotation = procurement.approveOrderQuotation;
exports.cancelBuyerOrderRequest = procurement.cancelBuyerOrderRequest;
