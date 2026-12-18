/**
 * Phase 1 integration tests: Buyer Order -> Discovery -> Supplier Order
 * Visibility -> Quotation Linkage -> Approval -> Supplier Confirmation.
 */
const test = require("node:test");
const assert = require("node:assert/strict");

process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || "partbridge-ai";
const usingFake = !process.env.FIRESTORE_EMULATOR_HOST;
let fakeDb = null;
if (usingFake) fakeDb = require("../testing/fakeFirestore").install();

const {getFirestore} = require("firebase-admin/firestore");
const fns = require("../index.js");
const {
  deriveSupplierPresence,
  haversineDistanceKm,
  PRESENCE_TTL_MS,
} = require("./logic");
const db = getFirestore();

let seq = 0;
const nextKey = () => `phase1-key-${++seq}-0123456789abcdef`;

/**
 * Invokes a Firebase callable under a simulated authenticated caller.
 * @param {string} name Function name.
 * @param {string|null} uid Caller UID or null.
 * @param {object} data Request payload.
 * @return {Promise<*>} Callable output.
 */
function call(name, uid, data) {
  const auth = uid ? {
    uid,
    token: {email: `${uid}@example.com`, email_verified: true},
  } : undefined;
  return fns[name].run({data, auth, rawRequest: {}});
}

/**
 * Asserts rejection with a specific Firebase error code.
 * @param {Promise<*>} promise Pending call.
 * @param {string} code Expected HttpsError code.
 * @return {Promise<void>}
 */
async function rejects(promise, code) {
  await assert.rejects(promise, (e) => {
    assert.equal(e.code, code, `expected ${code}, got ${e.code}: ${e.message}`);
    return true;
  });
}

/**
 * Seeds a user profile in Firestore.
 * @param {string} uid User ID.
 * @param {string} role Account role.
 * @param {object} extra Extra profile fields.
 * @return {Promise<void>}
 */
async function seedUser(uid, role, extra = {}) {
  await db.collection("users").doc(uid).set(Object.assign({
    uid,
    role,
    status: "active",
    name: uid,
    companyName: `${uid} Pvt Ltd`,
    email: `${uid}@example.com`,
    phone: "+919999900001",
    industry: "Manufacturing",
    location: "Nagpur",
    productCategories: [],
  }, extra));
}

/**
 * Inserts a supplier inventory item and publishes it if listed.
 * @param {string} uid Supplier UID.
 * @param {object} overrides Item overrides.
 * @return {Promise<{itemId: string, listingId: string}>}
 */
async function addInventory(uid, overrides = {}) {
  const res = await call("upsertInventoryItem", uid, Object.assign({
    idempotencyKey: nextKey(),
    productName: "Deep groove ball bearing",
    partNumber: "6205-2RS",
    brand: "SKF",
    compatibleModels: ["LATHE-L200"],
    quantity: 20,
    unitPrice: 250,
    leadTimeDays: 2,
    listed: true,
  }, overrides));
  const inv = await db.collection("tenants").doc(uid)
      .collection("inventory").doc(res.itemId).get();
  return {itemId: res.itemId, listingId: inv.data().listingId};
}

test.beforeEach(async () => {
  if (usingFake) {
    fakeDb.reset();
  } else {
    const host = process.env.FIRESTORE_EMULATOR_HOST;
    const project = process.env.GCLOUD_PROJECT;
    await fetch(`http://${host}/emulator/v1/projects/${project}` +
      "/databases/(default)/documents", {method: "DELETE"});
  }
  await seedUser("supHingna", "supplier", {
    companyName: "Hingna Bearings Co",
    shopAddress: "Plot 14, Hingna MIDC",
    city: "Nagpur",
    state: "Maharashtra",
    latitude: 21.1068,
    longitude: 78.9830,
    aiCallConsent: {optedIn: true, preferredLanguage: "mr-IN"},
  });
  await seedUser("supButibori", "supplier", {
    companyName: "Butibori Spares Ltd",
    shopAddress: "Sector B, Butibori MIDC",
    city: "Nagpur",
    state: "Maharashtra",
    latitude: 20.9225,
    longitude: 78.9997,
    aiCallConsent: {optedIn: false, preferredLanguage: "hi-IN"},
  });
  await seedUser("supOther", "supplier", {
    companyName: "Unrelated Filters Co",
    city: "Nagpur",
    state: "Maharashtra",
  });
  await seedUser("buy1", "buyer", {companyName: "Nagpur CNC Works"});
  await seedUser("buy2", "buyer", {companyName: "Other Buyer Works"});
});

