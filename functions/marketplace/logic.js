const {HttpsError} = require("firebase-functions/v2/https");
const {
  validateObject,
  requiredString,
  optionalString,
} = require("../security/validation");

const MAX_QUOTE_VALIDITY_MS = 7 * 24 * 60 * 60 * 1000;
const GRADES = Object.freeze([
  "oem", "genuine", "aftermarket", "refurbished", "unspecified",
]);
const CURRENCIES = Object.freeze(["INR", "USD", "EUR"]);
const INVENTORY_FIELDS = Object.freeze([
  "itemId", "idempotencyKey", "productName", "partNumber", "brand",
  "compatibleModels", "specifications", "category", "quantity",
  "unitPrice", "currency", "grade", "leadTimeDays", "deliveryInfo",
  "listed", "status",
]);

/**
 * Rounds a money value to two decimals.
 * @param {number} value Amount.
 * @return {number} Rounded amount.
 */
function round2(value) {
  return Math.round(value * 100) / 100;
}

/**
 * Validates an integer in a range.
 * @param {unknown} value Input.
 * @param {string} field Field name.
 * @param {number} min Minimum.
 * @param {number} max Maximum.
 * @return {number} Integer.
 */
function intInRange(value, field, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new HttpsError("invalid-argument", `Invalid ${field}.`);
  }
  return value;
}

/**
 * Normalizes a part number or model for exact matching.
 * @param {string} value Raw value.
 * @return {string} Uppercase alphanumeric string.
 */
function normalizeCode(value) {
  return String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/**
 * Splits free text into lowercase search tokens.
 * @param {string} text Raw text.
 * @param {number} limit Maximum tokens.
 * @return {string[]} Unique tokens.
 */
function tokenize(text, limit = 40) {
  const parts = String(text || "").toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 2 && t.length <= 40);
  return [...new Set(parts)].slice(0, limit);
}

/**
 * Validates supplier inventory input.
 * @param {object} data Untrusted request data.
 * @return {object} Clean inventory fields.
 */
function validateInventoryInput(data) {
  validateObject(data, INVENTORY_FIELDS);

  const models = data.compatibleModels === undefined ?
    [] : data.compatibleModels;
  if (!Array.isArray(models) || models.length > 30) {
    throw new HttpsError("invalid-argument", "Invalid compatibleModels.");
  }
  const price = data.unitPrice;
  if (typeof price !== "number" || !Number.isFinite(price) ||
      price <= 0 || price > 1e9) {
    throw new HttpsError("invalid-argument", "Invalid unitPrice.");
  }
  const currency = data.currency === undefined ? "INR" : data.currency;
  if (!CURRENCIES.includes(currency)) {
    throw new HttpsError("invalid-argument", "Invalid currency.");
  }
  const grade = data.grade === undefined ? "unspecified" : data.grade;
  if (!GRADES.includes(grade)) {
    throw new HttpsError("invalid-argument", "Invalid grade.");
  }
  const status = data.status === undefined ? "active" : data.status;
  if (!["active", "archived"].includes(status)) {
    throw new HttpsError("invalid-argument", "Invalid status.");
  }
  if (data.listed !== undefined && typeof data.listed !== "boolean") {
    throw new HttpsError("invalid-argument", "Invalid listed flag.");
  }

  return {
    productName: requiredString(data.productName, "productName", 150),
    partNumber: requiredString(data.partNumber, "partNumber", 80),
    brand: requiredString(data.brand, "brand", 80),
    compatibleModels: [...new Set(models.map(
        (m) => requiredString(m, "compatibleModels", 80),
    ))],
    specifications: optionalString(
        data.specifications, "specifications", 2000) || "",
    category: optionalString(data.category, "category", 80) || "",
    quantity: intInRange(data.quantity, "quantity", 0, 10000000),
    unitPrice: round2(price),
    currency,
    grade,
    leadTimeDays: intInRange(
        data.leadTimeDays === undefined ? 0 : data.leadTimeDays,
        "leadTimeDays", 0, 365),
    deliveryInfo: optionalString(data.deliveryInfo, "deliveryInfo", 500) ||
      "",
    listed: data.listed === true,
    status,
  };
}

