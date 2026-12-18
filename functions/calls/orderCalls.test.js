const test = require("node:test");
const assert = require("node:assert/strict");

process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || "partbridge-ai";
process.env.FUNCTIONS_EMULATOR = "true";
const fakeDb = require("../testing/fakeFirestore").install();

const {getFirestore} = require("firebase-admin/firestore");
const fns = require("../index.js");
const {assertCallingHoursAllowed} = require("./orderHelpers");
const db = getFirestore();

/**
 * Invoke a Cloud Function callable with optional authenticated user & headers.
 * @param {string} name Callable export name.
 * @param {string|null} uid Authenticated UID.
 * @param {object} data Request payload.
 * @param {object} headers HTTP headers.
 * @return {Promise<*>} Callable response.
 */
function call(name, uid, data, headers = {}) {
  const auth = uid ? {
    uid,
    token: {email: `${uid}@example.com`, email_verified: true},
  } : undefined;
  return fns[name].run({data, auth, rawRequest: {headers}});
}

const INTERNAL_HEADERS = {
  "x-partbridge-internal-key": "local-emulator-telephony-bridge-key",
};

/**
 * Seed a user profile.
 * @param {string} uid User UID.
 * @param {string} role User role.
 * @param {object} extra Extra profile fields.
 * @return {Promise<void>}
 */
async function seedUser(uid, role, extra = {}) {
  await db.collection("users").doc(uid).set(Object.assign({
    uid,
    role,
    status: "active",
    name: uid,
    companyName: `${uid} Industrial Pvt Ltd`,
    email: `${uid}@example.com`,
    phone: "+919876543210",
    industry: "Industrial CNC",
    location: "Nagpur",
    productCategories: ["Bearings"],
  }, extra));
}

/**
 * Seed an active listed supplier item.
 * @param {string} uid Supplier UID.
 * @param {string} suffix Item suffix.
 * @return {Promise<string>} Item ID.
 */
async function seedInventory(uid, suffix) {
  const res = await call("upsertInventoryItem", uid, {
    idempotencyKey: `ordcall-inv-${uid}-${suffix}-0123456789`,
    productName: "Deep Groove Ball Bearing 6205",
    partNumber: "6205-2RS",
    brand: "SKF",
    compatibleModels: ["HAAS-VF2"],
    quantity: 20,
    unitPrice: 1200,
    leadTimeDays: 3,
    listed: true,
    status: "active",
  });
  return res.itemId;
}

/**
 * Create a buyer procurement order matched to supA & supB.
 * @return {Promise<object>} Order creation result.
 */
async function createMatchedBuyerOrder() {
  return call("createBuyerOrderRequest", "buyA", {
    idempotencyKey: "ordcall-create-order-0123456789",
    productName: "Deep Groove Ball Bearing 6205",
    partNumber: "6205-2RS",
    brand: "SKF",
    modelNumber: "HAAS-VF2",
    description: "Need OEM/genuine spares for spindle overhaul.",
    quantity: 5,
    deliveryAddress: "MIHAN SEZ, Nagpur",
  });
}

test.beforeEach(async () => {
  fakeDb.reset();
  delete process.env.TEST_CALL_ALLOWLIST_NUMBER;
  delete process.env.OMNIDIMENSION_API_KEY;
  delete process.env.OMNIDIMENSION_AGENT_ID;
  delete process.env.ALLOW_OUTSIDE_CALL_HOURS;

  await seedUser("buyA", "buyer");
  await seedUser("buyB", "buyer");
  await seedUser("supA", "supplier", {phone: "+919820011111"});
  await seedUser("supB", "supplier", {phone: "+919820022222"});
  await seedInventory("supA", "A");
  await seedInventory("supB", "B");

  await call("updateSupplierCallConsent", "supA", {
    optedIn: true,
    preferredLanguage: "mr-IN",
    policyVersion: "2026-stage10-v1",
    recordingConsent: true,
  });
});