test("supplier presence tracks online/offline reliably and rejects buyers",
    async () => {
      await rejects(call("updateMyPresence", "buy1", {status: "online"}),
          "permission-denied");
      await rejects(call("updateMyPresence", null, {status: "online"}),
          "unauthenticated");

      const res = await call("updateMyPresence", "supHingna",
          {status: "online"});
      assert.equal(res.success, true);
      assert.equal(res.presenceStatus, "online");

      const doc = (await db.collection("users").doc("supHingna").get()).data();
      assert.equal(deriveSupplierPresence(doc, Date.now()).status, "online");
      assert.equal(
          deriveSupplierPresence(doc, Date.now() + PRESENCE_TTL_MS + 1000)
              .status,
          "offline",
      );
      assert.equal(deriveSupplierPresence({}).status, "unknown");
    });

test("buyer order creates tenant-scoped supplier orders & sorts by distance",
    async () => {
      await addInventory("supButibori", {quantity: 12});
      await addInventory("supHingna", {quantity: 18});
      await addInventory("supOther", {
        productName: "Hydraulic return filter",
        partNumber: "HYD-900",
        brand: "Bosch",
        compatibleModels: ["PRESS-500"],
        quantity: 10,
      });

      await call("updateMyPresence", "supHingna", {status: "online"});

      const created = await call("createBuyerOrderRequest", "buy1", {
        idempotencyKey: nextKey(),
        productName: "Deep groove ball bearing",
        partNumber: "6205-2RS",
        modelNumber: "LATHE-L200",
        brand: "SKF",
        description: "Need replacement spindle bearings for CNC lathe.",
        quantity: 5,
        deliveryAddress: "Sitabuldi, Nagpur, Maharashtra",
        buyerLatitude: 21.1458,
        buyerLongitude: 79.0882,
      });

      assert.equal(created.success, true);
      assert.equal(created.status, "request_submitted");
      assert.equal(created.discoveryStatus, "completed");
      assert.equal(created.matchedSupplierCount, 2);
      assert.equal(created.discoverySuppliers[0].supplierCompanyName,
          "Hingna Bearings Co");
      assert.equal(created.discoverySuppliers[1].supplierCompanyName,
          "Butibori Spares Ltd");
      assert.ok(created.discoverySuppliers[0].distanceKm <
        created.discoverySuppliers[1].distanceKm);
      assert.equal(created.discoverySuppliers[0].presenceStatus, "online");
      assert.equal(created.discoverySuppliers[0].callConsentEligible, true);
      assert.equal(created.discoverySuppliers[1].callConsentEligible, false);

      // No UIDs, phone numbers, or exact quantities leak in buyer response
      const rawJson = JSON.stringify(created);
      assert.ok(!rawJson.includes("supHingna"));
      assert.ok(!rawJson.includes("supButibori"));
      assert.ok(!rawJson.includes("+919999900001"));
      assert.ok(!rawJson.includes("exactQuantity"));

      // Matching suppliers see ONLY their own assigned order request
      const hingnaOrders = await call("listTenantRecords", "supHingna",
          {kind: "orders"});
      assert.equal(hingnaOrders.records.length, 1);
      assert.equal(hingnaOrders.records[0].buyerOrderRef,
          created.buyerOrderRef);
      assert.equal(hingnaOrders.records[0].partNumber, "6205-2RS");
      assert.equal(hingnaOrders.records[0].modelNumber, "LATHE-L200");
      assert.equal(hingnaOrders.records[0].quantity, 5);
      assert.equal(hingnaOrders.records[0].status, "request_submitted");

      const butiboriOrders = await call("listTenantRecords", "supButibori",
          {kind: "orders"});
      assert.equal(butiboriOrders.records.length, 1);

      // Non-matching supplier and other buyer see ZERO records
      const otherSupOrders = await call("listTenantRecords", "supOther",
          {kind: "orders"});
      assert.equal(otherSupOrders.records.length, 0);
      const otherBuyOrders = await call("listTenantRecords", "buy2",
          {kind: "orders"});
      assert.equal(otherBuyOrders.records.length, 0);
    });

test("duplicate order requests are prevented via idempotency", async () => {
  await addInventory("supHingna");
  const key = nextKey();
  const payload = {
    idempotencyKey: key,
    productName: "Deep groove ball bearing",
    partNumber: "6205-2RS",
    modelNumber: "LATHE-L200",
    brand: "SKF",
    description: "Need 4 bearings",
    quantity: 4,
    deliveryAddress: "Nagpur",
  };
  const r1 = await call("createBuyerOrderRequest", "buy1", payload);
  const r2 = await call("createBuyerOrderRequest", "buy1", payload);
  assert.equal(r1.orderId, r2.orderId);
  assert.equal((await db.collection("tenants").doc("supHingna")
      .collection("orders").get()).size, 1);
  await rejects(call("createBuyerOrderRequest", "buy1",
      Object.assign({}, payload, {quantity: 8})), "already-exists");
});

