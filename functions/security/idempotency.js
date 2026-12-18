const crypto = require("node:crypto");
const {HttpsError} = require("firebase-functions/v2/https");
const {getFirestore, Timestamp} = require("firebase-admin/firestore");

const IDEMPOTENCY_COLLECTION = "_security_idempotency";
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const PROCESSING_LEASE_MS = 2 * 60 * 1000;
const MAX_REQUEST_BYTES = 20000;
const MAX_RESULT_BYTES = 20000;

const IDEMPOTENCY_ACTIONS = Object.freeze([
  "enquiry_create",
  "quotation_create",
  "conversation_send",
  "supplier_call",
  "marketplace_listing_publish",
  "inventory_update",
  "quotation_request",
  "quotation_respond",
  "order_create",
  "order_request_create",
  "order_approve",
  "order_call_authorize",
]);

/**
 * Validates trusted user identity.
 * @param {Object} userContext Authenticated user context.
 * @return {string} Validated user ID.
 */
function validateUserContext(userContext) {
  if (
    !userContext ||
    typeof userContext.uid !== "string" ||
    userContext.uid.length === 0 ||
    userContext.tenantId !== userContext.uid ||
    !["buyer", "supplier"].includes(userContext.role)
  ) {
    throw new HttpsError(
        "permission-denied",
        "A valid authenticated user context is required.",
    );
  }

  return userContext.uid;
}

/**
 * Validates an allowlisted operation.
 * @param {string} action Operation name.
 */
function validateAction(action) {
  if (!IDEMPOTENCY_ACTIONS.includes(action)) {
    throw new HttpsError(
        "invalid-argument",
        "This idempotency action is not permitted.",
    );
  }
}

/**
 * Validates the client idempotency key.
 * @param {string} key Client-generated key.
 */
function validateKey(key) {
  if (
    typeof key !== "string" ||
    key.length < 16 ||
    key.length > 128 ||
    !/^[A-Za-z0-9._:-]+$/.test(key)
  ) {
    throw new HttpsError(
        "invalid-argument",
        "A valid idempotency key is required.",
    );
  }
}

/**
 * Converts JSON data into deterministic key order.
 * @param {*} value Input value.
 * @param {number} depth Current nesting depth.
 * @return {*} Canonicalized value.
 */
function canonicalize(value, depth = 0) {
  if (depth > 20) {
    throw new HttpsError(
        "invalid-argument",
        "Request data is too deeply nested.",
    );
  }

  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean"
  ) {
    return value;
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => canonicalize(item, depth + 1));
  }

  if (
    typeof value !== "object" ||
    Object.getPrototypeOf(value) !== Object.prototype
  ) {
    throw new HttpsError(
        "invalid-argument",
        "Request data must contain plain JSON values.",
    );
  }

  const result = {};

  for (const key of Object.keys(value).sort()) {
    if (
      key === "__proto__" ||
      key === "constructor" ||
      key === "prototype"
    ) {
      throw new HttpsError(
          "invalid-argument",
          "Request data contains a prohibited property.",
      );
    }

    result[key] = canonicalize(value[key], depth + 1);
  }

  return result;
}

/**
 * Creates a SHA-256 request fingerprint.
 * @param {Object} requestData Request payload.
 * @return {string} SHA-256 fingerprint.
 */
function fingerprintRequest(requestData) {
  const canonicalData = canonicalize(requestData);
  const serialized = JSON.stringify(canonicalData);

  if (Buffer.byteLength(serialized, "utf8") > MAX_REQUEST_BYTES) {
    throw new HttpsError(
        "invalid-argument",
        "Request data exceeds the idempotency size limit.",
    );
  }

  return crypto.createHash("sha256")
      .update(serialized)
      .digest("hex");
}

/**
 * Creates a tenant-scoped idempotency document reference.
 * @param {string} uid Authenticated user ID.
 * @param {string} action Allowlisted action.
 * @param {string} key Idempotency key.
 * @return {FirebaseFirestore.DocumentReference} Document reference.
 */
function getDocumentRef(uid, action, key) {
  const documentId = crypto.createHash("sha256")
      .update(`${uid}:${action}:${key}`)
      .digest("hex");

  return getFirestore()
      .collection(IDEMPOTENCY_COLLECTION)
      .doc(documentId);
}

/**
 * Atomically reserves an operation or identifies a previous attempt.
 * @param {Object} userContext Trusted identity gateway context.
 * @param {string} action Allowlisted operation.
 * @param {string} key Client-generated idempotency key.
 * @param {Object} requestData Original operation request.
 * @return {Promise<Object>} Reservation outcome.
 */
