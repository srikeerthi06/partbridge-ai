const {HttpsError} = require("firebase-functions/v2/https");
const {requirePermission} = require("./rbac");
const {getTenantCollection} = require("./tenant");

const COLLECTION_PERMISSIONS = Object.freeze({
  inventory: ["inventory:manage"],
  enquiries: [
    "enquiries:create",
    "enquiries:read",
    "enquiries:respond",
  ],
  quotations: [
    "quotations:create",
    "quotations:request",
    "quotations:read",
  ],
  orders: [
    "orders:create",
    "orders:read",
    "orders:respond",
  ],
  conversations: [
    "conversations:read",
    "conversations:send",
  ],
});

/**
 * Checks whether a permission is valid for a collection.
 * @param {string} collectionName Private collection name.
 * @param {string} permission Required permission.
 * @return {void}
 */
function assertCollectionPermission(collectionName, permission) {
  const allowed = COLLECTION_PERMISSIONS[collectionName];

  if (!allowed || !allowed.includes(permission)) {
    throw new HttpsError(
        "permission-denied",
        "This permission cannot access the requested collection.",
    );
  }
}

/**
 * Authorizes a user and provides access to their private collection.
 * @param {object} request Firebase callable request.
 * @param {string} permission Required RBAC permission.
 * @param {string} collectionName Private tenant collection name.
 * @return {Promise<object>} Authorized context and scoped collection.
 */
async function authorizeTenantCollection(
    request,
    permission,
    collectionName,
) {
  assertCollectionPermission(collectionName, permission);

  const userContext = await requirePermission(request, permission);
  const collection = getTenantCollection(userContext, collectionName);

  return Object.freeze({
    uid: userContext.uid,
    tenantId: userContext.tenantId,
    role: userContext.role,
    collection,
  });
}

module.exports = {
  authorizeTenantCollection,
  assertCollectionPermission,
};
