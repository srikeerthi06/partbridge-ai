const test = require("node:test");
const assert = require("node:assert/strict");

process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || "partbridge-ai";
process.env.FUNCTIONS_EMULATOR = "true";
const fakeDb = require("../testing/fakeFirestore").install();

const {getFirestore} = require("firebase-admin/firestore");
const fns = require("../index.js");
const db = getFirestore();

/**
 * Invoke callable with optional user and headers.
 * @param {string} name Callable name.
 * @param {string|null} uid Authenticated UID or null.
 * @param {object} data Payload.
 * @param {object} headers Raw HTTP headers.
 * @return {Promise<*>} Result.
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
 * Seed user profile.
 * @param {string} uid UID.
 * @param {string} role Role.
 * @param {object} extra Extra profile fields.
 * @return {Promise<void>}
 */
async function seedUser(uid, role, extra = {}) {
  await db.collection("users").doc(uid).set(Object.assign({
    uid, role, status: "active", name: uid, companyName: `${uid} Pvt Ltd`,
    email: `${uid}@example.com`, phone: "+919876543210",
    industry: "Industrial CNC", location: "Pune", productCategories: [],
  }, extra));
}

/**
 * Create a listed inventory item for a supplier.
 * @param {string} uid Supplier UID.
 * @param {string} suffix Key suffix.
 * @return {Promise<string>} Listing ID.
 */
async function seedListing(uid, suffix) {
  const res = await call("upsertInventoryItem", uid, {
    idempotencyKey: `inv-${uid}-${suffix}-0123456789`,
    productName: `Bearing ${suffix}`,
    partNumber: `6205-${suffix}`,
    brand: "SKF",
    compatibleModels: ["HAAS-VF2"],
    quantity: 12,
    unitPrice: 1200,
    leadTimeDays: 2,
    listed: true,
    status: "active",
  });
  const inv = await db.collection("tenants").doc(uid)
      .collection("inventory").doc(res.itemId).get();
  return inv.data().listingId;
}

test.beforeEach(async () => {
  fakeDb.reset();
  await seedUser("buyA", "buyer");
  await seedUser("buyB", "buyer");
  await seedUser("supA", "supplier", {phone: "+919820011111"});
  await seedUser("supB", "supplier", {phone: "+919820022222"});
});

test("supplier consent opt-in, validation, and withdrawal isolate buyers",
    async () => {
      const listA = await seedListing("supA", "A");

      await assert.rejects(
          call("updateSupplierCallConsent", "buyA", {
            optedIn: true, policyVersion: "2026-stage10-v1",
          }),
          {code: "permission-denied"},
      );
      await assert.rejects(
          call("updateSupplierCallConsent", "supA", {
            optedIn: true,
            policyVersion: "2026-stage10-v1",
            phone: "not-a-phone",
          }),
          {code: "invalid-argument"},
      );

      // Before opt-in, prepare marks ineligible and authorize rejects
      const prepBefore = await call("prepareBuyerCallBatch", "buyA", {
        listingIds: [listA],
      });
      assert.equal(prepBefore.suppliers[0].aiCallEligible, false);
      assert.ok(!JSON.stringify(prepBefore).includes("9820011111"));

      await assert.rejects(
          call("authorizeBuyerCallBatch", "buyA", {
            idempotencyKey: "call-before-optin-0123456789",
            listingIds: [listA],
            quantity: 2,
            callPurpose: "Check stock",
            buyerConfirmation: true,
            recordingNoticeAcknowledged: true,
          }),
          {code: "failed-precondition"},
      );

      // Opt in with explicit recordingConsent=false default
      const optIn = await call("updateSupplierCallConsent", "supA", {
        optedIn: true,
        preferredLanguage: "te-IN",
        policyVersion: "2026-stage10-v1",
        recordingConsent: false,
      });
      assert.equal(optIn.consent.optedIn, true);
      assert.equal(optIn.consent.recordingConsent, false);

      const prepAfter = await call("prepareBuyerCallBatch", "buyA", {
        listingIds: [listA],
      });
      assert.equal(prepAfter.suppliers[0].aiCallEligible, true);
      assert.ok(prepAfter.suppliers[0].maskedPhone.endsWith("1111"));
      assert.ok(!JSON.stringify(prepAfter).includes("9820011111"));

      // Withdraw consent immediately blocks calling again
      await call("updateSupplierCallConsent", "supA", {
        optedIn: false,
        policyVersion: "2026-stage10-v1",
        recordingConsent: false,
      });
      await assert.rejects(
          call("authorizeBuyerCallBatch", "buyA", {
            idempotencyKey: "call-after-withdraw-0123456789",
            listingIds: [listA],
            quantity: 2,
            callPurpose: "Check stock",
            buyerConfirmation: true,
            recordingNoticeAcknowledged: true,
          }),
          {code: "failed-precondition"},
      );
    });

