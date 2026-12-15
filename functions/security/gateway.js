const {HttpsError} = require("firebase-functions/v2/https");
const {getFirestore} = require("firebase-admin/firestore");

const VALID_ROLES = ["buyer", "supplier"];

/**
 * Validates an authenticated user's active account and role.
 * @param {object} request Firebase callable request.
 * @param {string[]} allowedRoles Roles permitted for this operation.
 * @return {Promise<object>} Trusted user identity and profile.
 */
async function requireActiveUser(request, allowedRoles = VALID_ROLES) {
  // 1. Authentication
  if (!request.auth || !request.auth.uid) {
    throw new HttpsError(
        "unauthenticated",
        "Authentication is required.",
    );
  }

  const uid = request.auth.uid;

  // 2. Load trusted server-side profile
  const profileRef = getFirestore().collection("users").doc(uid);
  const profileSnapshot = await profileRef.get();

  if (!profileSnapshot.exists) {
    throw new HttpsError(
        "permission-denied",
        "Account profile not found.",
    );
  }

  const profile = profileSnapshot.data();

  // 3. Validate identity and role
  if (
    profile.uid !== uid ||
    !VALID_ROLES.includes(profile.role)
  ) {
    throw new HttpsError(
        "permission-denied",
        "Invalid account identity or role.",
    );
  }

  // 4. Validate account status
  if (profile.status !== "active") {
    throw new HttpsError(
        "permission-denied",
        "Your account is not active.",
    );
  }

  // 5. Validate operation-specific role
  if (
    !Array.isArray(allowedRoles) ||
    !allowedRoles.includes(profile.role)
  ) {
    throw new HttpsError(
        "permission-denied",
        "You are not authorized for this operation.",
    );
  }

  // Return only trusted server-verified identity information.
  return Object.freeze({
    uid,
    tenantId: uid,
    role: profile.role,
    profile,
  });
}

module.exports = {
  requireActiveUser,
};


