const test = require("node:test");
const assert = require("node:assert/strict");
const {
  validateInventoryInput,
  buildListing,
  publicListingView,
  availabilityFromQuantity,
  tokenize,
  normalizeCode,
  validateQuoteExpiry,
  evaluateOrder,
} = require("./logic");

const NOW = 1800000000000;
const goodInput = () => ({
  productName: "Deep groove bearing",
  partNumber: "6205-2RS",
  brand: "SKF",
  compatibleModels: ["Lathe L-200", "Lathe L-200", "Press P9"],
  quantity: 40,
  unitPrice: 250.499,
  leadTimeDays: 3,
  listed: true,
});
const supplier = {
  uid: "sup_A",
  companyName: "Alpha Parts",
  location: "Pune",
  verificationStatus: "unverified",
  phone: "+910000000000",
  email: "a@example.com",
};

const quotePair = (over) => {
  const base = {
    buyerUid: "buy_1", supplierUid: "sup_A", itemId: "item1",
    status: "issued", quotedUnitPrice: 250.5, quotedQuantity: 10,
    currency: "INR", validUntilMs: NOW + 1000 * 60 * 60,
  };
  return {
    buyerQuote: Object.assign({}, base, over && over.buyer),
    supplierQuote: Object.assign({}, base, over && over.supplier),
  };
};
const orderState = (over) => Object.assign({
  item: {status: "active", quantity: 20, unitPrice: 250.5, currency: "INR"},
  supplierActive: true, buyerUid: "buy_1", quantity: 5, nowMs: NOW,
}, quotePair(), over);

test("inventory input is normalised and deduplicated", () => {
  const clean = validateInventoryInput(goodInput());
  assert.equal(clean.unitPrice, 250.5);
  assert.deepEqual(clean.compatibleModels, ["Lathe L-200", "Press P9"]);
  assert.equal(clean.currency, "INR");
  assert.equal(clean.grade, "unspecified");
});

test("inventory input rejects unexpected fields (e.g. supplierUid)", () => {
  assert.throws(() => validateInventoryInput(
      Object.assign(goodInput(), {supplierUid: "sup_B"})),
  {code: "invalid-argument"});
});

test("inventory input rejects bad price, quantity and grade", () => {
  for (const bad of [{unitPrice: -1}, {unitPrice: "5"}, {quantity: 1.5},
    {quantity: -1}, {grade: "best"}, {currency: "XYZ"}]) {
    assert.throws(() => validateInventoryInput(
        Object.assign(goodInput(), bad)), {code: "invalid-argument"});
  }
});

test("public listing never exposes price, stock or contact data", () => {
  const item = Object.assign({itemId: "item1"},
      validateInventoryInput(goodInput()));
  const listing = buildListing(item, supplier);
  const view = publicListingView("L1", listing);
  const dump = JSON.stringify([listing, view]);
  for (const secret of ["250.5", "unitPrice", "quantity", "phone",
    "email", "a@example.com", "+91"]) {
    assert.ok(!dump.includes(secret), `leaked ${secret}`);
  }
  assert.equal(view.informationSource, "catalogue");
  assert.equal(view.verificationStatus, "unverified");
  assert.equal(view.availability, "in_stock");
});

test("availability label is coarse", () => {
  assert.equal(availabilityFromQuantity(0), "out_of_stock");
  assert.equal(availabilityFromQuantity(3), "limited");
  assert.equal(availabilityFromQuantity(6), "in_stock");
});

test("tokenize and normalizeCode", () => {
  assert.deepEqual(tokenize("Bearing, 6205-2RS! a"),
      ["bearing", "6205", "2rs"]);
  assert.equal(normalizeCode("6205-2rs"), "62052RS");
});

test("quote expiry must be future and within 7 days", () => {
  assert.equal(validateQuoteExpiry(NOW + 1000, NOW), NOW + 1000);
  assert.throws(() => validateQuoteExpiry(NOW - 1, NOW),
      {code: "invalid-argument"});
  assert.throws(() => validateQuoteExpiry(NOW + 8 * 86400000, NOW),
      {code: "invalid-argument"});
  assert.throws(() => validateQuoteExpiry("x", NOW),
      {code: "invalid-argument"});
});

test("valid order passes and computes total", () => {
  assert.equal(evaluateOrder(orderState()).totalAmount, 1252.5);
});

test("order rejected: other buyer's quotation", () => {
  assert.throws(() => evaluateOrder(orderState({buyerUid: "buy_2"})),
      {code: "permission-denied"});
});

test("order rejected: duplicate (already ordered)", () => {
  const s = orderState(quotePair({buyer: {status: "ordered"}}));
  assert.throws(() => evaluateOrder(Object.assign(orderState(), s)),
      {code: "already-exists"});
});

test("order rejected: quote not issued or expired", () => {
  assert.throws(() => evaluateOrder(Object.assign(orderState(),
      quotePair({buyer: {status: "requested"},
        supplier: {status: "requested"}}))),
  {code: "failed-precondition"});
  assert.throws(() => evaluateOrder(Object.assign(orderState(),
      quotePair({buyer: {validUntilMs: NOW - 1},
        supplier: {validUntilMs: NOW - 1}}))),
  {code: "failed-precondition"});
});

test("order rejected: quantity zero, fractional or above quote", () => {
  for (const q of [0, 1.5, 11, -2]) {
    assert.throws(() => evaluateOrder(orderState({quantity: q})),
        {code: "invalid-argument"});
  }
});

test("order rejected: buyer copy differs from supplier copy", () => {
  assert.throws(() => evaluateOrder(Object.assign(orderState(),
      quotePair({buyer: {quotedUnitPrice: 1}}))),
  {code: "failed-precondition", message: /integrity/});
});

test("order rejected: price changed since quotation", () => {
  assert.throws(() => evaluateOrder(orderState({
    item: {status: "active", quantity: 20, unitPrice: 300,
      currency: "INR"}})),
  {code: "failed-precondition", message: /Price has changed/});
});

test("order rejected: insufficient stock, archived item, inactive supplier",
    () => {
      assert.throws(() => evaluateOrder(orderState({
        item: {status: "active", quantity: 2, unitPrice: 250.5,
          currency: "INR"}})), {message: /Insufficient stock/});
      assert.throws(() => evaluateOrder(orderState({
        item: {status: "archived", quantity: 20, unitPrice: 250.5,
          currency: "INR"}})), {message: /no longer available/});
      assert.throws(() => evaluateOrder(orderState({supplierActive: false})),
          {message: /not active/});
    });

test("order rejected: missing quotation", () => {
  assert.throws(() => evaluateOrder(orderState({buyerQuote: null})),
      {code: "not-found"});
});