test("call authorization, dispatch protection & cross-tenant isolation",
    async () => {
      const listA = await seedListing("supA", "A");
      await seedListing("supB", "B");

      await call("updateSupplierCallConsent", "supA", {
        optedIn: true,
        preferredLanguage: "en-IN",
        policyVersion: "2026-stage10-v1",
        recordingConsent: true,
      });

      // Missing confirmation / forged phone / wrong role rejected
      await assert.rejects(
          call("authorizeBuyerCallBatch", "buyA", {
            idempotencyKey: "call-no-confirm-0123456789",
            listingIds: [listA],
            quantity: 3,
            callPurpose: "Check price",
            buyerConfirmation: false,
            recordingNoticeAcknowledged: true,
          }),
          {code: "failed-precondition"},
      );
      await assert.rejects(
          call("authorizeBuyerCallBatch", "buyA", {
            idempotencyKey: "call-forge-phone-0123456789",
            listingIds: [listA],
            quantity: 3,
            callPurpose: "Check price",
            phone: "+919999999999",
            buyerConfirmation: true,
            recordingNoticeAcknowledged: true,
          }),
          {code: "invalid-argument"},
      );

      const authRes = await call("authorizeBuyerCallBatch", "buyA", {
        idempotencyKey: "call-valid-batch-0123456789",
        listingIds: [listA],
        quantity: 5,
        machineModel: "HAAS-VF2",
        partNumber: "6205-A",
        brand: "SKF",
        callPurpose: "Verify price and stock",
        language: "en-IN",
        maxConcurrentCalls: 2,
        buyerConfirmation: true,
        recordingNoticeAcknowledged: true,
      });
      assert.equal(authRes.calls.length, 1);
      assert.ok(!JSON.stringify(authRes).includes("9820011111"));
      const batchId = authRes.batchId;
      const callId = authRes.calls[0].callId;

      // Idempotent replay returns identical batch
      const replay = await call("authorizeBuyerCallBatch", "buyA", {
        idempotencyKey: "call-valid-batch-0123456789",
        listingIds: [listA],
        quantity: 5,
        machineModel: "HAAS-VF2",
        partNumber: "6205-A",
        brand: "SKF",
        callPurpose: "Verify price and stock",
        language: "en-IN",
        maxConcurrentCalls: 2,
        buyerConfirmation: true,
        recordingNoticeAcknowledged: true,
      });
      assert.deepEqual(replay, authRes);

      // Browser callers without internal header CANNOT fetch raw supplier phone
      await assert.rejects(
          call("getAuthorizedCallDispatchTargets", "buyA", {batchId}),
          {code: "permission-denied"},
      );
      // Buyer B cannot fetch Buyer A's batch even with internal header
      await assert.rejects(
          call("getAuthorizedCallDispatchTargets", "buyB", {batchId},
              INTERNAL_HEADERS),
          {code: "not-found"},
      );

      const dispatch = await call("getAuthorizedCallDispatchTargets", "buyA",
          {batchId}, INTERNAL_HEADERS);
      assert.equal(dispatch.targets[0].toPhone, "+919820011111");

      // Record completed call outcome with optOutRequested=true
      await call("recordCallOutcome", "buyA", {
        batchId,
        callId,
        status: "completed",
        durationSeconds: 22,
        attempts: 1,
        providerCallId: "demo-1234",
        callSummary: "Supplier declined future AI calls.",
        transcript: "AI: Hello\nSupplier: Stop calling.",
        extracted: {
          availability: "in_stock",
          availableQuantity: 6,
          unitPrice: 1200,
          currency: "INR",
          deliveryTimeDays: 2,
        },
        optOutRequested: true,
      }, INTERNAL_HEADERS);

      // Verify supplier opt-out persisted & NO formal quotation auto-created
      const supConsentAfter = await call("getSupplierCallConsent", "supA", {});
      assert.equal(supConsentAfter.consent.optedIn, false);
      const quotesA = await db.collection("tenants").doc("buyA")
          .collection("quotations").get();
      assert.equal(quotesA.size, 0);

      // Cross-tenant isolation: Buyer B sees 0 batches, Supplier B sees 0 calls
      assert.equal(
          (await call("listBuyerCallBatches", "buyB", {})).batches.length, 0);
      assert.equal(
          (await call("listSupplierCalls", "supB", {})).calls.length, 0);
      assert.equal(
          (await call("listSupplierCalls", "supA", {})).calls.length, 1);
    });

