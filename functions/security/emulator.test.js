const test = require("node:test");
const assert = require("node:assert/strict");
const {initializeApp, deleteApp} = require("firebase-admin/app");
const {getFirestore} = require("firebase-admin/firestore");

const {requireActiveUser} = require("./gateway");
const {requirePermission} = require("./rbac");
const {getTenantCollection} = require("./tenant");

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  throw new Error("Firestore Emulator host is not configured.");
}

const app = initializeApp({
  projectId: "partbridge-ai",
});

const db = getFirestore(app);

const testUsers = {
  buyer: "test_buyer_security_101",
  supplier: "test_supplier_security_202",
  suspended: "test_suspended_security_303",
};

const userProfiles = [
  {
    uid: testUsers.buyer,
    role: "buyer",
    status: "active",
  },
  {
    uid: testUsers.supplier,
    role: "supplier",
    status: "active",
  },
  {
    uid: testUsers.suspended,
    role: "buyer",
    status: "suspended",
  },
];

test("Create isolated test profiles", async () => {
  for (const profile of userProfiles) {
    await db.collection("users").doc(profile.uid).set(profile);
  }
});

test("Active buyer passes identity gateway", async () => {
  const context = await requireActiveUser({
    auth: {uid: testUsers.buyer},
  });

  assert.equal(context.uid, testUsers.buyer);
  assert.equal(context.tenantId, testUsers.buyer);
  assert.equal(context.role, "buyer");
});

test("Active supplier passes identity gateway", async () => {
  const context = await requireActiveUser({
    auth: {uid: testUsers.supplier},
  });

  assert.equal(context.role, "supplier");
});

test("Suspended account is rejected", async () => {
  await assert.rejects(
      requireActiveUser({
        auth: {uid: testUsers.suspended},
      }),
      {code: "permission-denied"},
  );
});

test("Missing profile is rejected", async () => {
  await assert.rejects(
      requireActiveUser({
        auth: {uid: "missing_security_profile_404"},
      }),
      {code: "permission-denied"},
  );
});

test("Unauthenticated request is rejected", async () => {
  await assert.rejects(
      requireActiveUser({}),
      {code: "unauthenticated"},
  );
});

test("Buyer cannot use supplier inventory permission", async () => {
  await assert.rejects(
      requirePermission(
          {auth: {uid: testUsers.buyer}},
          "inventory:manage",
      ),
      {code: "permission-denied"},
  );
});

test("Supplier cannot create buyer enquiries", async () => {
  await assert.rejects(
      requirePermission(
          {auth: {uid: testUsers.supplier}},
          "enquiries:create",
      ),
      {code: "permission-denied"},
  );
});

test("Buyer receives only their own tenant collection", async () => {
  const context = await requireActiveUser({
    auth: {uid: testUsers.buyer},
  });

  const collection = getTenantCollection(context, "enquiries");

  assert.equal(
      collection.path,
      `tenants/${testUsers.buyer}/enquiries`,
  );
});

test("Unapproved collection is rejected", async () => {
  const context = await requireActiveUser({
    auth: {uid: testUsers.buyer},
  });

  assert.throws(
      () => getTenantCollection(context, "users"),
      {code: "invalid-argument"},
  );
});

test("Cleanup test profiles", async () => {
  for (const uid of Object.values(testUsers)) {
    await db.collection("users").doc(uid).delete();
  }
});

test.after(async () => {
  await deleteApp(app);
});


