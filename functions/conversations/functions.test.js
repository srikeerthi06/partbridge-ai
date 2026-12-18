const test = require("node:test");
const assert = require("node:assert/strict");

process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || "partbridge-ai";
const fakeDb = require("../testing/fakeFirestore").install();

const {getFirestore} = require("firebase-admin/firestore");
const fns = require("../index.js");
const db = getFirestore();

/**
 * Invokes a Firebase callable with optional authenticated user context.
 * @param {string} name Exported callable name.
 * @param {string|null} uid Authenticated UID or null.
 * @param {object} data Request payload.
 * @return {Promise<*>} Callable response.
 */
function call(name, uid, data) {
  const auth = uid ? {
    uid,
    token: {email: `${uid}@example.com`, email_verified: true},
  } : undefined;
  return fns[name].run({data, auth, rawRequest: {}});
}

/**
 * Seeds an active user profile for testing.
 * @param {string} uid User ID.
 * @param {string} role Account role.
 * @return {Promise<void>}
 */
async function seedUser(uid, role) {
  await db.collection("users").doc(uid).set({
    uid, role, status: "active", name: uid, companyName: `${uid} Corp`,
    email: `${uid}@example.com`, phone: "+919999900000",
    industry: "Manufacturing", location: "Pune", productCategories: [],
  });
}

test.beforeEach(async () => {
  fakeDb.reset();
  await seedUser("buyA", "buyer");
  await seedUser("buyB", "buyer");
  await seedUser("supA", "supplier");
  await seedUser("supB", "supplier");
});

test("conversations enforce authentication and reject forged identity",
    async () => {
      await assert.rejects(
          call("createConversationSession", null, {}),
          {code: "unauthenticated"},
      );
      await assert.rejects(
          call("listConversationSessions", null, {}),
          {code: "unauthenticated"},
      );
      await assert.rejects(
          call("createConversationSession", "buyA", {ownerUid: "buyB"}),
          {code: "invalid-argument"},
      );
      await assert.rejects(
          call("createConversationSession", "buyA", {role: "supplier"}),
          {code: "invalid-argument"},
      );
    });

test("sessions isolate tenants and role across buyers and suppliers",
    async () => {
      const created = await call("createConversationSession", "buyA", {
        state: {"role": "buyer", "temp:ephemeral": "drop"},
      });
      const sid = created.session.sessionId;
      assert.ok(sid.length >= 16);
      assert.equal(created.session.state["temp:ephemeral"], undefined);

      await call("appendConversationEvent", "buyA", {
        sessionId: sid,
        event: {id: "ev-1", author: "user", timestamp: 1000,
          content: {role: "user", parts: [{text: "Find SKF 6205"}]}},
        lastUpdateTime: 1000,
        title: "Find SKF 6205",
        preview: "Find SKF 6205",
      });
      // Idempotent duplicate event does not double-append
      await call("appendConversationEvent", "buyA", {
        sessionId: sid,
        event: {id: "ev-1", author: "user", timestamp: 1000,
          content: {role: "user", parts: [{text: "Find SKF 6205"}]}},
        lastUpdateTime: 1000,
      });

      const mine = await call("getConversationSession", "buyA",
          {sessionId: sid});
      assert.equal(mine.events.length, 1);
      assert.equal(mine.session.title, "Find SKF 6205");

      // Buyer B & Suppliers A/B cannot read, append, or delete Buyer A session
      for (const other of ["buyB", "supA", "supB"]) {
        await assert.rejects(
            call("getConversationSession", other, {sessionId: sid}),
            {code: "not-found"},
        );
        await assert.rejects(
            call("appendConversationEvent", other, {
              sessionId: sid,
              event: {id: "ev-x", author: "user"},
              lastUpdateTime: 1001,
            }),
            {code: "not-found"},
        );
        await assert.rejects(
            call("deleteConversationSession", other, {sessionId: sid}),
            {code: "not-found"},
        );
      }

      const listB = await call("listConversationSessions", "buyB", {});
      assert.equal(listB.sessions.length, 0);
    });

test("role-changed user cannot open session created under previous role",
    async () => {
      const created = await call("createConversationSession", "supA", {});
      const sid = created.session.sessionId;
      await db.collection("users").doc("supA").update({role: "buyer"});
      await assert.rejects(
          call("getConversationSession", "supA", {sessionId: sid}),
          {code: "not-found"},
      );
    });

test("deleting a session leaves marketplace orders & quotations intact",
    async () => {
      const orderRef = db.collection("tenants").doc("buyA")
          .collection("orders").doc("0".repeat(32));
      await orderRef.set({orderId: "0".repeat(32), status: "confirmed"});

      const s1 = (await call("createConversationSession", "buyA", {}))
          .session.sessionId;
      const s2 = (await call("createConversationSession", "buyA", {}))
          .session.sessionId;
      await call("deleteConversationSession", "buyA", {sessionId: s1});

      const remaining = await call("listConversationSessions", "buyA", {});
      assert.equal(remaining.sessions.length, 1);
      assert.equal(remaining.sessions[0].sessionId, s2);
      assert.equal((await orderRef.get()).exists, true);
    });
