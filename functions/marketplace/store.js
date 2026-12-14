const crypto = require("node:crypto");
const {HttpsError} = require("firebase-functions/v2/https");
const {getFirestore, FieldValue} = require("firebase-admin/firestore");
const {
  reserveIdempotency,
  completeIdempotency,
  releaseIdempotency,
} = require("../security/idempotency");

// Collections this module may touch inside ANOTHER tenant's namespace.
// Cross-tenant writes are only ever made for a counterparty that the
// backend itself resolved and validated (never one named by the client).
const CROSS_TENANT_COLLECTIONS = Object.freeze([
  "quotations", "orders", "audit_logs",
]);
const HEX32 = /^[a-f0-9]{32}$/;

/**
 * Deterministic 32-hex ID from trusted parts.
 * @param {...string} parts Identifier parts.
 * @return {string} 32 hex chars.
 */
function deterministicId(...parts) {
  return crypto.createHash("sha256")
      .update(parts.join(":")).digest("hex").slice(0, 32);
}

/**
 * Validates a client-supplied 32-hex document ID.
 * @param {unknown} value Input.
 * @param {string} field Field name.
 * @return {string} Valid ID.
 */
function requireHexId(value, field) {
  if (typeof value !== "string" || !HEX32.test(value)) {
    throw new HttpsError("invalid-argument", `Invalid ${field}.`);
  }
  return value;
}

/**
 * Reference to a document in a tenant namespace. The tenant UID must be
 * backend-resolved (caller's own UID or a validated counterparty).
 * @param {string} tenantUid Trusted tenant UID.
 * @param {string} collection Collection name.
 * @param {string} id Document ID.
 * @return {FirebaseFirestore.DocumentReference} Reference.
 */
function tenantDoc(tenantUid, collection, id) {
  const allowed = CROSS_TENANT_COLLECTIONS.concat(["inventory"]);
  if (typeof tenantUid !== "string" || tenantUid.length === 0 ||
      !allowed.includes(collection)) {
    throw new HttpsError("permission-denied", "Invalid tenant reference.");
  }
  return getFirestore().collection("tenants").doc(tenantUid)
      .collection(collection).doc(id);
}

/**
 * New audit document reference and data for a tenant.
 * @param {string} tenantUid Tenant whose log receives the event.
 * @param {object} event Event fields.
 * @return {{ref: object, data: object}} Reference and data.
 */
function auditEntry(tenantUid, event) {
  return {
    ref: tenantDoc(tenantUid, "audit_logs", crypto.randomUUID()),
    data: {
      actorUid: event.actorUid || null,
      actorRole: event.actorRole,
      tenantId: tenantUid,
      action: event.action,
      resourceType: event.resourceType,
      resourceId: event.resourceId,
      outcome: event.outcome || "success",
      createdAt: FieldValue.serverTimestamp(),
    },
  };
}

/**
 * Loads an ACTIVE supplier profile (server-side, never client input).
 * @param {string} supplierUid Supplier UID.
 * @return {Promise<object|null>} Profile or null when not usable.
 */
async function loadActiveSupplier(supplierUid) {
  const snap = await getFirestore().collection("users")
      .doc(supplierUid).get();
  if (!snap.exists) return null;
  const p = snap.data();
  if (p.role !== "supplier" || p.status !== "active" ||
      p.uid !== supplierUid) return null;
  return p;
}

/**
 * Runs sensitive work under the existing idempotency protocol.
 * @param {object} user Trusted user context.
 * @param {string} action Allowlisted idempotency action.
 * @param {string} key Client idempotency key.
 * @param {object} payload Fingerprinted request data.
 * @param {Function} work Async work returning a JSON-safe result.
 * @return {Promise<object>} Result.
 */
async function withIdempotency(user, action, key, payload, work) {
  const reservation = await reserveIdempotency(user, action, key, payload);
  if (reservation.status === "replay") return reservation.result;
  if (reservation.status !== "acquired") {
    throw new HttpsError(
        "aborted", "This request is already being processed.");
  }
  let result;
  try {
    result = await work();
  } catch (error) {
    await releaseIdempotency(user, action, key, reservation.ownerToken)
        .catch((e) => console.error("Idempotency release failed:", e));
    if (error instanceof HttpsError) throw error;
    console.error(`${action} failed:`, error);
    throw new HttpsError("internal", "Unable to complete this request.");
  }
  await completeIdempotency(
      user, action, key, reservation.ownerToken, result,
  ).catch((e) => console.error("Idempotency completion failed:", e));
  return result;
}

module.exports = {
  deterministicId,
  requireHexId,
  tenantDoc,
  auditEntry,
  loadActiveSupplier,
  withIdempotency,
  HEX32,
};