test("internal webhook persistence, restart recovery, dedup & leases",
    async () => {
      const listA = await seedListing("supA", "A");
      await call("updateSupplierCallConsent", "supA", {
        optedIn: true,
        preferredLanguage: "mr-IN",
        policyVersion: "2026-stage10-v1",
        recordingConsent: false,
      });

      const authRes = await call("authorizeBuyerCallBatch", "buyA", {
        idempotencyKey: "call-internal-sync-0123456789",
        listingIds: [listA],
        quantity: 4,
        machineModel: "HAAS-VF2",
        partNumber: "6205-A",
        brand: "SKF",
        callPurpose: "Check stock",
        language: "mr-IN",
        maxConcurrentCalls: 1,
        buyerConfirmation: true,
        recordingNoticeAcknowledged: true,
      });
      const callId = authRes.calls[0].callId;

      // Browser callers without internal key are rejected
      await assert.rejects(
          call("getInternalCallContext", "buyA", {callId}),
          {code: "permission-denied"},
      );
      await assert.rejects(
          call("recordInternalCallUpdate", null, {callId, status: "busy"}),
          {code: "permission-denied"},
      );

      // Context recovery succeeds with internal key & reflects recordingConsent
      const ctxRes = await call("getInternalCallContext", null,
          {callId}, INTERNAL_HEADERS);
      assert.equal(ctxRes.call.callId, callId);
      assert.equal(ctxRes.call.recordingConsent, false);
      assert.ok(ctxRes.call.sessionId.length > 0);

      // Cross-provider webhook update is rejected (prevents mock_demo spoofing)
      await assert.rejects(
          call("recordInternalCallUpdate", null, {
            callId,
            providerName: "twilio",
            status: "failed",
          }, INTERNAL_HEADERS),
          {code: "permission-denied"},
      );

      // Update status using providerCallId + deduplicated webhook eventId
      await call("recordInternalCallUpdate", null, {
        callId,
        providerCallId: "exo-sid-999",
        providerName: "mock_demo",
        eventId: "ev-connected-1",
        status: "connected",
      }, INTERNAL_HEADERS);

      // Persist completion via providerCallId alone (simulating API restart)
      const done = await call("recordInternalCallUpdate", null, {
        providerCallId: "exo-sid-999",
        providerName: "mock_demo",
        eventId: "ev-completed-1",
        status: "completed",
        durationSeconds: 31,
        callSummary: "In stock, 10 units.",
        transcript: "Should be stripped because recordingConsent=false",
      }, INTERNAL_HEADERS);
      assert.equal(done.duplicate, false);
      assert.equal(done.status, "completed");

      // Duplicate webhook eventId returns duplicate=true idempotently
      const dup = await call("recordInternalCallUpdate", null, {
        providerCallId: "exo-sid-999",
        providerName: "mock_demo",
        eventId: "ev-completed-1",
        status: "failed",
      }, INTERNAL_HEADERS);
      assert.equal(dup.duplicate, true);
      assert.equal(dup.status, "completed");

      // Non-terminal update cannot overwrite terminal state
      const stale = await call("recordInternalCallUpdate", null, {
        callId,
        status: "ringing",
      }, INTERNAL_HEADERS);
      assert.equal(stale.status, "completed");

      // Verify transcript was stripped because recordingConsent=false
      const batches = await call("listBuyerCallBatches", "buyA", {});
      assert.equal(batches.batches[0].calls[0].transcript, null);
      assert.equal(batches.batches[0].calls[0].status, "completed");

      // Distributed concurrency lease enforces maxConcurrentCalls=1
      const l1 = await call("acquireDistributedCallLease", null, {
        callId, buyerUid: "buyA", maxConcurrentCalls: 1,
      }, INTERNAL_HEADERS);
      assert.equal(l1.acquired, true);
      const l2 = await call("acquireDistributedCallLease", null, {
        callId: "f".repeat(32), buyerUid: "buyA", maxConcurrentCalls: 1,
      }, INTERNAL_HEADERS);
      assert.equal(l2.acquired, false);
      await call("releaseDistributedCallLease", null, {
        callId, buyerUid: "buyA",
      }, INTERNAL_HEADERS);
      const l3 = await call("acquireDistributedCallLease", null, {
        callId: "f".repeat(32), buyerUid: "buyA", maxConcurrentCalls: 1,
      }, INTERNAL_HEADERS);
      assert.equal(l3.acquired, true);
    });

