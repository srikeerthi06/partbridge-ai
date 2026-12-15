/**
 * Stage 1 integration tests for the marketplace Cloud Functions.
 *
 * Mode A (default, no emulator): runs against an in-memory Firestore fake.
 * Mode B (FIRESTORE_EMULATOR_HOST set): runs against the real emulator.
 * Security RULES are not exercised here; see firestore.rules.test.cjs.
 */
const test = require("node:test");
const assert = require("node:assert/strict");

process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || "partbridge-ai";
const usingFake = !process.env.FIRESTORE_EMULATOR_HOST;
let fakeDb = null;
if (usingFake) fakeDb = require("../testing/fakeFirestore").install();

const {getFirestore} = require("firebase-admin/firestore");
const fns = require("../index.js");
const db = getFirestore();

const makeKey = (n) => `test-key-${n}-0123456789abcdef`;
let counter = 0;
const nextKey = () => makeKey(++counter);

/**
 * Calls a callable as an authenticated (or anonymous) user.
 * @param {string} name Function name.
 * @param {string|null} uid Caller UID or null.
 * @param {object} data Request data.
 * @return {Promise<*>} Result.
 */
function call(name, uid, data) {
  const auth = uid ? {uid, token: {email: `${uid}@example.com`,
    email_verified: true}} : undefined;
  return fns[name].run({data, auth, rawRequest: {}});
}

/**
 * Asserts that a call rejects with a given Firebase error code.
 * @param {Promise} promise Call.
 * @param {string} code Expected code.
 * @return {Promise<void>}
 */
async function rejects(promise, code) {
  await assert.rejects(promise, (e) => {
    assert.equal(e.code, code, `expected ${code}, got ${e.code}: ${e.message}`);
    return true;
  });
}

/**
 * Seeds an account profile.
 * @param {string} uid UID.
 * @param {string} role Role.
 * @param {object} extra Extra fields.
 * @return {Promise<void>}
 */
async function seedUser(uid, role, extra) {
  await db.collection("users").doc(uid).set(Object.assign({
    uid, role, status: "active", name: uid, companyName: `${uid} Pvt Ltd`,
    email: `${uid}@example.com`, phone: "+919999900000",
    industry: "Manufacturing", location: "Pune", productCategories: [],
  }, extra));
}

const bearing = (over) => Object.assign({
  productName: "Deep groove ball bearing", partNumber: "6205-2RS",
  brand: "SKF", compatibleModels: ["LATHE-L200"], quantity: 20,
  unitPrice: 250, leadTimeDays: 2, listed: true,
}, over);

/**
 * Supplier creates a listed item; returns its IDs.
 * @param {string} uid Supplier UID.
 * @param {object} over Field overrides.
 * @return {Promise<{itemId: string, listingId: string}>} IDs.
 */
async function addItem(uid, over) {
  const res = await call("upsertInventoryItem", uid,
      Object.assign({idempotencyKey: nextKey()}, bearing(over)));
  const inv = await db.collection("tenants").doc(uid)
      .collection("inventory").doc(res.itemId).get();
  return {itemId: res.itemId, listingId: inv.data().listingId};
}

const future = (ms) => Date.now() + (ms || 3600000);

test.beforeEach(async () => {
  if (usingFake) {
    fakeDb.reset();
  } else {
    const host = process.env.FIRESTORE_EMULATOR_HOST;
    const project = process.env.GCLOUD_PROJECT;
    await fetch(`http://${host}/emulator/v1/projects/${project}` +
      "/databases/(default)/documents", {method: "DELETE"});
  }
  await seedUser("supA", "supplier", {companyName: "Alpha Parts"});
  await seedUser("supB", "supplier", {companyName: "Beta Spares"});
  await seedUser("buy1", "buyer", {companyName: "Buyer One"});
  await seedUser("buy2", "buyer", {companyName: "Buyer Two"});
});

/**
 * Full happy path up to an issued quote.
 * @return {Promise<object>} Context with ids.
 */
async function issuedQuote() {
  const item = await addItem("supA");
  const req = await call("requestQuotations", "buy1", {
    idempotencyKey: nextKey(), listingIds: [item.listingId], quantity: 5,
    requirementSummary: "Need 5 bearings for L200 lathe",
    deliveryLocation: "Pune"});
  const quoteId = req.quotations[0].quoteId;
  await call("respondToQuotation", "supA", {
    quoteId, decision: "quote", validUntilMs: future()});
  return Object.assign({quoteId}, item);
}

