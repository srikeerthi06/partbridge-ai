const test = require("node:test");
const assert = require("node:assert/strict");

process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || "partbridge-ai";
process.env.FUNCTIONS_EMULATOR = "true";
const fakeDb = require("./testing/fakeFirestore").install();

const {getFirestore} = require("firebase-admin/firestore");
const fns = require("./index.js");
const db = getFirestore();

/**
 * Invoke a Cloud Function callable cleanly with optional authenticated caller.
 * @param {string} name Callable export name.
 * @param {string|null} uid Caller UID or null.
 * @param {object} data Request payload.
 * @return {Promise<*>} Callable output.
 */
function call(name, uid, data) {
  const auth = uid ? {
    uid,
    token: {email: `${uid}@example.com`, email_verified: true},
  } : undefined;
  return fns[name].run({data, auth, rawRequest: {headers: {}}});
}

test.beforeEach(() => {
  fakeDb.reset();
});

test("Registration defaults preferredLanguage to mr-IN and saves switches",
    async () => {
      const regDefault = await call("requestAccountRegistration",
          "buyer-lang-1", {
            role: "buyer",
            name: "Asha Kulkarni",
            companyName: "Pune Precision Tools",
            phone: "+919822001122",
            industry: "CNC Machining",
            location: "Pune",
            productCategories: [],
          });
      assert.equal(regDefault.success, true);

      const profDefault = await call("getMyAccountProfile", "buyer-lang-1", {});
      assert.equal(profDefault.profile.preferredLanguage, "mr-IN");

      await assert.rejects(
          call("updateMyLanguagePreference", null, {
            preferredLanguage: "te-IN",
          }),
          (err) => err && err.code === "unauthenticated",
      );

      await assert.rejects(
          call("updateMyLanguagePreference", "buyer-lang-1", {
            preferredLanguage: "fr-FR",
          }),
          (err) => err && err.code === "invalid-argument",
      );

      for (const nextLang of ["te-IN", "hi-IN", "en-IN", "mr-IN"]) {
        const updated = await call("updateMyLanguagePreference",
            "buyer-lang-1", {preferredLanguage: nextLang});
        assert.equal(updated.success, true);
        assert.equal(updated.preferredLanguage, nextLang);

        const fetched = await call("getMyAccountProfile", "buyer-lang-1", {});
        assert.equal(fetched.profile.preferredLanguage, nextLang);
      }

      const auditSnap = await db.collection("tenants")
          .doc("buyer-lang-1")
          .collection("audit_logs")
          .where("action", "==", "account.language_updated")
          .get();
      assert.equal(auditSnap.size, 4);
    });

test("Language updates remain tenant-isolated per authenticated UID",
    async () => {
      await db.collection("users").doc("sup-lang-a").set({
        uid: "sup-lang-a", role: "supplier", status: "active",
        name: "Sup A", companyName: "Sup A Bearings", email: "a@example.com",
        phone: "+919800000001", industry: "Bearings", location: "Pune",
        preferredLanguage: "mr-IN",
      });
      await db.collection("users").doc("sup-lang-b").set({
        uid: "sup-lang-b", role: "supplier", status: "active",
        name: "Sup B", companyName: "Sup B Valves", email: "b@example.com",
        phone: "+919800000002", industry: "Valves", location: "Hyderabad",
        preferredLanguage: "mr-IN",
      });

      await call("updateMyLanguagePreference", "sup-lang-a", {
        preferredLanguage: "te-IN",
      });
      const profA = await call("getMyAccountProfile", "sup-lang-a", {});
      const profB = await call("getMyAccountProfile", "sup-lang-b", {});
      assert.equal(profA.profile.preferredLanguage, "te-IN");
      assert.equal(profB.profile.preferredLanguage, "mr-IN");
    });