/**
 * Coarse availability label that does not reveal exact stock.
 * @param {number} quantity Stock.
 * @return {string} Label.
 */
function availabilityFromQuantity(quantity) {
  if (quantity <= 0) return "out_of_stock";
  if (quantity <= 5) return "limited";
  return "in_stock";
}

const DEFAULT_CITY = "Nagpur";
const DEFAULT_STATE = "Maharashtra";

/**
 * Validates optional paired latitude/longitude coordinates.
 * Never invents coordinates; accepts both null/undefined or valid finite pair.
 * @param {unknown} latRaw Latitude input.
 * @param {unknown} lngRaw Longitude input.
 * @return {object} Clean latitude and longitude pair.
 */
function validateGeoCoordinates(latRaw, lngRaw) {
  const hasLat = latRaw !== undefined && latRaw !== null && latRaw !== "";
  const hasLng = lngRaw !== undefined && lngRaw !== null && lngRaw !== "";
  if (!hasLat && !hasLng) {
    return {latitude: null, longitude: null};
  }
  if (hasLat !== hasLng) {
    throw new HttpsError(
        "invalid-argument",
        "Provide both latitude and longitude, or leave both empty.",
    );
  }
  const lat = Number(latRaw);
  const lng = Number(lngRaw);
  if (
    typeof latRaw === "boolean" ||
    typeof lngRaw === "boolean" ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    throw new HttpsError(
        "invalid-argument",
        "Coordinates must be latitude (-90..90) and longitude (-180..180).",
    );
  }
  return {
    latitude: Math.round(lat * 1000000) / 1000000,
    longitude: Math.round(lng * 1000000) / 1000000,
  };
}

/**
 * Formats a public display location line from optional structured fields.
 * @param {object} loc Location fields.
 * @return {string} Formatted public location string.
 */
function formatBusinessLocation(loc) {
  const parts = [loc.shopAddress, loc.city, loc.state]
      .filter((v) => typeof v === "string" && v.trim().length > 0)
      .map((v) => v.trim());
  if (parts.length > 0) {
    return [...new Set(parts)].join(", ").slice(0, 200);
  }
  return typeof loc.fallback === "string" ? loc.fallback.trim() : "";
}

/**
 * Builds the PUBLIC catalogue listing from private inventory.
 * Price, exact stock, and supplier contact data are never included.
 * @param {object} item Private inventory item.
 * @param {object} supplier Supplier profile (server-side).
 * @return {object} Public listing fields.
 */
function buildListing(item, supplier) {
  const modelCodes = item.compatibleModels.map(normalizeCode);
  const hasCoords =
    typeof supplier.latitude === "number" &&
    Number.isFinite(supplier.latitude) &&
    typeof supplier.longitude === "number" &&
    Number.isFinite(supplier.longitude);
  const shopAddress =
    typeof supplier.shopAddress === "string" && supplier.shopAddress.trim() ?
      supplier.shopAddress.trim() :
      (typeof supplier.location === "string" ? supplier.location.trim() : "");
  const city =
    typeof supplier.city === "string" && supplier.city.trim() ?
      supplier.city.trim() :
      null;
  const state =
    typeof supplier.state === "string" && supplier.state.trim() ?
      supplier.state.trim() :
      null;

  return {
    supplierUid: supplier.uid,
    itemId: item.itemId,
    companyName: supplier.companyName,
    location: supplier.location,
    shopAddress,
    city,
    state,
    latitude: hasCoords ? supplier.latitude : null,
    longitude: hasCoords ? supplier.longitude : null,
    productName: item.productName,
    partNumber: item.partNumber,
    partNumberNorm: normalizeCode(item.partNumber),
    brand: item.brand,
    brandNorm: normalizeCode(item.brand),
    category: item.category,
    grade: item.grade,
    compatibleModels: item.compatibleModels,
    compatibleModelsNorm: modelCodes,
    searchTokens: tokenize(
        [item.productName, item.brand, item.category,
          item.specifications].join(" ")),
    availability: availabilityFromQuantity(item.quantity),
    leadTimeDays: item.leadTimeDays,
    verificationStatus: supplier.verificationStatus || "unverified",
    status: "approved",
  };
}