const order = (quoteId, over) => Object.assign({
  idempotencyKey: nextKey(), quoteId, quantity: 5,
  deliveryAddress: "Plot 4, MIDC, Pune", buyerConfirmation: true,
}, over);

// ---------------------------------------------------------- buyer enquiries

// eslint-disable-next-line max-len
test("buyer enquiry history is limited to the authenticated buyer tenant", async () => {
  await db.collection("tenants").doc("buy1").collection("enquiries")
      .doc("enquiry-a").set({
        enquiryId: "enquiry-a", buyerUid: "buy1", modelNumber: "LATHE-100",
        description: "Need a spindle bearing", status: "submitted",
        createdAt: 1000,
      });
  await db.collection("tenants").doc("buy2").collection("enquiries")
      .doc("enquiry-b").set({
        enquiryId: "enquiry-b", buyerUid: "buy2", modelNumber: "PRIVATE-200",
        description: "Another buyer's confidential requirement",
        status: "submitted", createdAt: 2000,
      });

  const result = await call("listMyEnquiries", "buy1", {limit: 10});
  assert.equal(result.records.length, 1);
  assert.equal(result.records[0].enquiryId, "enquiry-a");
  assert.ok(!JSON.stringify(result).includes("PRIVATE-200"));
  await rejects(call("listMyEnquiries", "supA", {}), "permission-denied");
  await rejects(call("listMyEnquiries", null, {}), "unauthenticated");
  // eslint-disable-next-line max-len
  await rejects(call("listMyEnquiries", "buy1", {limit: "10"}), "invalid-argument");
});

// ---------------------------------------------------------------- inventory

test("supplier inventory is private; public listing leaks no price/stock",
    async () => {
      const {itemId, listingId} = await addItem("supA");
      const inv = await db.collection("tenants").doc("supA")
          .collection("inventory").doc(itemId).get();
      assert.equal(inv.data().unitPrice, 250);
      const listing = (await db.collection("marketplace_listings")
          .doc(listingId).get()).data();
      const dump = JSON.stringify(listing);
      assert.ok(!dump.includes("unitPrice") && !dump.includes("quantity"));
      assert.ok(!dump.includes("+9199999") && !dump.includes("@example.com"));
      assert.equal(listing.supplierUid, "supA");
      assert.equal(listing.verificationStatus, "unverified");
    });

test("inventory create is idempotent; changed payload is rejected",
    async () => {
      const key = nextKey();
      const a = await call("upsertInventoryItem", "supA",
          Object.assign({idempotencyKey: key}, bearing()));
      const b = await call("upsertInventoryItem", "supA",
          Object.assign({idempotencyKey: key}, bearing()));
      assert.equal(a.itemId, b.itemId);
      await rejects(call("upsertInventoryItem", "supA",
          Object.assign({idempotencyKey: key}, bearing({unitPrice: 1}))),
      "already-exists");
    });

test("buyers and anonymous users cannot manage inventory", async () => {
  await rejects(call("upsertInventoryItem", "buy1",
      Object.assign({idempotencyKey: nextKey()}, bearing())),
  "permission-denied");
  await rejects(call("upsertInventoryItem", null,
      Object.assign({idempotencyKey: nextKey()}, bearing())),
  "unauthenticated");
});

test("forged supplierUid / tenantId fields are rejected", async () => {
  for (const f of ["supplierUid", "tenantId", "role"]) {
    await rejects(call("upsertInventoryItem", "supA",
        Object.assign({idempotencyKey: nextKey(), [f]: "supB"}, bearing())),
    "invalid-argument");
  }
});

test("supplier B cannot modify supplier A's item", async () => {
  const {itemId} = await addItem("supA");
  await rejects(call("upsertInventoryItem", "supB",
      Object.assign({itemId}, bearing({unitPrice: 1}))), "not-found");
  const inv = await db.collection("tenants").doc("supA")
      .collection("inventory").doc(itemId).get();
  assert.equal(inv.data().unitPrice, 250);
});

