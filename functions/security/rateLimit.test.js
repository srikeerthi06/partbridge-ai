const test = require("node:test");
const assert = require("node:assert/strict");
const {initializeApp} = require("firebase-admin/app");
const {
  consumeRateLimit,
  RATE_LIMIT_POLICIES,
} = require("./rateLimit");

initializeApp({projectId: "demo-partbridge-ai"});

/**
 * Creates a test user with an isolated tenant.
 * @param {string} uid User ID.
 * @param {string} [role=buyer] User role.
 * @return {Object} Test user context.
 */
function createUser(uid, role = "buyer") {
  return {
    uid,
    tenantId: uid,
    role,
  };
}

test("Rate-limit policies have the expected protective defaults", () => {
  assert.equal(RATE_LIMIT_POLICIES.ai_agent_request.maxRequests, 30);
  assert.equal(RATE_LIMIT_POLICIES.enquiry_create.maxRequests, 10);
  assert.equal(RATE_LIMIT_POLICIES.quotation_create.maxRequests, 20);
  assert.equal(RATE_LIMIT_POLICIES.supplier_call.maxRequests, 5);
  assert.equal(RATE_LIMIT_POLICIES.conversation_manage.maxRequests, 60);
  assert.equal(RATE_LIMIT_POLICIES.conversation_send.maxRequests, 120);
});

test("Allows requests within the AI agent limit", async () => {
  const user = createUser(`buyer-agent-${Date.now()}`);

  const result = await consumeRateLimit(user, "ai_agent_request");

  assert.equal(result.allowed, true);
  assert.equal(result.remaining, 29);
  assert.equal(typeof result.resetAt, "number");
});

test("Blocks requests after the AI agent limit is reached", async () => {
  const user = createUser(`buyer-limit-${Date.now()}`);

  for (let i = 0; i < 30; i++) {
    await consumeRateLimit(user, "ai_agent_request");
  }

  await assert.rejects(
      consumeRateLimit(user, "ai_agent_request"),
      (error) => {
        assert.equal(error.code, "resource-exhausted");
        assert.ok(error.details.retryAfterMs > 0);
        return true;
      },
  );
});

test("Applies the supplier call limit", async () => {
  const user = createUser(`supplier-call-${Date.now()}`, "supplier");

  for (let i = 0; i < 5; i++) {
    await consumeRateLimit(user, "supplier_call");
  }

  await assert.rejects(
      consumeRateLimit(user, "supplier_call"),
      (error) => error.code === "resource-exhausted",
  );
});

test("Rejects an unknown rate-limit action", async () => {
  const user = createUser(`unknown-action-${Date.now()}`);

  await assert.rejects(
      consumeRateLimit(user, "admin_override"),
      (error) => error.code === "invalid-argument",
  );
});

test("Rejects a missing user context", async () => {
  await assert.rejects(
      consumeRateLimit(null, "ai_agent_request"),
      (error) => error.code === "permission-denied",
  );
});

test("Rejects a mismatched tenant identity", async () => {
  const user = {
    uid: `buyer-tenant-${Date.now()}`,
    tenantId: "another-user",
    role: "buyer",
  };

  await assert.rejects(
      consumeRateLimit(user, "ai_agent_request"),
      (error) => error.code === "permission-denied",
  );
});

test("Rejects an unsupported account role", async () => {
  const user = createUser(`admin-user-${Date.now()}`, "admin");

  await assert.rejects(
      consumeRateLimit(user, "ai_agent_request"),
      (error) => error.code === "permission-denied",
  );
});


test(
    "Registration rate limit allows five attempts per hour",
    async () => {
      const user = createUser(`registration-${Date.now()}`, "registration");

      assert.equal(
          RATE_LIMIT_POLICIES.registration_create.maxRequests,
          5,
      );

      for (let i = 0; i < 5; i++) {
        const result = await consumeRateLimit(user, "registration_create");
        assert.equal(result.allowed, true);
      }

      await assert.rejects(
          consumeRateLimit(user, "registration_create"),
          (error) => {
            assert.equal(error.code, "resource-exhausted");
            assert.ok(error.details.retryAfterMs > 0);
            return true;
          },
      );
    });

test(
    "Registration context cannot access buyer or supplier operations",
    async () => {
      const uid = `registration-role-${Date.now()}`;
      const user = createUser(uid, "registration");

      await assert.rejects(
          consumeRateLimit(user, "ai_agent_request"),
          (error) => error.code === "permission-denied",
      );
    });

test("Buyer context cannot use the registration rate limit", async () => {
  const user = createUser(`buyer-registration-${Date.now()}`, "buyer");

  await assert.rejects(
      consumeRateLimit(user, "registration_create"),
      (error) => error.code === "permission-denied",
  );
});
