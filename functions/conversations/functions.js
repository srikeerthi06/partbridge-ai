const crypto = require("node:crypto");
const {onCall, HttpsError} = require("firebase-functions/v2/https");
const {getFirestore, FieldValue} = require("firebase-admin/firestore");
const {
  validateObject,
  requiredString,
  optionalString,
  validateRequestSize,
} = require("../security/validation");
const {consumeRateLimit} = require("../security/rateLimit");
const {authorizeTenantCollection} = require("../security/authorize");
const {writeAuditLog} = require("../security/audit");

const db = getFirestore();
const ENFORCE_APP_CHECK = process.env.PARTBRIDGE_ENFORCE_APP_CHECK === "true";
const OPTIONS = {region: "asia-south1", maxInstances: 10,
  enforceAppCheck: ENFORCE_APP_CHECK};
const SESSION_ID_RE = /^[A-Za-z0-9_-]{16,128}$/;
const EVENT_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;

/**
 * Validates a persistent session ID format.
 * @param {unknown} value Client session ID.
 * @return {string} Validated session ID.
 */
function requireSessionId(value) {
  if (typeof value !== "string" || !SESSION_ID_RE.test(value)) {
    throw new HttpsError("invalid-argument", "Invalid conversation session.");
  }
  return value;
}

/**
 * Validates bounded plain session state without temporary or secret keys.
 * @param {unknown} raw State object.
 * @return {object} Sanitized JSON state map.
 */
function sanitizeState(raw) {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new HttpsError("invalid-argument", "Invalid session state.");
  }
  const json = JSON.stringify(raw);
  if (Buffer.byteLength(json, "utf8") > 8192) {
    throw new HttpsError("invalid-argument", "Session state exceeds limit.");
  }
  const out = {};
  Object.keys(raw).forEach((key) => {
    if (key.startsWith("temp:")) return;
    if (/token|secret|password|api_?key/i.test(key)) return;
    out[key] = raw[key];
  });
  return out;
}

/**
 * Best-effort audit entry for cross-tenant or role-mismatched session access.
 * @param {object} user Trusted user context.
 * @param {string} sessionId Requested session ID.
 * @return {void}
 */
function auditSessionDenied(user, sessionId) {
  writeAuditLog(user, {
    action: "account.access_denied",
    resourceType: "conversation",
    resourceId: sessionId,
    outcome: "denied",
  }).catch(() => {});
}

/**
 * Wraps unexpected errors safely without leaking internal details.
 * @param {string} label Log label.
 * @param {Function} fn Async handler.
 * @return {Promise<*>} Result.
 */
async function safely(label, fn) {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    console.error(`${label} failed:`, error);
    throw new HttpsError("internal", "Conversation service unavailable.");
  }
}