test("real_test allowlist validation, batch block, missing creds & mock safe",
    async () => {
      const listA = await seedListing("supA", "A");
      const listB = await seedListing("supB", "B");

      // Opt both suppliers in with synthetic numbers (+919820011111 vs 22222)
      await call("updateSupplierCallConsent", "supA", {
        optedIn: true,
        preferredLanguage: "mr-IN",
        policyVersion: "2026-stage10-v1",
        recordingConsent: false,
      });
      await call("updateSupplierCallConsent", "supB", {
        optedIn: true,
        preferredLanguage: "en-IN",
        policyVersion: "2026-stage10-v1",
        recordingConsent: false,
      });

      const prevEnv = {
        allow: process.env.TEST_CALL_ALLOWLIST_NUMBER,
        sid: process.env.EXOTEL_ACCOUNT_SID,
        key: process.env.EXOTEL_API_KEY,
        tok: process.env.EXOTEL_API_TOKEN,
        exo: process.env.EXOTEL_EXOPHONE,
        app: process.env.EXOTEL_VOICEBOT_APP_ID,
      };
      try {
        process.env.TEST_CALL_ALLOWLIST_NUMBER = "+919820011111";
        delete process.env.EXOTEL_ACCOUNT_SID;
        delete process.env.EXOTEL_API_KEY;
        delete process.env.EXOTEL_API_TOKEN;
        delete process.env.EXOTEL_EXOPHONE;
        delete process.env.EXOTEL_VOICEBOT_APP_ID;

        // 1. Prepare never exposes raw allowlist number; matches only supA
        const prep = await call("prepareBuyerCallBatch", "buyA", {
          listingIds: [listA, listB],
        });
        assert.ok(!JSON.stringify(prep).includes("9820011111"));
        assert.equal(prep.realTestCall.allowlistConfigured, true);
        assert.ok(prep.realTestCall.maskedAllowlistPhone.endsWith("1111"));
        assert.equal(prep.realTestCall.providerReady, false);
        assert.equal(prep.suppliers[0].matchesTestAllowlist, true);
        assert.equal(prep.suppliers[1].matchesTestAllowlist, false);

        // 2. Mock call batch still works when live credentials are missing
        const mockBatch = await call("authorizeBuyerCallBatch", "buyA", {
          idempotencyKey: "mock-still-works-0123456789abcdef",
          listingIds: [listA, listB],
          quantity: 2,
          callPurpose: "Simulated availability check",
          callMode: "mock_demo",
          maxConcurrentCalls: 2,
          buyerConfirmation: true,
          recordingNoticeAcknowledged: true,
        });
        assert.equal(mockBatch.isDemoMode, true);
        assert.equal(mockBatch.calls.length, 2);

        // 3. Real batch calling is blocked
        await assert.rejects(
            call("authorizeBuyerCallBatch", "buyA", {
              idempotencyKey: "real-batch-blocked-0123456789ab",
              listingIds: [listA, listB],
              quantity: 2,
              callPurpose: "Real test",
              callMode: "real_test",
              maxConcurrentCalls: 1,
              buyerConfirmation: true,
              recordingNoticeAcknowledged: true,
              testCallConfirmation: true,
            }),
            {code: "invalid-argument"},
        );

        // 4. Explicit TEST CALL confirmation & buyer confirmation required
        await assert.rejects(
            call("authorizeBuyerCallBatch", "buyA", {
              idempotencyKey: "real-no-test-confirm-0123456789",
              listingIds: [listA],
              quantity: 1,
              callPurpose: "Real test",
              callMode: "real_test",
              maxConcurrentCalls: 1,
              buyerConfirmation: true,
              recordingNoticeAcknowledged: true,
              testCallConfirmation: false,
            }),
            {code: "failed-precondition"},
        );

        // 5. Missing live provider credentials disable real_test safely
        await assert.rejects(
            call("authorizeBuyerCallBatch", "buyA", {
              idempotencyKey: "real-missing-creds-0123456789ab",
              listingIds: [listA],
              quantity: 1,
              callPurpose: "Real test",
              callMode: "real_test",
              maxConcurrentCalls: 1,
              buyerConfirmation: true,
              recordingNoticeAcknowledged: true,
              testCallConfirmation: true,
            }),
            {code: "failed-precondition"},
        );

        // Set dummy Exotel credentials in memory (no HTTP call happens)
        process.env.EXOTEL_ACCOUNT_SID = "exo-sid-test";
        process.env.EXOTEL_API_KEY = "exo-key-test";
        process.env.EXOTEL_API_TOKEN = "exo-tok-test";
        process.env.EXOTEL_EXOPHONE = "08012345678";
        process.env.EXOTEL_VOICEBOT_APP_ID = "app-123";

        // 6. Any destination other than allowlist is rejected
        await assert.rejects(
            call("authorizeBuyerCallBatch", "buyA", {
              idempotencyKey: "real-other-dest-0123456789abcd",
              listingIds: [listB],
              quantity: 1,
              callPurpose: "Real test",
              callMode: "real_test",
              maxConcurrentCalls: 1,
              buyerConfirmation: true,
              recordingNoticeAcknowledged: true,
              testCallConfirmation: true,
            }),
            {code: "permission-denied"},
        );

        // 7. Browser-supplied destination field is always rejected
        await assert.rejects(
            call("authorizeBuyerCallBatch", "buyA", {
              idempotencyKey: "real-browser-num-0123456789abc",
              listingIds: [listA],
              quantity: 1,
              callPurpose: "Real test",
              callMode: "real_test",
              toPhone: "+919820011111",
              buyerConfirmation: true,
              recordingNoticeAcknowledged: true,
              testCallConfirmation: true,
            }),
            {code: "invalid-argument"},
        );

        // 8. Allowlisted destination succeeds with creds & all confirmations
        const realAuth = await call("authorizeBuyerCallBatch", "buyA", {
          idempotencyKey: "real-allowed-dest-0123456789ab",
          listingIds: [listA],
          quantity: 1,
          callPurpose: "Real single test",
          callMode: "real_test",
          maxConcurrentCalls: 1,
          buyerConfirmation: true,
          recordingNoticeAcknowledged: true,
          testCallConfirmation: true,
        });
        assert.equal(realAuth.isDemoMode, false);
        assert.equal(realAuth.callMode, "real_test");
        assert.equal(realAuth.mode, "exotel");
        assert.equal(realAuth.calls.length, 1);
        assert.ok(!JSON.stringify(realAuth).includes("9820011111"));

        const dispatch = await call("getAuthorizedCallDispatchTargets", "buyA",
            {batchId: realAuth.batchId}, INTERNAL_HEADERS);
        assert.equal(dispatch.callMode, "real_test");
        assert.equal(dispatch.liveProvider, "exotel");
        assert.equal(dispatch.targets.length, 1);
      } finally {
        const restore = (k, v) => {
          if (v === undefined) delete process.env[k];
          else process.env[k] = v;
        };
        restore("TEST_CALL_ALLOWLIST_NUMBER", prevEnv.allow);
        restore("EXOTEL_ACCOUNT_SID", prevEnv.sid);
        restore("EXOTEL_API_KEY", prevEnv.key);
        restore("EXOTEL_API_TOKEN", prevEnv.tok);
        restore("EXOTEL_EXOPHONE", prevEnv.exo);
        restore("EXOTEL_VOICEBOT_APP_ID", prevEnv.app);
      }
    });