/**
 * Projects a listing to the fields a buyer may see.
 * @param {string} listingId Listing document ID.
 * @param {object} listing Stored listing.
 * @param {object|null} [supplier] Latest active supplier public location.
 * @return {object} Safe buyer-facing result.
 */
function publicListingView(listingId, listing, supplier = null) {
  const latRaw = typeof listing.latitude === "number" ?
    listing.latitude :
    (supplier && typeof supplier.latitude === "number" ?
      supplier.latitude : null);
  const lngRaw = typeof listing.longitude === "number" ?
    listing.longitude :
    (supplier && typeof supplier.longitude === "number" ?
      supplier.longitude : null);
  const hasCoords =
    typeof latRaw === "number" && Number.isFinite(latRaw) &&
    typeof lngRaw === "number" && Number.isFinite(lngRaw);

  const shopAddress =
    (typeof listing.shopAddress === "string" && listing.shopAddress.trim()) ||
    (supplier && typeof supplier.shopAddress === "string" &&
      supplier.shopAddress.trim()) ||
    (typeof listing.location === "string" ? listing.location.trim() : "") ||
    (supplier && typeof supplier.location === "string" ?
      supplier.location.trim() : "");

  return {
    listingId,
    companyName: listing.companyName,
    location: listing.location || (supplier && supplier.location) || "",
    shopAddress,
    city: (listing.city || (supplier && supplier.city)) || null,
    state: (listing.state || (supplier && supplier.state)) || null,
    latitude: hasCoords ? latRaw : null,
    longitude: hasCoords ? lngRaw : null,
    productName: listing.productName,
    partNumber: listing.partNumber,
    brand: listing.brand,
    category: listing.category,
    grade: listing.grade,
    compatibleModels: listing.compatibleModels,
    availability: listing.availability,
    leadTimeDays: listing.leadTimeDays,
    verificationStatus: listing.verificationStatus,
    informationSource: "catalogue",
  };
}

/**
 * Validates a quote validity timestamp.
 * @param {number} validUntilMs Proposed expiry.
 * @param {number} nowMs Current time.
 * @return {number} Valid expiry.
 */
function validateQuoteExpiry(validUntilMs, nowMs) {
  if (!Number.isSafeInteger(validUntilMs) || validUntilMs <= nowMs ||
      validUntilMs > nowMs + MAX_QUOTE_VALIDITY_MS) {
    throw new HttpsError(
        "invalid-argument",
        "Quote validity must be in the future and within 7 days.",
    );
  }
  return validUntilMs;
}

/**
 * Prunes expired quote reservations and sums committed stock.
 * @param {object|undefined} activeQuotes Stored activeQuotes map.
 * @param {number} nowMs Current timestamp in ms.
 * @param {string|null} excludeQuoteId Quote ID to exclude.
 * @return {{cleaned: object, reserved: number}} Cleaned map and reserved qty.
 */
function summarizeActiveQuotes(activeQuotes, nowMs, excludeQuoteId = null) {
  const cleaned = {};
  let reserved = 0;
  if (activeQuotes && typeof activeQuotes === "object") {
    for (const [qid, entry] of Object.entries(activeQuotes)) {
      if (qid === excludeQuoteId) continue;
      if (
        entry &&
        Number.isSafeInteger(entry.quantity) &&
        entry.quantity > 0 &&
        Number.isSafeInteger(entry.validUntilMs) &&
        entry.validUntilMs > nowMs
      ) {
        cleaned[qid] = {
          quantity: entry.quantity,
          validUntilMs: entry.validUntilMs,
        };
        reserved += entry.quantity;
      }
    }
  }
  return {cleaned, reserved};
}

