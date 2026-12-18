const {HttpsError} = require("firebase-functions/v2/https");
const {FieldValue} = require("firebase-admin/firestore");
const {getTenantCollection} = require("./tenant");

const ALLOWED_ACTIONS = [
  "inventory.created",
  "inventory.updated",
  "inventory.deleted",
  "enquiry.created",
  "enquiry.responded",
  "quotation.created",
  "quotation.updated",
  "quotation.requested",
  "quotation.received",
  "quotation.issued",
  "quotation.declined",
  "order.placed",
  "order.received",
  "order.accepted",
  "order.rejected",
  "call.approved",
  "call.initiated",
  "call.completed",
  "call.cancelled",
  "call.consent_updated",
  "conversation.created",
  "conversation.message_sent",
  "conversation.deleted",
  "marketplace.listing_published",
  "account.access_denied",
  "account.language_updated",
];

const ALLOWED_OUTCOMES = ["success", "denied", "failure"];

/**
 * Writes a security audit event to the user's private audit log.
 * @param {object} userContext Trusted context from the security gateway.
 * @param {object} event Backend-generated audit event.
 * @return {Promise<string>} Created audit event document ID.
 */
async function writeAuditLog(userContext, event) {
  if (
    !userContext ||
    typeof userContext.uid !== "string" ||
    userContext.tenantId !== userContext.uid ||
    !["buyer", "supplier"].includes(userContext.role)
  ) {
    throw new HttpsError(
        "permission-denied",
        "Invalid audit identity.",
    );
  }

  if (
    !event ||
    typeof event !== "object" ||
    Array.isArray(event) ||
    Object.keys(event).some(
        (key) => !["action", "resourceType", "resourceId", "outcome"]
            .includes(key),
    )
  ) {
    throw new HttpsError(
        "invalid-argument",
        "Invalid audit event.",
    );
  }

  if (!ALLOWED_ACTIONS.includes(event.action)) {
    throw new HttpsError(
        "invalid-argument",
        "Unsupported audit action.",
    );
  }

  if (!ALLOWED_OUTCOMES.includes(event.outcome)) {
    throw new HttpsError(
        "invalid-argument",
        "Invalid audit outcome.",
    );
  }

  if (
    event.resourceType !== undefined &&
    (typeof event.resourceType !== "string" ||
      event.resourceType.length > 60)
  ) {
    throw new HttpsError(
        "invalid-argument",
        "Invalid audit resource type.",
    );
  }

  if (
    event.resourceId !== undefined &&
    (typeof event.resourceId !== "string" ||
      event.resourceId.length > 128)
  ) {
    throw new HttpsError(
        "invalid-argument",
        "Invalid audit resource ID.",
    );
  }

  const auditCollection = getTenantCollection(
      userContext,
      "audit_logs",
  );

  const auditRecord = {
    actorUid: userContext.uid,
    actorRole: userContext.role,
    tenantId: userContext.tenantId,
    action: event.action,
    resourceType: event.resourceType || null,
    resourceId: event.resourceId || null,
    outcome: event.outcome,
    createdAt: FieldValue.serverTimestamp(),
  };

  const document = await auditCollection.add(auditRecord);

  return document.id;
}

module.exports = {
  writeAuditLog,
};