test("buyer calling context, supplier discovery & voice_quotations isolation",
    async () => {
      await seedUser("buyA", "buyer", {
        name: "Asha Deshmukh",
        companyName: "Deshmukh Precision Pvt Ltd",
        location: "Hingna MIDC, Nagpur",
      });
      await seedUser("supA", "supplier", {
        name: "Kiran Patil",
        companyName: "Nagpur Bearing Depot",
        phone: "+919820011111",
        location: "MIDC Hingna, Nagpur",
      });
      const listA = await seedListing("supA", "A");

      await call("updateSupplierCallConsent", "supA", {
        optedIn: true,
        preferredLanguage: "en-IN",
        policyVersion: "2026-stage10-v1",
        recordingConsent: false,
      });

      // Supplier role is denied access to buyer calling workspace and discovery
      await assert.rejects(
          call("getBuyerCallingWorkspaceContext", "supA", {}),
          {code: "permission-denied"},
      );
      await assert.rejects(
          call("discoverSuppliersForCalling", "supA", {partNumber: "6205-A"}),
          {code: "permission-denied"},
      );

      const ws = await call("getBuyerCallingWorkspaceContext", "buyA", {});
      assert.equal(ws.buyerContext.name, "Asha Deshmukh");
      assert.equal(ws.buyerContext.companyName, "Deshmukh Precision Pvt Ltd");

      const disc = await call("discoverSuppliersForCalling", "buyA", {
        partNumber: "6205-A",
      });
      assert.equal(disc.suppliers.length, 1);
      assert.equal(disc.suppliers[0].companyName, "Nagpur Bearing Depot");
      assert.equal(disc.suppliers[0].contactPerson, "Kiran Patil");
      assert.equal(disc.suppliers[0].phone, "+91 ••••••1111");

      const batchRes = await call("authorizeBuyerCallBatch", "buyA", {
        idempotencyKey: "voice-quot-sync-0123456789abcdef",
        listingIds: [listA],
        quantity: 6,
        machineModel: "HAAS-VF2",
        partNumber: "6205-A",
        brand: "SKF",
        enquiryId: "enq12345",
        productId: "prod-6205a",
        callPurpose: "Check price and availability",
        language: "en-IN",
        maxConcurrentCalls: 2,
        buyerConfirmation: true,
        recordingNoticeAcknowledged: true,
      });

      const callId = batchRes.calls[0].callId;
      await call("recordInternalCallUpdate", null, {
        callId,
        providerName: "mock_demo",
        eventId: "evt-voice-quot-1",
        status: "completed",
        durationSeconds: 34,
        attempts: 1,
        callSummary: "Supplier confirmed 12 units at INR 920",
        extracted: {
          availability: "in_stock",
          availableQuantity: 12,
          unitPrice: 920,
          currency: "INR",
          deliveryTimeDays: 3,
          moq: 2,
          deliveryCharges: 150,
          warranty: "12 months",
          paymentTerms: "Net 15",
          supplierRemarks: "Ready in Nagpur warehouse",
        },
      }, INTERNAL_HEADERS);

      const buyerVoiceQuotes = await call(
          "listBuyerVoiceQuotations", "buyA", {});
      assert.equal(buyerVoiceQuotes.records.length, 1);
      assert.equal(buyerVoiceQuotes.records[0].unitPrice, 920);
      assert.equal(buyerVoiceQuotes.records[0].moq, 2);
      assert.equal(buyerVoiceQuotes.records[0].warranty, "12 months");
      assert.equal(buyerVoiceQuotes.records[0].paymentTerms, "Net 15");
      assert.equal(buyerVoiceQuotes.records[0].status, "responded");
      assert.equal(buyerVoiceQuotes.records[0].enquiryId, "enq12345");

      // Buyer B sees zero records from Buyer A (strict tenant isolation)
      const buyerBQuotes = await call("listBuyerVoiceQuotations", "buyB", {});
      assert.equal(buyerBQuotes.records.length, 0);
    });