async function reserveIdempotency(
    userContext,
    action,
    key,
    requestData,
) {
  const uid = validateUserContext(userContext);
  validateAction(action);
  validateKey(key);

  if (
    !requestData ||
    typeof requestData !== "object" ||
    Array.isArray(requestData)
  ) {
    throw new HttpsError(
        "invalid-argument",
        "A valid request object is required.",
    );
  }

  const fingerprint = fingerprintRequest(requestData);
  const ref = getDocumentRef(uid, action, key);
  const nowMs = Date.now();
  const ownerToken = crypto.randomUUID();

  return getFirestore().runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);

    if (snapshot.exists) {
      const existing = snapshot.data();

      if (
        existing.uid !== uid ||
        existing.action !== action ||
        existing.fingerprint !== fingerprint
      ) {
        throw new HttpsError(
            "already-exists",
            "This idempotency key was already used for a different request.",
        );
      }

      if (existing.status === "completed") {
        return {
          status: "replay",
          result: existing.result,
        };
      }

      if (existing.status === "processing") {
        const leaseExpired = existing.leaseExpiresAtMs <= nowMs;

        return {
          status: leaseExpired ? "recovery_required" : "in_progress",
          retryAfterMs: leaseExpired ?
            0 : existing.leaseExpiresAtMs - nowMs,
        };
      }

      throw new HttpsError(
          "failed-precondition",
          "The previous operation requires recovery.",
      );
    }

    transaction.create(ref, {
      uid,
      action,
      fingerprint,
      status: "processing",
      ownerToken,
      createdAt: Timestamp.fromMillis(nowMs),
      updatedAt: Timestamp.fromMillis(nowMs),
      leaseExpiresAtMs: nowMs + PROCESSING_LEASE_MS,
      expiresAt: Timestamp.fromMillis(nowMs + IDEMPOTENCY_TTL_MS),
    });

    return {
      status: "acquired",
      ownerToken,
    };
  });
}

/**
 * Marks an operation completed and stores its replay-safe result.
 * @param {Object} userContext Trusted identity gateway context.
 * @param {string} action Allowlisted operation.
 * @param {string} key Idempotency key.
 * @param {string} ownerToken Reservation owner token.
 * @param {Object} result JSON result to replay.
 * @return {Promise<Object>} Completion status.
 */
async function completeIdempotency(
    userContext,
    action,
    key,
    ownerToken,
    result,
) {
  const uid = validateUserContext(userContext);
  validateAction(action);
  validateKey(key);

  if (
    typeof ownerToken !== "string" ||
    ownerToken.length < 16 ||
    ownerToken.length > 128
  ) {
    throw new HttpsError(
        "invalid-argument",
        "A valid reservation token is required.",
    );
  }

  if (
    !result ||
    typeof result !== "object" ||
    Array.isArray(result)
  ) {
    throw new HttpsError(
        "invalid-argument",
        "A valid result object is required.",
    );
  }

  const safeResult = canonicalize(result);
  const serialized = JSON.stringify(safeResult);

  if (Buffer.byteLength(serialized, "utf8") > MAX_RESULT_BYTES) {
    throw new HttpsError(
        "invalid-argument",
        "Operation result exceeds the storage limit.",
    );
  }

  const ref = getDocumentRef(uid, action, key);
  const nowMs = Date.now();

  return getFirestore().runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);

    if (!snapshot.exists) {
      throw new HttpsError(
          "not-found",
          "The idempotency reservation was not found.",
      );
    }

    const existing = snapshot.data();

    if (
      existing.uid !== uid ||
      existing.action !== action ||
      existing.ownerToken !== ownerToken ||
      existing.status !== "processing"
    ) {
      throw new HttpsError(
          "permission-denied",
          "This reservation cannot be completed by this request.",
      );
    }

    transaction.update(ref, {
      status: "completed",
      result: safeResult,
      ownerToken: null,
      completedAt: Timestamp.fromMillis(nowMs),
      updatedAt: Timestamp.fromMillis(nowMs),
      expiresAt: Timestamp.fromMillis(nowMs + IDEMPOTENCY_TTL_MS),
    });

    return {status: "completed"};
  });
}

/**
 * Releases a reservation only when the caller knows no side effect occurred.
 * @param {Object} userContext Trusted identity gateway context.
 * @param {string} action Allowlisted operation.
 * @param {string} key Idempotency key.
 * @param {string} ownerToken Reservation owner token.
 * @return {Promise<Object>} Release status.
 */
async function releaseIdempotency(
    userContext,
    action,
    key,
    ownerToken,
) {
  const uid = validateUserContext(userContext);
  validateAction(action);
  validateKey(key);

  if (typeof ownerToken !== "string" || ownerToken.length < 16) {
    throw new HttpsError(
        "invalid-argument",
        "A valid reservation token is required.",
    );
  }

  const ref = getDocumentRef(uid, action, key);

  return getFirestore().runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);

    if (!snapshot.exists) {
      return {status: "not_found"};
    }

    const existing = snapshot.data();

    if (
      existing.uid !== uid ||
      existing.ownerToken !== ownerToken ||
      existing.status !== "processing"
    ) {
      throw new HttpsError(
          "permission-denied",
          "This reservation cannot be released by this request.",
      );
    }

    transaction.delete(ref);

    return {status: "released"};
  });
}

module.exports = {
  reserveIdempotency,
  completeIdempotency,
  releaseIdempotency,
  IDEMPOTENCY_ACTIONS,
};