test("order voice calls sync 14 fields safely without auto-confirming stock",
    async () => {
      const created = await createMatchedBuyerOrder();
      const orderId = created.orderId;
      const orderSnap = await db.collection("tenants").doc("buyA")
          .collection("orders").doc(orderId).get();
      const discovery = orderSnap.data().discoverySuppliers;
      const supAEntry = discovery.find((d) =>
        d.supplierCompanyName.includes("supA"));
      const supBEntry = discovery.find((d) =>
        d.supplierCompanyName.includes("supB"));
      assert.ok(supAEntry && supBEntry);
      assert.equal(supAEntry.callConsentEligible, true);
      assert.equal(supBEntry.callConsentEligible, false);

      // Non-opted-in supplier B must be rejected
      await assert.rejects(
          call("authorizeOrderSupplierCalls", "buyA", {
            idempotencyKey: "ordcall-no-consent-0123456789",
            orderId,
            supplierMatchIds: [supBEntry.supplierOrderId],
            callPurpose: "Check stock and pricing.",
            language: "mr-IN",
            maxConcurrentCalls: 1,
            buyerConfirmation: true,
            recordingNoticeAcknowledged: true,
            callMode: "mock_demo",
          }),
          {code: "failed-precondition"},
      );

      // Eligible supplier A authorization succeeds & links order IDs
      const authRes = await call("authorizeOrderSupplierCalls", "buyA", {
        idempotencyKey: "ordcall-valid-auth-0123456789",
        orderId,
        supplierMatchIds: [supAEntry.supplierOrderId],
        callPurpose: "Confirm stock, unit price, tax, warranty, and ETA.",
        language: "mr-IN",
        maxConcurrentCalls: 1,
        buyerConfirmation: true,
        recordingNoticeAcknowledged: true,
        callMode: "mock_demo",
      });
      assert.equal(authRes.success, true);
      assert.equal(authRes.calls.length, 1);
      const callId = authRes.calls[0].callId;
      const batchId = authRes.batchId;

      // Cross-tenant callers rejected on order call endpoints
      await assert.rejects(
          call("listOrderCalls", "buyB", {orderId}),
          {code: "not-found"},
      );
      await assert.rejects(
          call("listOrderCalls", "supB", {
            orderId: supAEntry.supplierOrderId,
          }),
          {code: "not-found"},
      );

      // Duplicate authorization while queued is rejected
      await assert.rejects(
          call("authorizeOrderSupplierCalls", "buyA", {
            idempotencyKey: "ordcall-dup-auth-0123456789",
            orderId,
            supplierMatchIds: [supAEntry.supplierOrderId],
            callPurpose: "Duplicate test",
            language: "mr-IN",
            maxConcurrentCalls: 1,
            buyerConfirmation: true,
            recordingNoticeAcknowledged: true,
            callMode: "mock_demo",
          }),
          {code: "failed-precondition"},
      );

      // Mismatched webhook provider name is rejected
      await assert.rejects(
          call("recordInternalCallUpdate", null, {
            batchId,
            callId,
            status: "completed",
            eventId: "omni-evt-wrong-provider",
            providerName: "omnidimension",
          }, INTERNAL_HEADERS),
          {code: "permission-denied"},
      );

      // Internal update syncs summary, 14-field extract & transcript
      const updateRes = await call("recordInternalCallUpdate", null, {
        batchId,
        callId,
        status: "completed",
        eventId: "mock-evt-completed-1",
        providerName: "mock_demo",
        providerCallId: "demo-log-101",
        durationSeconds: 38,
        attempts: 1,
        callSummary: "Supplier confirmed 5 units in stock at Rs 1180 + GST.",
        transcript: "AI: Hello\nSupplier: Yes, 5 units available at 1180.",
        extracted: {
          requestedPartNumber: "6205-2RS",
          availability: "in_stock",
          availableQuantity: 5,
          partGrade: "genuine",
          condition: "new",
          unitPrice: 1180,
          taxInfo: "18% GST extra",
          deliveryEstimate: "2 business days",
          supplierDecision: "willing_to_supply",
        },
      }, INTERNAL_HEADERS);
      assert.equal(updateRes.duplicate, false);

      // Duplicate webhook eventId is idempotently ignored
      const dupRes = await call("recordInternalCallUpdate", null, {
        batchId,
        callId,
        status: "completed",
        eventId: "mock-evt-completed-1",
        providerName: "mock_demo",
        durationSeconds: 38,
        attempts: 1,
      }, INTERNAL_HEADERS);
      assert.equal(dupRes.duplicate, true);

      // Out-of-order non-terminal update must not regress completed call
      await call("recordInternalCallUpdate", null, {
        batchId,
        callId,
        status: "ringing",
        providerName: "mock_demo",
      }, INTERNAL_HEADERS);

      // Verify both Buyer & Supplier orders synced, NO phone leak,
      // and NO auto-quote / NO auto-confirm / NO inventory deduction!
      const buyerList = await call("listTenantRecords", "buyA", {
        kind: "orders", limit: 10,
      });
      const updatedBuyerOrder = buyerList.records.find(
          (r) => r.orderId === orderId);
      assert.equal(updatedBuyerOrder.status, "supplier_responded");
      assert.equal(updatedBuyerOrder.buyerApproved, false);
      const syncedEntry = updatedBuyerOrder.discoverySuppliers.find(
          (d) => d.supplierOrderId === supAEntry.supplierOrderId);
      assert.equal(syncedEntry.callStatus, "completed");
      assert.equal(syncedEntry.callDurationSeconds, 38);
      assert.equal(syncedEntry.callInformationSource, "phone_call_unconfirmed");
      assert.equal(syncedEntry.callExtracted.unitPrice, 1180);
      assert.equal(syncedEntry.callExtracted.warranty, "unknown");
      assert.equal(syncedEntry.callExtracted.returnPolicy, "unknown");
      assert.ok(syncedEntry.callTranscript.includes("5 units available"));
      assert.ok(!JSON.stringify(updatedBuyerOrder).includes("9820011111"));

      const supList = await call("listTenantRecords", "supA", {
        kind: "orders", limit: 10,
      });
      const supOrder = supList.records[0];
      assert.equal(supOrder.callStatus, "completed");
      assert.equal(supOrder.quotationStatus, "not_started");
      assert.equal(supOrder.status, "supplier_responded");

      const supQuotes = await call("listTenantRecords", "supA", {
        kind: "quotations", limit: 10,
      });
      assert.equal(supQuotes.records.length, 0);

      const supInvSnap = await db.collection("tenants").doc("supA")
          .collection("inventory").get();
      assert.equal(supInvSnap.docs[0].data().quantity, 20);

      // Completed calls cannot be retried
      await assert.rejects(
          call("retryOrderSupplierCall", "buyA", {
            idempotencyKey: "ordcall-retry-done-0123456789",
            orderId,
            supplierOrderId: supAEntry.supplierOrderId,
            language: "mr-IN",
            callMode: "mock_demo",
            buyerConfirmation: true,
            recordingNoticeAcknowledged: true,
          }),
          {code: "failed-precondition"},
      );
    });