test("simulated practice calls run safely without supplier opt-in while " +
    "never fabricating consent or allowing real calls",
async () => {
  await seedUser("supNoOpt", "supplier", {
    name: "Unopted Supplier",
    companyName: "Unopted Co",
    phone: "9876501234",
  });
  const listNoOpt = await seedListing("supNoOpt", "NOOPT");

  const prep = await call("prepareBuyerCallBatch", "buyA", {
    listingIds: [listNoOpt],
  });
  assert.equal(prep.suppliers[0].aiCallEligible, false);
  assert.equal(prep.suppliers[0].issueCode, "missing_opt_in");
  assert.ok(prep.suppliers[0].actionRequired.includes("Supplier Dashboard"));

  // Real test call MUST reject practiceSimulationConfirmed
  await assert.rejects(
      call("authorizeBuyerCallBatch", "buyA", {
        idempotencyKey: "sim-cannot-bypass-real-0123456789",
        listingIds: [listNoOpt],
        quantity: 2,
        callPurpose: "Test bypass rejection",
        callMode: "real_test",
        maxConcurrentCalls: 1,
        buyerConfirmation: true,
        recordingNoticeAcknowledged: true,
        testCallConfirmation: true,
        practiceSimulationConfirmed: true,
      }),
      {code: "invalid-argument"},
  );

  // Mock demo with practiceSimulationConfirmed succeeds without consent
  const simBatch = await call("authorizeBuyerCallBatch", "buyA", {
    idempotencyKey: "sim-practice-no-consent-012345678",
    listingIds: [listNoOpt],
    quantity: 2,
    machineModel: "29",
    partNumber: "29",
    callPurpose: "Practice simulation test",
    callMode: "mock_demo",
    maxConcurrentCalls: 1,
    buyerConfirmation: true,
    recordingNoticeAcknowledged: true,
    practiceSimulationConfirmed: true,
  });
  assert.equal(simBatch.isDemoMode, true);
  assert.equal(simBatch.calls[0].simulatedWithoutConsent, true);
  assert.equal(
      simBatch.calls[0].consentStatus,
      "not_opted_in_simulation_only",
  );

  // Supplier profile aiCallConsent was NEVER fabricated
  const supSnap = await db.collection("users").doc("supNoOpt").get();
  assert.equal(supSnap.data().aiCallConsent, undefined);

  const dispatch = await call(
      "getAuthorizedCallDispatchTargets",
      "buyA",
      {batchId: simBatch.batchId},
      INTERNAL_HEADERS,
  );
  assert.equal(dispatch.targets.length, 1);
  assert.equal(dispatch.targets[0].simulatedWithoutConsent, true);

  // Explicit opt-in normalizes 10-digit Indian phone & enables eligibility
  const consentRes = await call("updateSupplierCallConsent", "supNoOpt", {
    optedIn: true,
    preferredLanguage: "en-IN",
    policyVersion: "2026-stage10-v1",
    recordingConsent: false,
    phone: "9876501234",
  });
  assert.equal(consentRes.consent.optedIn, true);
  const prepAfter = await call("prepareBuyerCallBatch", "buyA", {
    listingIds: [listNoOpt],
  });
  assert.equal(prepAfter.suppliers[0].aiCallEligible, true);
});