test("archiving an item removes its public listing", async () => {
  const {itemId, listingId} = await addItem("supA");
  await call("upsertInventoryItem", "supA",
      Object.assign({itemId}, bearing({status: "archived"})));
  const l = await db.collection("marketplace_listings").doc(listingId).get();
  assert.equal(l.exists, false);
});

// ------------------------------------------------------------------- search

test("supplier can search their own private inventory", async () => {
  await addItem("supA");
  const result = await call("searchMyInventory", "supA",
      {partNumber: "6205-2RS"});

  assert.equal(result.records.length, 1);
  assert.equal(result.records[0].partNumber, "6205-2RS");
  assert.equal(result.records[0].exactQuantity, 20);
  assert.equal(result.records[0].unitPrice, 250);
  assert.equal(result.informationSource, "supplier_private_inventory");
});

test("supplier B cannot see supplier A private inventory", async () => {
  await addItem("supA");

  const result = await call("searchMyInventory", "supB",
      {partNumber: "6205-2RS"});

  assert.equal(result.records.length, 0);
});

test("buyers cannot access private supplier inventory", async () => {
  await rejects(call("searchMyInventory", "buy1",
      {partNumber: "6205-2RS"}), "permission-denied");
});

test("anonymous users cannot access private supplier inventory", async () => {
  await rejects(call("searchMyInventory", null,
      {partNumber: "6205-2RS"}), "unauthenticated");
});
test("buyer search returns safe fields only", async () => {
  await addItem("supA");
  const r = await call("searchCatalogue", "buy1", {partNumber: "6205 2rs"});
  assert.equal(r.results.length, 1);
  const dump = JSON.stringify(r);
  for (const secret of ["unitPrice", "quantity", "supplierUid", "supA",
    "+9199999", "@example.com"]) {
    assert.ok(!dump.includes(secret), `leaked ${secret}`);
  }
  assert.equal(r.results[0].informationSource, "catalogue");
  assert.ok(r.results[0].matchReasons.includes("part_number"));
});

test("search by machine model, brand and keywords; ranks exact first",
    async () => {
      await addItem("supA");
      await addItem("supB", {partNumber: "9999", productName: "Seal kit",
        compatibleModels: ["LATHE-L200"]});
      const byModel = await call("searchCatalogue", "buy1",
          {machineModel: "lathe l200"});
      assert.equal(byModel.results.length, 2);
      const mixed = await call("searchCatalogue", "buy1",
          {partNumber: "6205-2RS", machineModel: "LATHE-L200"});
      assert.equal(mixed.results[0].partNumber, "6205-2RS");
      const kw = await call("searchCatalogue", "buy1", {keywords: "seal"});
      assert.equal(kw.results.length, 1);
      assert.equal((await call("searchCatalogue", "buy1",
          {brand: "skf"})).results.length, 2);
    });

test("search authorization and validation", async () => {
  await rejects(call("searchCatalogue", "supA", {brand: "SKF"}),
      "permission-denied");
  await rejects(call("searchCatalogue", null, {brand: "SKF"}),
      "unauthenticated");
  await rejects(call("searchCatalogue", "buy1", {}), "invalid-argument");
  await rejects(call("searchCatalogue", "buy1", {brand: "---"}),
      "invalid-argument");
  await rejects(call("searchCatalogue", "buy1",
      {brand: "SKF", tenantId: "supA"}), "invalid-argument");
});

test("search is rate limited", async () => {
  await addItem("supA");
  let limited = false;
  for (let i = 0; i < 65 && !limited; i++) {
    try {
      await call("searchCatalogue", "buy1", {brand: "SKF"});
    } catch (e) {
      assert.equal(e.code, "resource-exhausted");
      limited = true;
    }
  }
  assert.ok(limited);
});

// --------------------------------------------------------------- quotations

