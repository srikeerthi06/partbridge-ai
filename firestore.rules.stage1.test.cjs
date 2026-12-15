// Stage 1 rules tests. Requires the Firestore emulator (port 8080).
// NOT executed in the delivery sandbox (emulator download blocked there).
const fs = require("node:fs");
const {
  initializeTestEnvironment,
  assertFails,
} = require("@firebase/rules-unit-testing");
const {doc, getDoc, setDoc, getDocs, collection} =
  require("firebase/firestore");
const {before, after, test} = require("node:test");

let testEnv;

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: "partbridge-ai",
    firestore: {
      host: "127.0.0.1", port: 8080,
      rules: fs.readFileSync("firestore.rules", "utf8"),
    },
  });
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "marketplace_listings/L1"), {status: "approved"});
    await setDoc(doc(db, "tenants/supA/inventory/i1"), {unitPrice: 1});
    await setDoc(doc(db, "tenants/supA/quotations/q1"), {status: "issued"});
    await setDoc(doc(db, "tenants/buy1/orders/o1"), {status: "pending"});
    await setDoc(doc(db, "tenants/supA/audit_logs/a1"), {action: "x"});
    await setDoc(doc(db, "_security_rate_limits/r1"), {requestCount: 1});
  });
});

after(async () => {
  if (testEnv) await testEnv.cleanup();
});

const PATHS = [
  "marketplace_listings/L1",
  "tenants/supA/inventory/i1",
  "tenants/supA/quotations/q1",
  "tenants/buy1/orders/o1",
  "tenants/supA/audit_logs/a1",
  "_security_rate_limits/r1",
];

for (const [label, uid] of [["owner supplier", "supA"],
  ["other supplier", "supB"], ["buyer", "buy1"], ["anonymous", null]]) {
  test(`client SDK cannot read or write any marketplace data (${label})`,
      async () => {
        const ctx = uid ? testEnv.authenticatedContext(uid) :
          testEnv.unauthenticatedContext();
        const db = ctx.firestore();
        for (const p of PATHS) {
          await assertFails(getDoc(doc(db, p)));
          await assertFails(setDoc(doc(db, p), {status: "approved"}));
        }
        await assertFails(getDocs(collection(db, "marketplace_listings")));
        await assertFails(getDocs(collection(db, "tenants/supA/quotations")));
      });
}
