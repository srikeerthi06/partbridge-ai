const test = require("node:test");
const assert = require("node:assert/strict");

const {
  validateObject,
  requiredString,
  optionalString,
  validateEmail,
  validatePhone,
  validateEnum,
  validateStringArray,
  validateRequestSize,
} = require("./validation");

test("Accepts a valid request object", () => {
  assert.doesNotThrow(() => validateObject(
      {name: "Test"},
      ["name"],
  ));
});

test("Rejects unexpected request fields", () => {
  assert.throws(
      () => validateObject(
          {name: "Test", admin: true},
          ["name"],
      ),
      {code: "invalid-argument"},
  );
});

test("Rejects arrays as request objects", () => {
  assert.throws(
      () => validateObject([], []),
      {code: "invalid-argument"},
  );
});

test("Accepts valid required strings", () => {
  assert.equal(requiredString("  PARTBRIDGE  ", "name"), "PARTBRIDGE");
});

test("Rejects empty required strings", () => {
  assert.throws(
      () => requiredString(" ", "name"),
      {code: "invalid-argument"},
  );
});

test("Rejects oversized strings", () => {
  assert.throws(
      () => requiredString("A".repeat(201), "name", 200),
      {code: "invalid-argument"},
  );
});

test("Accepts missing optional strings", () => {
  assert.equal(optionalString(undefined, "description"), null);
});

test("Normalizes valid email addresses", () => {
  assert.equal(validateEmail("TEST@example.com"), "test@example.com");
});

test("Rejects invalid email addresses", () => {
  assert.throws(
      () => validateEmail("invalid-email"),
      {code: "invalid-argument"},
  );
});

test("Accepts valid international phone numbers", () => {
  assert.equal(validatePhone("+919876543210"), "+919876543210");
});

test("Rejects invalid phone numbers", () => {
  assert.throws(
      () => validatePhone("9876543210"),
      {code: "invalid-argument"},
  );
});

test("Accepts allowlisted enum values", () => {
  assert.equal(
      validateEnum("buyer", ["buyer", "supplier"], "role"),
      "buyer",
  );
});

test("Rejects unapproved enum values", () => {
  assert.throws(
      () => validateEnum("admin", ["buyer", "supplier"], "role"),
      {code: "invalid-argument"},
  );
});

test("Accepts valid string arrays", () => {
  assert.deepEqual(
      validateStringArray(["Bearings", "Gears"], "categories"),
      ["Bearings", "Gears"],
  );
});

test("Rejects oversized arrays", () => {
  assert.throws(
      () => validateStringArray(
          Array(21).fill("item"),
          "categories",
      ),
      {code: "invalid-argument"},
  );
});

test("Rejects oversized request payloads", () => {
  assert.throws(
      () => validateRequestSize({data: "A".repeat(1000)}, 100),
      {code: "resource-exhausted"},
  );
});

test("Accepts requests within the size limit", () => {
  assert.doesNotThrow(() => validateRequestSize({name: "Test"}, 100));
});