test("quotation requests are isolated per supplier", async () => {
  const a = await addItem("supA");
  const b = await addItem("supB", {partNumber: "6205-2RS"});
  const res = await call("requestQuotations", "buy1", {
    idempotencyKey: nextKey(), listingIds: [a.listingId, b.listingId],
    quantity: 3, requirementSummary: "Bearings", deliveryLocation: "Pune"});
  assert.equal(res.quotations.length, 2);
  const docsA = await db.collection("tenants").doc("supA")
      .collection("quotations").get();
  assert.equal(docsA.size, 1);
  const dumpA = JSON.stringify(docsA.docs[0].data());
  assert.ok(!dumpA.includes("Beta Spares") && !dumpA.includes("supB"));
  assert.ok(dumpA.includes("Buyer One"));
  assert.ok(!dumpA.includes("+9199999") && !dumpA.includes("@example.com"));
});

test("quotation request is idempotent and rejects payload reuse", async () => {
  const a = await addItem("supA");
  const body = {idempotencyKey: nextKey(), listingIds: [a.listingId],
    quantity: 3, requirementSummary: "Bearings", deliveryLocation: "Pune"};
  const r1 = await call("requestQuotations", "buy1", body);
  const r2 = await call("requestQuotations", "buy1", body);
  assert.deepEqual(r1, r2);
  assert.equal((await db.collection("tenants").doc("supA")
      .collection("quotations").get()).size, 1);
  await rejects(call("requestQuotations", "buy1",
      Object.assign({}, body, {quantity: 4})), "already-exists");
});

test("quotation request validates listings, suppliers and roles", async () => {
  const a = await addItem("supA");
  await rejects(call("requestQuotations", "buy1", {
    idempotencyKey: nextKey(), listingIds: ["0".repeat(32)], quantity: 1,
    requirementSummary: "x", deliveryLocation: "y"}), "failed-precondition");
  await db.collection("users").doc("supA").update({status: "suspended"});
  await rejects(call("requestQuotations", "buy1", {
    idempotencyKey: nextKey(), listingIds: [a.listingId], quantity: 1,
    requirementSummary: "x", deliveryLocation: "y"}), "failed-precondition");
  await rejects(call("requestQuotations", "supB", {
    idempotencyKey: nextKey(), listingIds: [a.listingId], quantity: 1,
    requirementSummary: "x", deliveryLocation: "y"}), "permission-denied");
  await rejects(call("requestQuotations", "buy1", {
    idempotencyKey: nextKey(), listingIds: [a.listingId], quantity: 1,
    requirementSummary: "x", deliveryLocation: "y", supplierUid: "supA"}),
  "invalid-argument");
});

test("supplier issues quote from LIVE inventory price", async () => {
  const ctx = await issuedQuote();
  const bq = (await db.collection("tenants").doc("buy1")
      .collection("quotations").doc(ctx.quoteId).get()).data();
  assert.equal(bq.status, "issued");
  assert.equal(bq.quotedUnitPrice, 250);
  assert.equal(bq.quotedQuantity, 5);
  assert.equal(bq.informationSource, "supplier_confirmed");
  await rejects(call("respondToQuotation", "supA", {
    quoteId: ctx.quoteId, decision: "decline"}), "failed-precondition");
});

test("supplier B cannot answer supplier A's quotation request", async () => {
  const item = await addItem("supA");
  const req = await call("requestQuotations", "buy1", {
    idempotencyKey: nextKey(), listingIds: [item.listingId], quantity: 1,
    requirementSummary: "x", deliveryLocation: "Pune"});
  await rejects(call("respondToQuotation", "supB", {
    quoteId: req.quotations[0].quoteId, decision: "quote",
    validUntilMs: future()}), "not-found");
  await rejects(call("respondToQuotation", "buy1", {
    quoteId: req.quotations[0].quoteId, decision: "quote",
    validUntilMs: future()}), "permission-denied");
});

test("quote validity must be future and within 7 days", async () => {
  const item = await addItem("supA");
  const req = await call("requestQuotations", "buy1", {
    idempotencyKey: nextKey(), listingIds: [item.listingId], quantity: 1,
    requirementSummary: "x", deliveryLocation: "Pune"});
  const quoteId = req.quotations[0].quoteId;
  for (const bad of [Date.now() - 1, future(8 * 86400000), "tomorrow"]) {
    await rejects(call("respondToQuotation", "supA", {
      quoteId, decision: "quote", validUntilMs: bad}), "invalid-argument");
  }
});

