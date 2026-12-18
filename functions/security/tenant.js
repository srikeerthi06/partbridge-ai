const {HttpsError} = require("firebase-functions/v2/https");
const {getFirestore} = require("firebase-admin/firestore");

const ALLOWED_COLLECTIONS = [
  "inventory",
  "enquiries",
  "quotations",
  "orders",
  "conversations",
  "agent_memory",
  "audit_logs",
  "calls",
  "call_batches",
  "voice_quotations",
];

/**
 * Validates that a resource belongs to the user's tenant.
 * @param {object} userContext Trusted context from requireActiveUser.
 * @param {string} resourceTenantId Resource tenant ID.
 * @return {void}
 */
function assertTenantAccess(userContext, resourceTenantId) {
  if (
    !userContext ||
    typeof userContext.uid !== "string" ||
    userContext.tenantId !== userContext.uid ||
    typeof resourceTenantId !== "string" ||
    resourceTenantId !== userContext.tenantId
  ) {
    throw new HttpsError(
        "permission-denied",
        "You are not authorized to access this tenant's data.",
    );
  }
}

/**
 * Returns a private collection scoped to the authenticated tenant.
 * @param {object} userContext Trusted context from requireActiveUser.
 * @param {string} collectionName Allowed private collection name.
 * @return {FirebaseFirestore.CollectionReference}
 */
function getTenantCollection(userContext, collectionName) {
  if (
    !userContext ||
    typeof userContext.uid !== "string" ||
    userContext.tenantId !== userContext.uid
  ) {
    throw new HttpsError("permission-denied", "Invalid tenant context.");
  }

  if (!ALLOWED_COLLECTIONS.includes(collectionName)) {
    throw new HttpsError("invalid-argument", "Invalid collection.");
  }

  return getFirestore()
      .collection("tenants")
      .doc(userContext.tenantId)
      .collection(collectionName);
}

module.exports = {
  assertTenantAccess,
  getTenantCollection,
};
