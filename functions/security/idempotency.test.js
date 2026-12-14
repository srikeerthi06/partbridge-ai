const test = require("node:test");
const assert = require("node:assert/strict");
const {initializeApp, getApps} = require("firebase-admin/app");
const {
  reserveIdempotency,
  completeIdempotency,
  releaseIdempotency,
  IDEMPOTENCY_ACTIONS,
} = require("./idempotency");

if (getApps().length === 0) {
  initializeApp({projectId: "demo-partbridge-ai"});
}

/**
 * Creates a test user with an isolated tenant.
 * @param {string} uid User ID.
 * @param {string} [role=buyer] User role.
 * @return {Object} Test user context.
 */
function createUser(uid = `buyer-${crypto.randomUUID()}`) {
  return {uid, tenantId: uid, role: "buyer"};
}

const crypto = require("node:crypto");

test("Exposes only approved idempotency actions", () => {
  assert.ok(IDEMPOTENCY_ACTIONS.includes("enquiry_create"));
  assert.ok(!IDEMPOTENCY_ACTIONS.includes("admin_override"));
});

test("Reserves a new operation", async () => {
  const user = createUser();
  const key = crypto.randomUUID();

  const result = await reserveIdempotency(
      user,
      "enquiry_create",
      key,
      {part: "bearing-123", quantity: 5},
  );

  assert.equal(result.status, "acquired");
  assert.equal(typeof result.ownerToken, "string");
});

test("Returns the completed result for a repeated request", async () => {
  const user = createUser();
  const key = crypto.randomUUID();
  const request = {part: "bearing-456", quantity: 2};

  const reservation = await reserveIdempotency(
      user, "enquiry_create", key, request,
  );

  await completeIdempotency(
      user,
      "enquiry_create",
      key,
      reservation.ownerToken,
      {enquiryId: "test-enquiry-1"},
  );

  const replay = await reserveIdempotency(
      user, "enquiry_create", key, request,
  );

  assert.equal(replay.status, "replay");
  assert.equal(replay.result.enquiryId, "test-enquiry-1");
});

test("Blocks reuse of a key with different request data", async () => {
  const user = createUser();
  const key = crypto.randomUUID();

  await reserveIdempotency(
      user,
      "enquiry_create",
      key,
      {part: "bearing-123"},
  );

  await assert.rejects(
      reserveIdempotency(
          user,
          "enquiry_create",
          key,
          {part: "bearing-999"},
      ),
      (error) => error.code === "already-exists",
  );
});

test("Identifies a request that is already processing", async () => {
  const user = createUser();
  const key = crypto.randomUUID();
  const request = {part: "motor-123"};

  await reserveIdempotency(user, "enquiry_create", key, request);

  const second = await reserveIdempotency(
      user, "enquiry_create", key, request,
  );

  assert.equal(second.status, "in_progress");
});

test("Rejects completion with an incorrect owner token", async () => {
  const user = createUser();
  const key = crypto.randomUUID();

  await reserveIdempotency(
      user, "enquiry_create", key, {part: "motor-456"},
  );

  await assert.rejects(
      completeIdempotency(
          user,
          "enquiry_create",
          key,
          crypto.randomUUID(),
          {enquiryId: "test"},
      ),
      (error) => error.code === "permission-denied",
  );
});

test("Allows a confirmed pre-execution reservation release", async () => {
  const user = createUser();
  const key = crypto.randomUUID();
  const request = {part: "pump-123"};

  const reservation = await reserveIdempotency(
      user, "enquiry_create", key, request,
  );

  const released = await releaseIdempotency(
      user,
      "enquiry_create",
      key,
      reservation.ownerToken,
  );

  assert.equal(released.status, "released");

  const retry = await reserveIdempotency(
      user, "enquiry_create", key, request,
  );

  assert.equal(retry.status, "acquired");
});

test("Rejects an unknown action", async () => {
  await assert.rejects(
      reserveIdempotency(
          createUser(),
          "admin_override",
          crypto.randomUUID(),
          {test: true},
      ),
      (error) => error.code === "invalid-argument",
  );
});

test("Rejects a mismatched tenant identity", async () => {
  const user = createUser();
  user.tenantId = "another-tenant";

  await assert.rejects(
      reserveIdempotency(
          user,
          "enquiry_create",
          crypto.randomUUID(),
          {test: true},
      ),
      (error) => error.code === "permission-denied",
  );
});