exports.createConversationSession = onCall(OPTIONS, async (request) => {
  const user = await authorizeTenantCollection(
      request, "conversations:send", "conversations");
  const data = request.data || {};
  validateRequestSize(data, 12000);
  validateObject(data, ["appName", "sessionId", "title", "state"]);
  if (data.appName !== undefined && data.appName !== "partbridge_ai") {
    throw new HttpsError("invalid-argument", "Invalid appName.");
  }
  const sessionId = data.sessionId !== undefined ?
    requireSessionId(data.sessionId) : crypto.randomUUID();
  const title = optionalString(data.title, "title", 100) ||
    "New conversation";
  const state = sanitizeState(data.state);
  await consumeRateLimit(user, "conversation_manage");

  return safely("createConversationSession", async () => {
    const docRef = user.collection.doc(sessionId);
    const nowMs = Date.now();
    await db.runTransaction(async (tx) => {
      const existing = await tx.get(docRef);
      if (existing.exists) {
        throw new HttpsError("already-exists", "Session already exists.");
      }
      tx.create(docRef, {
        sessionId,
        tenantId: user.tenantId,
        ownerUid: user.uid,
        role: user.role,
        appName: "partbridge_ai",
        title,
        status: "active",
        state,
        messageCount: 0,
        eventCount: 0,
        preview: "",
        lastUpdateTime: nowMs / 1000,
        createdAtMs: nowMs,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
    });
    await writeAuditLog(user, {
      action: "conversation.created",
      resourceType: "conversation",
      resourceId: sessionId,
      outcome: "success",
    }).catch(() => {});
    return {
      success: true,
      session: {
        sessionId,
        appName: "partbridge_ai",
        role: user.role,
        title,
        state,
        lastUpdateTime: nowMs / 1000,
        messageCount: 0,
        preview: "",
      },
    };
  });
});

exports.getConversationSession = onCall(OPTIONS, async (request) => {
  const user = await authorizeTenantCollection(
      request, "conversations:read", "conversations");
  const data = request.data || {};
  validateRequestSize(data, 2000);
  validateObject(data, ["sessionId"]);
  const sessionId = requireSessionId(data.sessionId);
  await consumeRateLimit(user, "record_list");

  return safely("getConversationSession", async () => {
    const docRef = user.collection.doc(sessionId);
    const snap = await docRef.get();
    if (!snap.exists) {
      auditSessionDenied(user, sessionId);
      throw new HttpsError("not-found", "Conversation session not found.");
    }
    const rec = snap.data();
    if (rec.ownerUid !== user.uid || rec.role !== user.role ||
        rec.status !== "active") {
      auditSessionDenied(user, sessionId);
      throw new HttpsError("not-found", "Conversation session not found.");
    }
    const evSnap = await docRef.collection("events")
        .orderBy("seq", "asc").limit(200).get();
    const events = evSnap.docs.map((d) => d.data().event);
    return {
      success: true,
      session: {
        sessionId: rec.sessionId,
        appName: rec.appName || "partbridge_ai",
        role: rec.role,
        title: rec.title || "Conversation",
        state: rec.state || {},
        lastUpdateTime: rec.lastUpdateTime || 0,
        messageCount: rec.messageCount || 0,
        preview: rec.preview || "",
      },
      events,
    };
  });
});

exports.listConversationSessions = onCall(OPTIONS, async (request) => {
  const user = await authorizeTenantCollection(
      request, "conversations:read", "conversations");
  const data = request.data || {};
  validateRequestSize(data, 1000);
  validateObject(data, ["limit"]);
  let limit = 25;
  if (data.limit !== undefined) {
    if (!Number.isInteger(data.limit) || data.limit < 1 || data.limit > 50) {
      throw new HttpsError("invalid-argument", "Invalid limit.");
    }
    limit = data.limit;
  }
  await consumeRateLimit(user, "record_list");

  return safely("listConversationSessions", async () => {
    const snap = await user.collection
        .orderBy("lastUpdateTime", "desc").limit(limit).get();
    const sessions = snap.docs
        .map((d) => d.data())
        .filter((r) => r.ownerUid === user.uid && r.role === user.role &&
          r.status === "active")
        .map((r) => ({
          sessionId: r.sessionId,
          role: r.role,
          title: r.title || "Conversation",
          preview: r.preview || "",
          messageCount: r.messageCount || 0,
          lastUpdateTime: r.lastUpdateTime || 0,
          createdAtMs: r.createdAtMs || 0,
        }));
    return {success: true, role: user.role, sessions};
  });
});

exports.appendConversationEvent = onCall(OPTIONS, async (request) => {
  const user = await authorizeTenantCollection(
      request, "conversations:send", "conversations");
  const data = request.data || {};
  validateRequestSize(data, 64000);
  validateObject(data, [
    "sessionId", "event", "lastUpdateTime", "stateDelta", "title", "preview",
  ]);
  const sessionId = requireSessionId(data.sessionId);
  if (!data.event || typeof data.event !== "object" ||
      Array.isArray(data.event)) {
    throw new HttpsError("invalid-argument", "Invalid conversation event.");
  }
  const eventIdRaw = data.event.id;
  const eventId = typeof eventIdRaw === "string" &&
    EVENT_ID_RE.test(eventIdRaw) ?
    eventIdRaw : crypto.randomUUID();
  const title = optionalString(data.title, "title", 100);
  const preview = optionalString(data.preview, "preview", 180);
  const stateDelta = data.stateDelta !== undefined ?
    sanitizeState(data.stateDelta) : null;
  const lastUpdateTime = typeof data.lastUpdateTime === "number" &&
    Number.isFinite(data.lastUpdateTime) && data.lastUpdateTime > 0 ?
    data.lastUpdateTime : Date.now() / 1000;
  const eventPayload = JSON.parse(JSON.stringify(data.event));
  if (Buffer.byteLength(JSON.stringify(eventPayload), "utf8") > 48000) {
    throw new HttpsError("invalid-argument", "Event exceeds size limit.");
  }
  await consumeRateLimit(user, "conversation_send");

  return safely("appendConversationEvent", async () => {
    const docRef = user.collection.doc(sessionId);
    const eventRef = docRef.collection("events").doc(eventId);
    const isUserTurn = data.event.author === "user";

    await db.runTransaction(async (tx) => {
      const [sSnap, eSnap] = await Promise.all([
        tx.get(docRef), tx.get(eventRef),
      ]);
      if (!sSnap.exists) {
        auditSessionDenied(user, sessionId);
        throw new HttpsError("not-found", "Conversation session not found.");
      }
      const rec = sSnap.data();
      if (rec.ownerUid !== user.uid || rec.role !== user.role ||
          rec.status !== "active") {
        auditSessionDenied(user, sessionId);
        throw new HttpsError("not-found", "Conversation session not found.");
      }
      if (eSnap.exists) return;

      const seq = (rec.eventCount || 0) + 1;
      tx.create(eventRef, {
        eventId,
        seq,
        event: eventPayload,
        createdAt: FieldValue.serverTimestamp(),
      });

      const mergedState = Object.assign({}, rec.state || {});
      if (stateDelta) {
        Object.keys(stateDelta).forEach((k) => {
          mergedState[k] = stateDelta[k];
        });
      }
      const hasVisibleText = Boolean(preview);
      const nextCount = (rec.messageCount || 0) + (hasVisibleText ? 1 : 0);
      const update = {
        eventCount: seq,
        messageCount: nextCount,
        state: mergedState,
        lastUpdateTime,
        updatedAt: FieldValue.serverTimestamp(),
      };
      if (preview) update.preview = preview;
      if (title && (!rec.title || rec.title === "New conversation")) {
        update.title = title;
      }
      tx.update(docRef, update);
    });

    if (isUserTurn) {
      await writeAuditLog(user, {
        action: "conversation.message_sent",
        resourceType: "conversation",
        resourceId: sessionId,
        outcome: "success",
      }).catch(() => {});
    }
    return {success: true, sessionId, eventId};
  });
});

exports.deleteConversationSession = onCall(OPTIONS, async (request) => {
  const user = await authorizeTenantCollection(
      request, "conversations:send", "conversations");
  const data = request.data || {};
  validateRequestSize(data, 2000);
  validateObject(data, ["sessionId"]);
  const sessionId = requiredString(data.sessionId, "sessionId", 128);
  requireSessionId(sessionId);
  await consumeRateLimit(user, "conversation_manage");

  return safely("deleteConversationSession", async () => {
    const docRef = user.collection.doc(sessionId);
    const snap = await docRef.get();
    if (!snap.exists || snap.data().ownerUid !== user.uid ||
        snap.data().role !== user.role) {
      auditSessionDenied(user, sessionId);
      throw new HttpsError("not-found", "Conversation session not found.");
    }
    const evSnap = await docRef.collection("events").limit(500).get();
    for (let i = 0; i < evSnap.docs.length; i += 400) {
      const batch = db.batch();
      evSnap.docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
    await docRef.delete();
    await writeAuditLog(user, {
      action: "conversation.deleted",
      resourceType: "conversation",
      resourceId: sessionId,
      outcome: "success",
    }).catch(() => {});
    return {success: true, sessionId};
  });
});