test("missed/failed order call supports up to 3 attempts and blocks retry 4",
    async () => {
      const created = await createMatchedBuyerOrder();
      const orderId = created.orderId;
      const orderSnap = await db.collection("tenants").doc("buyA")
          .collection("orders").doc(orderId).get();
      const supAEntry = orderSnap.data().discoverySuppliers.find((d) =>
        d.supplierCompanyName.includes("supA"));

      const authRes = await call("authorizeOrderSupplierCalls", "buyA", {
        idempotencyKey: "ordcall-retry-init-0123456789",
        orderId,
        supplierMatchIds: [supAEntry.supplierOrderId],
        callPurpose: "Check availability",
        language: "en-IN",
        maxConcurrentCalls: 1,
        buyerConfirmation: true,
        recordingNoticeAcknowledged: true,
        callMode: "mock_demo",
      });
      const callId = authRes.calls[0].callId;

      // Attempt 1 -> no_answer
      await call("recordInternalCallUpdate", null, {
        batchId: authRes.batchId,
        callId,
        status: "no_answer",
        providerName: "mock_demo",
        attempts: 1,
        callSummary: "Supplier did not answer call attempt 1.",
      }, INTERNAL_HEADERS);

      // Retry #2 allowed
      const retry1 = await call("retryOrderSupplierCall", "buyA", {
        idempotencyKey: "ordcall-retry-attempt2-0123456789",
        orderId,
        supplierOrderId: supAEntry.supplierOrderId,
        language: "en-IN",
        callMode: "mock_demo",
        buyerConfirmation: true,
        recordingNoticeAcknowledged: true,
      });
      assert.equal(retry1.calls[0].status, "queued");

      // Attempt 3 fails -> reaches MAX_ORDER_CALL_ATTEMPTS (3)
      await call("recordInternalCallUpdate", null, {
        batchId: retry1.batchId,
        callId,
        status: "failed",
        providerName: "mock_demo",
        attempts: 3,
        callSummary: "Number busy/unreachable on attempt 3.",
      }, INTERNAL_HEADERS);

      await assert.rejects(
          call("retryOrderSupplierCall", "buyA", {
            idempotencyKey: "ordcall-retry-attempt4-0123456789",
            orderId,
            supplierOrderId: supAEntry.supplierOrderId,
            language: "en-IN",
            callMode: "mock_demo",
            buyerConfirmation: true,
            recordingNoticeAcknowledged: true,
          }),
          {code: "failed-precondition"},
      );
    });