/**
 * Authoritative order checks against trusted server-side state.
 * @param {object} s State: buyerQuote, supplierQuote, item,
 *     supplierActive, buyerUid, quantity, nowMs.
 * @return {object} Result with totalAmount.
 */
function evaluateOrder(s) {
  const bq = s.buyerQuote;
  const sq = s.supplierQuote;
  if (!bq || !sq) throw new HttpsError("not-found", "Quotation not found.");
  if (bq.buyerUid !== s.buyerUid || sq.buyerUid !== s.buyerUid) {
    throw new HttpsError("permission-denied", "Not your quotation.");
  }
  if (bq.status === "ordered" || sq.status === "ordered") {
    throw new HttpsError(
        "already-exists", "This quotation has already been ordered.");
  }
  if (bq.status !== "issued" || sq.status !== "issued") {
    throw new HttpsError(
        "failed-precondition", "Quotation is not issued by the supplier.");
  }
  if (!(bq.validUntilMs > s.nowMs)) {
    throw new HttpsError("failed-precondition", "Quotation has expired.");
  }
  if (!Number.isInteger(s.quantity) || s.quantity < 1 ||
      s.quantity > bq.quotedQuantity) {
    throw new HttpsError(
        "invalid-argument", "Quantity exceeds the quoted quantity.");
  }
  const fields = ["quotedUnitPrice", "quotedQuantity", "currency",
    "itemId", "validUntilMs", "supplierUid", "buyerUid"];
  if (fields.some((f) => bq[f] !== sq[f])) {
    throw new HttpsError(
        "failed-precondition", "Quotation integrity check failed.");
  }
  const bDeliv = typeof bq.deliveryCharges === "number" ?
    bq.deliveryCharges : 0;
  const sDeliv = typeof sq.deliveryCharges === "number" ?
    sq.deliveryCharges : 0;
  if (bDeliv !== sDeliv) {
    throw new HttpsError(
        "failed-precondition", "Quotation integrity check failed.");
  }
  if (!s.supplierActive) {
    throw new HttpsError(
        "failed-precondition", "Supplier account is not active.");
  }
  if (!s.item || s.item.status !== "active") {
    throw new HttpsError(
        "failed-precondition", "Product is no longer available.");
  }
  const expectedInventoryPrice =
    sq.inventoryUnitPriceAtQuote !== undefined ?
      sq.inventoryUnitPriceAtQuote :
      (bq.inventoryUnitPriceAtQuote !== undefined ?
        bq.inventoryUnitPriceAtQuote :
        bq.quotedUnitPrice);
  if (s.item.unitPrice !== expectedInventoryPrice ||
      s.item.currency !== bq.currency) {
    throw new HttpsError(
        "failed-precondition",
        "Price has changed since the quotation. Request a new quotation.");
  }
  if (s.item.quantity < s.quantity) {
    throw new HttpsError("failed-precondition", "Insufficient stock.");
  }
  const delivery = typeof bq.deliveryCharges === "number" &&
    Number.isFinite(bq.deliveryCharges) && bq.deliveryCharges >= 0 ?
    bq.deliveryCharges : 0;
  return {totalAmount: round2(bq.quotedUnitPrice * s.quantity + delivery)};
}

const ORDER_WORKFLOW_STATUSES = Object.freeze([
  "request_submitted",
  "supplier_discovery_pending",
  "supplier_contacted",
  "supplier_responded",
  "quotation_received",
  "awaiting_approval",
  "pending_supplier_acceptance",
  "confirmed",
  "rejected",
  "rejected_by_supplier",
  "cancelled",
]);

const PRESENCE_TTL_MS = 3 * 60 * 1000;

