const fs = require("node:fs");
const {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} = require("@firebase/rules-unit-testing");

const {
  doc,
  getDoc,
  setDoc,
  updateDoc,
} = require("firebase/firestore");

const { before, after, test } = require("node:test");

const PROJECT_ID = "partbridge-ai";
const EMULATOR_HOST = "127.0.0.1";
const EMULATOR_PORT = 8080;

let testEnv;

before(async () => {
  const rules = fs.readFileSync("firestore.rules", "utf8");

  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      host: EMULATOR_HOST,
      port: EMULATOR_PORT,
      rules,
    },
  });

  await testEnv.clearFirestore();

  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();

    await setDoc(doc(db, "users/buyer-A"), {
      uid: "buyer-A",
      role: "buyer",
      status: "active",
    });

    await setDoc(doc(db, "users/buyer-B"), {
      uid: "buyer-B",
      role: "buyer",
      status: "active",
    });

    await setDoc(doc(db, "users/supplier-A"), {
      uid: "supplier-A",
      role: "supplier",
      status: "active",
    });

    await setDoc(doc(db, "users/supplier-suspended"), {
      uid: "supplier-suspended",
      role: "supplier",
      status: "suspended",
    });

    await setDoc(doc(db, "rfqs/rfq-buyer-B"), {
      buyerUid: "buyer-B",
      partName: "SKF 6205",
      status: "open",
    });

    await setDoc(
        doc(db, "tenants/buyer-A/inventory/item-1"),
        { name: "Private test item" },
    );

    await setDoc(
        doc(db, "tenants/supplier-B/inventory/item-2"),
        { name: "Supplier private item" },
    );
  });
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

test("User can read their own profile", async () => {
  const db = testEnv.authenticatedContext("buyer-A").firestore();

  await assertSucceeds(getDoc(doc(db, "users/buyer-A")));
});

test("User cannot read another user's profile", async () => {
  const db = testEnv.authenticatedContext("buyer-A").firestore();

  await assertFails(getDoc(doc(db, "users/buyer-B")));
});

test("User cannot directly read their own tenant inventory", async () => {
  const db = testEnv.authenticatedContext("buyer-A").firestore();

  await assertFails(
      getDoc(doc(db, "tenants/buyer-A/inventory/item-1")),
  );
});

test("User cannot read another tenant's inventory", async () => {
  const db = testEnv.authenticatedContext("buyer-A").firestore();

  await assertFails(
      getDoc(doc(db, "tenants/supplier-B/inventory/item-2")),
  );
});

test("User cannot create their own profile", async () => {
  const db = testEnv.authenticatedContext("buyer-A").firestore();

  await assertFails(
      setDoc(doc(db, "users/new-user"), {
        uid: "new-user",
        role: "buyer",
        status: "active",
      }),
  );
});

test("User cannot change their own role", async () => {
  const db = testEnv.authenticatedContext("buyer-A").firestore();

  await assertFails(
      updateDoc(doc(db, "users/buyer-A"), {
        role: "supplier",
      }),
  );
});

test("User cannot change their own account status", async () => {
  const db = testEnv.authenticatedContext("buyer-A").firestore();

  await assertFails(
      updateDoc(doc(db, "users/buyer-A"), {
        status: "active",
      }),
  );
});

test("Unauthenticated user cannot read a profile", async () => {
  const db = testEnv.unauthenticatedContext().firestore();

  await assertFails(getDoc(doc(db, "users/buyer-A")));
});

test("Unauthenticated user cannot read private inventory", async () => {
  const db = testEnv.unauthenticatedContext().firestore();

  await assertFails(
      getDoc(doc(db, "tenants/buyer-A/inventory/item-1")),
  );
});

test("Supplier cannot directly write inventory", async () => {
  const db = testEnv.authenticatedContext("supplier-B").firestore();

  await assertFails(
      setDoc(
          doc(db, "tenants/supplier-B/inventory/new-item"),
          { name: "Unauthorized item" },
      ),
  );
});

test("RFQ tenant isolation: Buyer A cannot read/write Buyer B RFQ, supplier read-only if active, suspended denied", async () => {
  const buyerADb = testEnv.authenticatedContext("buyer-A").firestore();
  const buyerBDb = testEnv.authenticatedContext("buyer-B").firestore();
  const supADb = testEnv.authenticatedContext("supplier-A").firestore();
  const supSuspDb = testEnv.authenticatedContext("supplier-suspended").firestore();

  await assertSucceeds(setDoc(doc(buyerADb, "rfqs/rfq-buyer-A"), {
    buyerUid: "buyer-A",
    partName: "6205-2RS",
    status: "open",
  }));
  await assertSucceeds(getDoc(doc(buyerADb, "rfqs/rfq-buyer-A")));
  await assertSucceeds(getDoc(doc(supADb, "rfqs/rfq-buyer-B")));

  // Cross-tenant & role escalation denials
  await assertFails(getDoc(doc(buyerADb, "rfqs/rfq-buyer-B")));
  await assertFails(updateDoc(doc(buyerADb, "rfqs/rfq-buyer-B"), { status: "closed" }));
  await assertFails(updateDoc(doc(buyerBDb, "rfqs/rfq-buyer-B"), { buyerUid: "buyer-A" }));
  await assertFails(setDoc(doc(supADb, "rfqs/rfq-sup-forge"), { buyerUid: "supplier-A", status: "open" }));
  await assertFails(getDoc(doc(supSuspDb, "rfqs/rfq-buyer-B")));
  await assertFails(setDoc(doc(buyerADb, "quoteApprovals/buyer-A_q1"), { approved: true }));
});