test("quote cannot be issued for out-of-stock product", async () => {
  const item = await addItem("supA", {quantity: 0});
  const req = await call("requestQuotations", "buy1", {
    idempotencyKey: nextKey(), listingIds: [item.listingId], quantity: 1,
    requirementSummary: "x", deliveryLocation: "Pune"});
  await rejects(call("respondToQuotation", "supA", {
    quoteId: req.quotations[0].quoteId, decision: "quote",
    validUntilMs: future()}), "failed-precondition");
  const declined = await call("respondToQuotation", "supA", {
    quoteId: req.quotations[0].quoteId, decision: "decline"});
  assert.equal(declined.status, "declined");
});

// ------------------------------------------------------------------- orders

test("order needs explicit buyer confirmation", async () => {
  const {quoteId} = await issuedQuote();
  await rejects(call("placeOrder", "buy1",
      order(quoteId, {buyerConfirmation: false})), "failed-precondition");
  const noFlag = order(quoteId);
  delete noFlag.buyerConfirmation;
  await rejects(call("placeOrder", "buy1", noFlag), "failed-precondition");
});

test("placed order is pending; never confirmed or paid; stock untouched",
    async () => {
      const {quoteId, itemId} = await issuedQuote();
      const r = await call("placeOrder", "buy1", order(quoteId));
      assert.equal(r.status, "pending_supplier_acceptance");
      assert.equal(r.paymentStatus, "not_started");
      assert.equal(r.totalAmount, 1250);
      const inv = await db.collection("tenants").doc("supA")
          .collection("inventory").doc(itemId).get();
      assert.equal(inv.data().quantity, 20);
      const sOrder = await db.collection("tenants").doc("supA")
          .collection("orders").doc(r.orderId).get();
      assert.equal(sOrder.exists, true);
    });

test("duplicate orders are prevented (same key, new key, parallel)",
    async () => {
      const {quoteId} = await issuedQuote();
      const body = order(quoteId);
      const r1 = await call("placeOrder", "buy1", body);
      const r2 = await call("placeOrder", "buy1", body);
      assert.equal(r1.orderId, r2.orderId);
      await rejects(call("placeOrder", "buy1", order(quoteId)),
          "already-exists");
      const count = (await db.collection("tenants").doc("buy1")
          .collection("orders").get()).size;
      assert.equal(count, 1);
    });

test("parallel order requests create exactly one order", async () => {
  const {quoteId} = await issuedQuote();
  const results = await Promise.allSettled([
    call("placeOrder", "buy1", order(quoteId)),
    call("placeOrder", "buy1", order(quoteId)),
    call("placeOrder", "buy1", order(quoteId)),
  ]);
  assert.equal(results.filter((x) => x.status === "fulfilled").length, 1);
  assert.equal((await db.collection("tenants").doc("supA")
      .collection("orders").get()).size, 1);
});

test("order rejected when price or stock changed after quotation",
    async () => {
      const a = await issuedQuote();
      await call("upsertInventoryItem", "supA",
          Object.assign({itemId: a.itemId}, bearing({unitPrice: 300})));
      await rejects(call("placeOrder", "buy1", order(a.quoteId)),
          "failed-precondition");
      await call("upsertInventoryItem", "supA", Object.assign(
          {itemId: a.itemId}, bearing({unitPrice: 250, quantity: 2})));
      await rejects(call("placeOrder", "buy1", order(a.quoteId)),
          "failed-precondition");
    });

test("order rejected for expired quote, other buyer, quantity, extras",
    async () => {
      const {quoteId} = await issuedQuote();
      await rejects(call("placeOrder", "buy2", order(quoteId)), "not-found");
      await rejects(call("placeOrder", "buy1", order(quoteId,
          {quantity: 6})), "invalid-argument");
      await rejects(call("placeOrder", "buy1", order(quoteId,
          {buyerUid: "buy2"})), "invalid-argument");
      await rejects(call("placeOrder", "supA", order(quoteId)),
          "permission-denied");
      await rejects(call("placeOrder", null, order(quoteId)),
          "unauthenticated");
      const ref = db.collection("tenants").doc("buy1")
          .collection("quotations").doc(quoteId);
      const sref = db.collection("tenants").doc("supA")
          .collection("quotations").doc(quoteId);
      await ref.update({validUntilMs: Date.now() - 1});
      await sref.update({validUntilMs: Date.now() - 1});
      await rejects(call("placeOrder", "buy1", order(quoteId)),
          "failed-precondition");
    });