/**
 * Computes great-circle Haversine distance in km between two WGS84 points.
 * Returns null if either coordinate pair is missing or invalid.
 * @param {number|null|undefined} lat1 Latitude 1.
 * @param {number|null|undefined} lng1 Longitude 1.
 * @param {number|null|undefined} lat2 Latitude 2.
 * @param {number|null|undefined} lng2 Longitude 2.
 * @return {number|null} Distance in km rounded to 2 decimals, or null.
 */
function haversineDistanceKm(lat1, lng1, lat2, lng2) {
  const nums = [lat1, lng1, lat2, lng2];
  if (!nums.every((v) => typeof v === "number" && Number.isFinite(v))) {
    return null;
  }
  if (lat1 < -90 || lat1 > 90 || lat2 < -90 || lat2 > 90 ||
      lng1 < -180 || lng1 > 180 || lng2 < -180 || lng2 > 180) {
    return null;
  }
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const clamped = Math.min(1, Math.max(0, a));
  const c = 2 * Math.atan2(Math.sqrt(clamped), Math.sqrt(1 - clamped));
  return round2(6371 * c);
}

/**
 * Derives reliable supplier online/offline presence from server fields.
 * Never conflates presence with AI voice-call consent.
 * @param {object|null} supplier Supplier profile document.
 * @param {number} [nowMs] Current epoch ms.
 * @return {object} Presence summary.
 */
function deriveSupplierPresence(supplier, nowMs = Date.now()) {
  if (!supplier || typeof supplier !== "object") {
    return {status: "unknown", lastSeenAtMs: null, reliable: false};
  }
  const lastSeen = typeof supplier.lastSeenAtMs === "number" &&
    Number.isFinite(supplier.lastSeenAtMs) ? supplier.lastSeenAtMs : null;
  const rawStatus = supplier.presenceStatus;
  if (lastSeen === null) {
    return {status: "unknown", lastSeenAtMs: null, reliable: false};
  }
  if (rawStatus === "online" && nowMs - lastSeen <= PRESENCE_TTL_MS) {
    return {status: "online", lastSeenAtMs: lastSeen, reliable: true};
  }
  return {status: "offline", lastSeenAtMs: lastSeen, reliable: true};
}

/**
 * Derives buyer-safe supplier call consent eligibility without phone leaks.
 * @param {object|null} supplier Supplier profile document.
 * @return {object} Consent eligibility summary.
 */
function deriveSupplierCallConsent(supplier) {
  if (!supplier || typeof supplier !== "object") {
    return {
      eligible: false,
      preferredLanguage: "mr-IN",
      reason: "Supplier account is unavailable.",
    };
  }
  const consent = supplier.aiCallConsent;
  const lang = consent && typeof consent.preferredLanguage === "string" ?
    consent.preferredLanguage : (supplier.preferredLanguage || "mr-IN");
  if (!consent || consent.optedIn !== true) {
    return {
      eligible: false,
      preferredLanguage: lang,
      reason: "Supplier has not opted in to AI voice calls.",
    };
  }
  const cleanedPhone = typeof supplier.phone === "string" ?
    supplier.phone.trim().replace(/[\s()-]/g, "") : "";
  if (!/^\+[1-9]\d{6,14}$/.test(cleanedPhone)) {
    return {
      eligible: false,
      preferredLanguage: lang,
      reason: "Supplier phone number is not in verified E.164 format.",
    };
  }
  return {
    eligible: true,
    preferredLanguage: lang,
    reason: null,
  };
}

module.exports = {
  MAX_QUOTE_VALIDITY_MS,
  CURRENCIES,
  DEFAULT_CITY,
  DEFAULT_STATE,
  ORDER_WORKFLOW_STATUSES,
  PRESENCE_TTL_MS,
  round2,
  intInRange,
  normalizeCode,
  tokenize,
  validateInventoryInput,
  validateGeoCoordinates,
  formatBusinessLocation,
  availabilityFromQuantity,
  buildListing,
  publicListingView,
  validateQuoteExpiry,
  summarizeActiveQuotes,
  evaluateOrder,
  haversineDistanceKm,
  deriveSupplierPresence,
  deriveSupplierCallConsent,
};
