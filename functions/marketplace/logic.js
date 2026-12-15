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

/**
 * Builds the PUBLIC catalogue listing from private inventory.
 * Price, exact stock, and supplier contact data are never included.
 * @param {object} item Private inventory item.
 * @param {object} supplier Supplier profile (server-side).
 * @return {object} Public listing fields.
 */
function buildListing(item, supplier) {
  const modelCodes = item.compatibleModels.map(normalizeCode);
  return {
    supplierUid: supplier.uid,
    itemId: item.itemId,
    companyName: supplier.companyName,
    location: supplier.location,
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
 * @return {object} Safe buyer-facing result.
 */
function publicListingView(listingId, listing) {
  return {
    listingId,
    companyName: listing.companyName,
    location: listing.location,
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
    "itemId", "validUntilMs", "supplierUid"];
  if (fields.some((f) => bq[f] !== sq[f])) {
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
  if (s.item.unitPrice !== bq.quotedUnitPrice ||
      s.item.currency !== bq.currency) {
    throw new HttpsError(
        "failed-precondition",
        "Price has changed since the quotation. Request a new quotation.");
  }
  if (s.item.quantity < s.quantity) {
    throw new HttpsError("failed-precondition", "Insufficient stock.");
  }
  return {totalAmount: round2(bq.quotedUnitPrice * s.quantity)};
}

module.exports = {
  MAX_QUOTE_VALIDITY_MS,
  round2,
  intInRange,
  normalizeCode,
  tokenize,
  validateInventoryInput,
  availabilityFromQuantity,
  buildListing,
  publicListingView,
  validateQuoteExpiry,
  evaluateOrder,
};
