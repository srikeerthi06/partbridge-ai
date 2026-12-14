const test = require("node:test");
const assert = require("node:assert/strict");

const {
  assertPermission,
} = require("./rbac");

const {
  assertTenantAccess,
} = require("./tenant");

const buyer = {
  uid: "buyer_101",
  tenantId: "buyer_101",
  role: "buyer",
};

const supplier = {
  uid: "supplier_202",
  tenantId: "supplier_202",
  role: "supplier",
};

test("Buyer can search marketplace", () => {
  assert.doesNotThrow(() => {
    assertPermission(buyer, "marketplace:search");
  });
});

test("Buyer cannot manage supplier inventory", () => {
  assert.throws(
      () => assertPermission(buyer, "inventory:manage"),
      {code: "permission-denied"},
  );
});

test("Supplier can manage inventory", () => {
  assert.doesNotThrow(() => {
    assertPermission(supplier, "inventory:manage");
  });
});

test("Supplier cannot create buyer enquiries", () => {
  assert.throws(
      () => assertPermission(supplier, "enquiries:create"),
      {code: "permission-denied"},
  );
});

test("User can access their own tenant", () => {
  assert.doesNotThrow(() => {
    assertTenantAccess(buyer, "buyer_101");
  });
});

test("User cannot access another tenant", () => {
  assert.throws(
      () => assertTenantAccess(buyer, "supplier_202"),
      {code: "permission-denied"},
  );
});

test("Invalid tenant context is rejected", () => {
  assert.throws(
      () => assertTenantAccess({
        uid: "buyer_101",
        tenantId: "supplier_202",
      }, "supplier_202"),
      {code: "permission-denied"},
  );
});

test("Missing user context is rejected", () => {
  assert.throws(
      () => assertPermission(null, "marketplace:search"),
      {code: "permission-denied"},
  );
});

const {
  assertCollectionPermission,
} = require("./authorize");

test("Buyer enquiry permission can access enquiries", () => {
  assert.doesNotThrow(() => {
    assertCollectionPermission("enquiries", "enquiries:create");
  });
});

test("Marketplace permission cannot access audit logs", () => {
  assert.throws(
      () => assertCollectionPermission(
          "audit_logs",
          "marketplace:search",
      ),
      {code: "permission-denied"},
  );
});

