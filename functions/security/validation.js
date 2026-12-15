const {HttpsError} = require("firebase-functions/v2/https");

/**
 * Rejects invalid request objects and unexpected fields.
 * @param {object} data Request data.
 * @param {string[]} allowedFields Allowed field names.
 * @return {void}
 */
function validateObject(data, allowedFields) {
  if (
    !data ||
    typeof data !== "object" ||
    Array.isArray(data) ||
    Object.getPrototypeOf(data) !== Object.prototype
  ) {
    throw new HttpsError("invalid-argument", "Invalid request object.");
  }

  if (
    Object.keys(data).some((key) => !allowedFields.includes(key))
  ) {
    throw new HttpsError(
        "invalid-argument",
        "Request contains unsupported fields.",
    );
  }
}

/**
 * Validates a required string.
 * @param {unknown} value Input value.
 * @param {string} field Field name.
 * @param {number} maxLength Maximum allowed length.
 * @return {string} Validated string.
 */
function requiredString(value, field, maxLength = 200) {
  if (
    typeof value !== "string" ||
    value.trim().length === 0 ||
    value.length > maxLength
  ) {
    throw new HttpsError(
        "invalid-argument",
        `Invalid ${field}.`,
    );
  }

  return value.trim();
}

/**
 * Validates an optional string.
 * @param {unknown} value Input value.
 * @param {string} field Field name.
 * @param {number} maxLength Maximum allowed length.
 * @return {string|null} Validated string or null.
 */
function optionalString(value, field, maxLength = 200) {
  if (value === undefined || value === null || value === "") {
    return null;
  }

  return requiredString(value, field, maxLength);
}

/**
 * Validates an email address.
 * @param {unknown} value Email input.
 * @return {string} Normalized email.
 */
function validateEmail(value) {
  const email = requiredString(value, "email", 254).toLowerCase();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HttpsError("invalid-argument", "Invalid email address.");
  }

  return email;
}

/**
 * Validates an international phone number.
 * @param {unknown} value Phone input.
 * @return {string} Validated phone number.
 */
function validatePhone(value) {
  const phone = requiredString(value, "phone", 16);

  if (!/^\+[1-9]\d{7,14}$/.test(phone)) {
    throw new HttpsError(
        "invalid-argument",
        "Phone must use international format, such as +919876543210.",
    );
  }

  return phone;
}

/**
 * Validates a value against an allowlist.
 * @param {unknown} value Input value.
 * @param {string[]} allowedValues Allowed values.
 * @param {string} field Field name.
 * @return {string} Validated value.
 */
function validateEnum(value, allowedValues, field) {
  if (
    typeof value !== "string" ||
    !allowedValues.includes(value)
  ) {
    throw new HttpsError(
        "invalid-argument",
        `Invalid ${field}.`,
    );
  }

  return value;
}

/**
 * Validates an array and its individual string items.
 * @param {unknown} value Input array.
 * @param {string} field Field name.
 * @param {number} maxItems Maximum number of items.
 * @param {number} maxItemLength Maximum item length.
 * @return {string[]} Validated array.
 */
function validateStringArray(
    value,
    field,
    maxItems = 20,
    maxItemLength = 100,
) {
  if (!Array.isArray(value) || value.length > maxItems) {
    throw new HttpsError(
        "invalid-argument",
        `Invalid ${field}.`,
    );
  }

  return value.map((item) =>
    requiredString(item, field, maxItemLength),
  );
}

/**
 * Validates approximate serialized request size.
 * @param {object} data Request data.
 * @param {number} maxBytes Maximum serialized size.
 * @return {void}
 */
function validateRequestSize(data, maxBytes = 100000) {
  let serialized;

  try {
    serialized = JSON.stringify(data);
  } catch (error) {
    throw new HttpsError(
        "invalid-argument",
        "Request cannot be serialized.",
    );
  }

  if (Buffer.byteLength(serialized, "utf8") > maxBytes) {
    throw new HttpsError(
        "resource-exhausted",
        "Request payload is too large.",
    );
  }
}

module.exports = {
  validateObject,
  requiredString,
  optionalString,
  validateEmail,
  validatePhone,
  validateEnum,
  validateStringArray,
  validateRequestSize,
};
