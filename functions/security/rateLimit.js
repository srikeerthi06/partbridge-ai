const crypto = require("node:crypto");
const {HttpsError} = require("firebase-functions/v2/https");
const {
  getFirestore,
  Timestamp,
} = require("firebase-admin/firestore");

const RATE_LIMIT_POLICIES = Object.freeze({
  registration_create: {maxRequests: 5, windowMs: 60 * 60 * 1000},
  ai_agent_request: {maxRequests: 30, windowMs: 60 * 1000},
  enquiry_create: {maxRequests: 10, windowMs: 60 * 1000},
  enquiry_image_read: {maxRequests: 30, windowMs: 60 * 1000},
  quotation_create: {maxRequests: 20, windowMs: 60 * 1000},
  supplier_call: {maxRequests: 5, windowMs: 60 * 60 * 1000},
  call_prepare: {maxRequests: 30, windowMs: 60 * 1000},
  call_consent: {maxRequests: 20, windowMs: 60 * 1000},
  conversation_manage: {maxRequests: 60, windowMs: 60 * 1000},
  conversation_send: {maxRequests: 120, windowMs: 60 * 1000},
  inventory_write: {maxRequests: 60, windowMs: 60 * 1000},
  inventory_list: {maxRequests: 60, windowMs: 60 * 1000},
  profile_update: {maxRequests: 30, windowMs: 60 * 1000},
  supplier_inventory_search: {maxRequests: 30, windowMs: 60 * 1000},
  catalogue_search: {maxRequests: 60, windowMs: 60 * 1000},
  quotation_request: {maxRequests: 10, windowMs: 60 * 1000},
  quotation_respond: {maxRequests: 30, windowMs: 60 * 1000},
  order_create: {maxRequests: 10, windowMs: 60 * 1000},
  order_respond: {maxRequests: 30, windowMs: 60 * 1000},
  order_request_create: {maxRequests: 20, windowMs: 60 * 1000},
  order_discovery_refresh: {maxRequests: 30, windowMs: 60 * 1000},
  presence_update: {maxRequests: 60, windowMs: 60 * 1000},
  order_call_retry: {maxRequests: 15, windowMs: 60 * 60 * 1000},
  record_list: {maxRequests: 60, windowMs: 60 * 1000},
});

const RATE_LIMIT_COLLECTION = "_security_rate_limits";

/**
 * Validates trusted backend identity context.
 * @param {Object} userContext Authenticated backend user context.
 * @param {string} action Rate-limit operation name.
 * @return {string} Trusted user ID.
 */
function validateUserContext(userContext, action) {
  if (
    !userContext ||
    typeof userContext.uid !== "string" ||
    userContext.uid.length === 0 ||
    userContext.tenantId !== userContext.uid ||
    ! (
      (action === "registration_create" &&
        userContext.role === "registration") ||
      (action !== "registration_create" &&
        ["buyer", "supplier"].includes(userContext.role))
    )
  ) {
    throw new HttpsError(
        "permission-denied",
        "A valid authenticated user context is required.",
    );
  }

  return userContext.uid;
}

/**
 * Consumes one request from the user's configured rate limit.
 * @param {Object} userContext Trusted context from the identity gateway.
 * @param {string} action Allowlisted operation name.
 * @return {Promise<Object>} Remaining quota and reset timestamp.
 */
async function consumeRateLimit(userContext, action) {
  const uid = validateUserContext(userContext, action);
  const policy = RATE_LIMIT_POLICIES[action];

  if (!policy) {
    throw new HttpsError(
        "invalid-argument",
        "This rate-limit action is not permitted.",
    );
  }

  const nowMs = Date.now();
  const documentId = crypto
      .createHash("sha256")
      .update(`${uid}:${action}`)
      .digest("hex");

  const rateLimitRef = getFirestore()
      .collection(RATE_LIMIT_COLLECTION)
      .doc(documentId);

  return getFirestore().runTransaction(async (transaction) => {
    const snapshot = await transaction.get(rateLimitRef);

    let windowStartMs = nowMs;
    let requestCount = 1;

    if (snapshot.exists) {
      const existing = snapshot.data();

      if (
        !Number.isSafeInteger(existing.windowStartMs) ||
        !Number.isSafeInteger(existing.requestCount) ||
        existing.requestCount < 0
      ) {
        throw new HttpsError(
            "internal",
            "Rate-limit data is invalid. Request blocked.",
        );
      }

      const windowEndMs = existing.windowStartMs + policy.windowMs;

      if (nowMs < windowEndMs) {
        if (existing.requestCount >= policy.maxRequests) {
          throw new HttpsError(
              "resource-exhausted",
              "Too many requests. Please try again later.",
              {
                retryAfterMs: Math.max(0, windowEndMs - nowMs),
              },
          );
        }

        windowStartMs = existing.windowStartMs;
        requestCount = existing.requestCount + 1;
      }
    }

    const resetAtMs = windowStartMs + policy.windowMs;

    transaction.set(rateLimitRef, {
      action,
      requestCount,
      windowStartMs,
      expiresAt: Timestamp.fromMillis(
          resetAtMs + policy.windowMs,
      ),
      updatedAt: Timestamp.fromMillis(nowMs),
    });

    return {
      allowed: true,
      remaining: policy.maxRequests - requestCount,
      resetAt: resetAtMs,
    };
  });
}

module.exports = {
  consumeRateLimit,
  RATE_LIMIT_POLICIES,
};

