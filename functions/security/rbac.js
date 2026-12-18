const {HttpsError} = require("firebase-functions/v2/https");
const {requireActiveUser} = require("./gateway");

const ROLE_PERMISSIONS = Object.freeze({
  buyer: Object.freeze([
    "marketplace:search",
    "enquiries:create",
    "enquiries:read",
    "suppliers:shortlist",
    "calls:approve",
    "calls:read",
    "quotations:request",
    "quotations:read",
    "orders:create",
    "orders:read",
    "conversations:read",
    "conversations:send",
  ]),

  supplier: Object.freeze([
    "marketplace:publish",
    "inventory:manage",
    "enquiries:read",
    "enquiries:respond",
    "quotations:create",
    "quotations:read",
    "orders:read",
    "orders:respond",
    "calls:consent",
    "calls:read",
    "presence:update",
    "conversations:read",
    "conversations:send",
  ]),
});

/**
 * Checks whether a trusted user context has a specific permission.
 * @param {object} userContext Trusted context from the security gateway.
 * @param {string} permission Required permission identifier.
 * @return {void}
 */
function assertPermission(userContext, permission) {
  if (
    !userContext ||
    typeof userContext.uid !== "string" ||
    userContext.tenantId !== userContext.uid ||
    !Object.prototype.hasOwnProperty.call(
        ROLE_PERMISSIONS,
        userContext.role,
    ) ||
    typeof permission !== "string"
  ) {
    throw new HttpsError(
        "permission-denied",
        "Invalid authorization context.",
    );
  }

  const permissions = ROLE_PERMISSIONS[userContext.role];

  if (!permissions.includes(permission)) {
    throw new HttpsError(
        "permission-denied",
        "Your account role does not have permission for this operation.",
    );
  }
}

/**
 * Authenticates an active user and checks their permission.
 * @param {object} request Firebase callable request.
 * @param {string} permission Required permission identifier.
 * @return {Promise<object>} Trusted authorized user context.
 */
async function requirePermission(request, permission) {
  const userContext = await requireActiveUser(request);

  assertPermission(userContext, permission);

  return userContext;
}

module.exports = {
  assertPermission,
  requirePermission,
  ROLE_PERMISSIONS,
};