test("zero initial matches enters discovery pending and refreshes later",
    async () => {
      const created = await call("createBuyerOrderRequest", "buy1", {
        idempotencyKey: nextKey(),
        partNumber: "6205-2RS",
        description: "Need 6205 bearing",
        quantity: 2,
        deliveryAddress: "Nagpur",
      });
      assert.equal(created.status, "supplier_discovery_pending");
      assert.equal(created.matchedSupplierCount, 0);

      await addInventory("supHingna");
      const refreshed = await call("refreshOrderDiscovery", "buy1", {
        orderId: created.orderId,
        buyerLatitude: 21.1458,
        buyerLongitude: 79.0882,
      });
      assert.equal(refreshed.status, "request_submitted");
      assert.equal(refreshed.matchedSupplierCount, 1);
      const hingnaOrders = await call("listTenantRecords", "supHingna",
          {kind: "orders"});
      assert.equal(hingnaOrders.records.length, 1);
    });

test("full approval flow: no stock deduction until explicit approval & confirm",
    async () => {
      const inv = await addInventory("supHingna",
          {quantity: 20, unitPrice: 250});
      const created = await call("createBuyerOrderRequest", "buy1", {
        idempotencyKey: nextKey(),
        productName: "Deep groove ball bearing",
        partNumber: "6205-2RS",
        modelNumber: "LATHE-L200",
        brand: "SKF",
        description: "Bearings for lathe",
        quantity: 4,
        deliveryAddress: "MIDC Nagpur",
      });
      const matchId = created.discoverySuppliers[0].supplierOrderId;

      // Cross-tenant isolation check: supButibori cannot act on supHingna order
      await rejects(call("respondToSupplierOrderRequest", "supButibori", {
        orderId: matchId,
        decision: "available",
        notes: "Spoof",
        supplierConfirmation: true,
      }), "not-found");

      // Step 2a: buyer contacts selected supplier
      const contacted = await call("contactOrderSuppliers", "buy1", {
        idempotencyKey: nextKey(),
        orderId: created.orderId,
        supplierMatchIds: [matchId],
        buyerConfirmation: true,
      });
      assert.equal(contacted.status, "supplier_contacted");
      assert.equal(contacted.quotationIds.length, 1);

      // Step 2b: supplier confirms availability
      const avail = await call("respondToSupplierOrderRequest", "supHingna", {
        orderId: matchId,
        decision: "available",
        notes: "Ready in Hingna",
        supplierConfirmation: true,
      });
      assert.equal(avail.status, "supplier_responded");

      // Step 3: supplier issues quotation linked to order
      const quoted = await call("submitQuotationForSupplierOrder",
          "supHingna", {
            idempotencyKey: nextKey(),
            orderId: matchId,
            unitPrice: 250,
            offeredQuantity: 4,
            currency: "INR",
            deliveryCharges: 100,
            taxInfo: "GST 18% extra",
            termsAndConditions: "Ex-works Hingna",
            validUntilMs: Date.now() + 3600000,
            leadTimeDays: 1,
            notes: "Dispatch tomorrow",
            supplierConfirmation: true,
          });
      assert.equal(quoted.status, "quotation_received");
      assert.equal(quoted.totalAmount, 1100);

      // Verify stock still untouched before approval & final confirmation
      let invSnap = await db.collection("tenants").doc("supHingna")
          .collection("inventory").doc(inv.itemId).get();
      assert.equal(invSnap.data().quantity, 20);

      // Step 4: buyer selects and approves quotation -> awaiting_approval
      const approved = await call("approveOrderQuotation", "buy1", {
        idempotencyKey: nextKey(),
        orderId: created.orderId,
        quoteId: quoted.quoteId,
        quantity: 4,
        deliveryAddress: "MIDC Nagpur",
        buyerConfirmation: true,
      });
      assert.equal(approved.status, "awaiting_approval");
      assert.equal(approved.paymentStatus, "not_started");

      invSnap = await db.collection("tenants").doc("supHingna")
          .collection("inventory").doc(inv.itemId).get();
      assert.equal(invSnap.data().quantity, 20);

      // Step 5: supplier explicitly confirms -> confirmed + atomic stock update
      const confirmed = await call("respondToOrder", "supHingna", {
        orderId: matchId,
        decision: "accept",
        supplierConfirmation: true,
      });
      assert.equal(confirmed.status, "confirmed");

      const buyerOrd = await call("listTenantRecords", "buy1",
          {kind: "orders"});
      assert.equal(buyerOrd.records[0].status, "confirmed");
      assert.equal(buyerOrd.records[0].paymentStatus, "not_started");

      invSnap = await db.collection("tenants").doc("supHingna")
          .collection("inventory").doc(inv.itemId).get();
      assert.equal(invSnap.data().quantity, 16);

      // Confirmed order cannot be cancelled
      await rejects(call("cancelBuyerOrderRequest", "buy1", {
        orderId: created.orderId,
        buyerConfirmation: true,
      }), "failed-precondition");
    });

test("haversineDistanceKm handles valid & missing Nagpur coordinates", () => {
  const d = haversineDistanceKm(21.1458, 79.0882, 21.1068, 78.9830);
  assert.ok(d > 11 && d < 12.5);
  assert.equal(haversineDistanceKm(21.1458, 79.0882, null, null), null);
});