test("real_test call enforces calling hours, allowlist, and readiness checks",
    async () => {
      // Calling hours helper blocks 00:30 IST (19:00 UTC), allows 14:00 IST
      assertCallingHoursAllowed("mock_demo", Date.UTC(2026, 5, 1, 19, 0));
      assertCallingHoursAllowed("real_test", Date.UTC(2026, 5, 1, 8, 30));
      assert.throws(
          () => assertCallingHoursAllowed(
              "real_test", Date.UTC(2026, 5, 1, 19, 0)),
          {code: "failed-precondition"},
      );

      process.env.ALLOW_OUTSIDE_CALL_HOURS = "true";
      process.env.TEST_CALL_ALLOWLIST_NUMBER = "+919820011111";
      process.env.OMNIDIMENSION_API_KEY = "test-omni-key";
      process.env.OMNIDIMENSION_AGENT_ID = "1001";

      const created = await createMatchedBuyerOrder();
      const orderId = created.orderId;
      const orderSnap = await db.collection("tenants").doc("buyA")
          .collection("orders").doc(orderId).get();
      const supBEntry = orderSnap.data().discoverySuppliers.find((d) =>
        d.supplierCompanyName.includes("supB"));

      // Opt in supB with a non-allowlisted phone
      await call("updateSupplierCallConsent", "supB", {
        optedIn: true,
        preferredLanguage: "en-IN",
        policyVersion: "2026-stage10-v1",
        recordingConsent: false,
      });

      await assert.rejects(
          call("authorizeOrderSupplierCalls", "buyA", {
            idempotencyKey: "ordcall-real-nonallow-0123456789",
            orderId,
            supplierMatchIds: [supBEntry.supplierOrderId],
            callPurpose: "Real test check",
            language: "en-IN",
            maxConcurrentCalls: 1,
            buyerConfirmation: true,
            recordingNoticeAcknowledged: true,
            callMode: "real_test",
            testCallConfirmation: true,
          }),
          {code: "permission-denied"},
      );
    });