test("tampered buyer-side quote price is rejected", async () => {
  const {quoteId} = await issuedQuote();
  await db.collection("tenants").doc("buy1").collection("quotations")
      .doc(quoteId).update({quotedUnitPrice: 1});
  await rejects(call("placeOrder", "buy1", order(quoteId)),
      "failed-precondition");
});

test("supplier accepts order: confirmed, stock reduced, listing updated",
    async () => {
      const {quoteId, itemId, listingId} = await issuedQuote();
      const r = await call("placeOrder", "buy1", order(quoteId));
      await rejects(call("respondToOrder", "supB",
          {orderId: r.orderId, decision: "accept"}), "not-found");
      await rejects(call("respondToOrder", "buy1",
          {orderId: r.orderId, decision: "accept"}), "permission-denied");
      const ok = await call("respondToOrder", "supA",
          {orderId: r.orderId, decision: "accept"});
      assert.equal(ok.status, "confirmed");
      const again = await call("respondToOrder", "supA",
          {orderId: r.orderId, decision: "accept"});
      assert.equal(again.status, "confirmed");
      const inv = await db.collection("tenants").doc("supA")
          .collection("inventory").doc(itemId).get();
      assert.equal(inv.data().quantity, 15);
      const bo = await db.collection("tenants").doc("buy1")
          .collection("orders").doc(r.orderId).get();
      assert.equal(bo.data().status, "confirmed");
      assert.equal(bo.data().paymentStatus, "not_started");
      const l = await db.collection("marketplace_listings")
          .doc(listingId).get();
      assert.equal(l.data().availability, "in_stock");
      await rejects(call("respondToOrder", "supA",
          {orderId: r.orderId, decision: "reject"}), "failed-precondition");
    });

test("supplier rejects order: no stock change", async () => {
  const {quoteId, itemId} = await issuedQuote();
  const r = await call("placeOrder", "buy1", order(quoteId));
  const out = await call("respondToOrder", "supA",
      {orderId: r.orderId, decision: "reject"});
  assert.equal(out.status, "rejected_by_supplier");
  const inv = await db.collection("tenants").doc("supA")
      .collection("inventory").doc(itemId).get();
  assert.equal(inv.data().quantity, 20);
});

// -------------------------------------------------------------- list / read

test("record listing is tenant-scoped and hides counterparty UIDs",
    async () => {
      const {quoteId} = await issuedQuote();
      await call("placeOrder", "buy1", order(quoteId));
      const mine = await call("listTenantRecords", "buy1",
          {kind: "quotations"});
      assert.equal(mine.records.length, 1);
      const dump = JSON.stringify(mine);
      assert.ok(!dump.includes("supA") && !dump.includes("buyerUid"));
      assert.equal(mine.records[0].status, "ordered");
      const other = await call("listTenantRecords", "buy2",
          {kind: "orders"});
      assert.equal(other.records.length, 0);
      const supB = await call("listTenantRecords", "supB",
          {kind: "quotations"});
      assert.equal(supB.records.length, 0);
      const supA = await call("listTenantRecords", "supA", {kind: "orders"});
      assert.equal(supA.records.length, 1);
      assert.ok(!JSON.stringify(supA).includes("buy1"));
      await rejects(call("listTenantRecords", "buy1", {kind: "inventory"}),
          "invalid-argument");
      await rejects(call("listTenantRecords", null, {kind: "orders"}),
          "unauthenticated");
    });

test("expired issued quotes are reported as expired", async () => {
  const {quoteId} = await issuedQuote();
  await db.collection("tenants").doc("buy1").collection("quotations")
      .doc(quoteId).update({validUntilMs: Date.now() - 5});
  const r = await call("listTenantRecords", "buy1", {kind: "quotations"});
  assert.equal(r.records[0].status, "expired");
});

test("suspended accounts are blocked everywhere", async () => {
  await db.collection("users").doc("buy1").update({status: "suspended"});
  await rejects(call("searchCatalogue", "buy1", {brand: "SKF"}),
      "permission-denied");
  await rejects(call("listTenantRecords", "buy1", {kind: "orders"}),
      "permission-denied");
});

