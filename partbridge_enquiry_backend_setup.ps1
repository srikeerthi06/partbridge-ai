$ErrorActionPreference = "Stop"

$index = @'
const {onCall, HttpsError} = require("firebase-functions/v2/https");
const {initializeApp} = require("firebase-admin/app");
const {getFirestore, FieldValue, Timestamp} = require("firebase-admin/firestore");
const {getStorage} = require("firebase-admin/storage");
const {
  validateObject,
  requiredString,
  validateRequestSize,
} = require("./security/validation");
const {consumeRateLimit} = require("./security/rateLimit");
const {requirePermission} = require("./security/rbac");
const {getTenantCollection} = require("./security/tenant");
const {
  reserveIdempotency,
  completeIdempotency,
  releaseIdempotency,
} = require("./security/idempotency");

initializeApp();

const db = getFirestore();
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MIME_TO_EXTENSION = Object.freeze({
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
});

/**
 * Validates image bytes against the declared image type.
 * @param {Buffer} bytes Uploaded image bytes.
 * @param {string} contentType Declared content type.
 * @return {boolean} Whether the file signature is valid.
 */
function hasValidImageSignature(bytes, contentType) {
  if (contentType === "image/jpeg") {
    return bytes.length >= 3 &&
      bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }

  if (contentType === "image/png") {
    return bytes.length >= 8 &&
      bytes.subarray(0, 8).equals(
          Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      );
  }

  if (contentType === "image/webp") {
    return bytes.length >= 12 &&
      bytes.toString("ascii", 0, 4) === "RIFF" &&
      bytes.toString("ascii", 8, 12) === "WEBP";
  }

  return false;
}

/**
 * Returns a safe public response for a submitted enquiry.
 * @param {string} enquiryId Enquiry ID.
 * @return {object} Safe response.
 */
function submittedResponse(enquiryId) {
  return {
    success: true,
    enquiryId,
    status: "submitted",
    message: "Your enquiry and photo were submitted successfully.",
  };
}

exports.requestAccountRegistration = onCall(
    {region: "asia-south1", maxInstances: 10},
    async (request) => {
      if (!request.auth || !request.auth.uid) {
        throw new HttpsError("unauthenticated", "Please sign in before registering.");
      }

      const uid = request.auth.uid;
      const email = requiredString(request.auth.token.email, "email", 254).toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new HttpsError("invalid-argument", "Invalid email address.");
      }

      const data = request.data;
      validateRequestSize(data, 10000);
      await consumeRateLimit({uid, tenantId: uid, role: "registration"}, "registration_create");

      validateObject(data, [
        "role", "name", "companyName", "phone", "industry", "location", "productCategories",
      ]);

      const role = data.role;
      if (!["buyer", "supplier"].includes(role)) {
        throw new HttpsError("invalid-argument", "Invalid role.");
      }

      const name = requiredString(data.name, "name", 150);
      const companyName = requiredString(data.companyName, "companyName", 150);
      const phone = requiredString(data.phone, "phone", 30);
      const industry = requiredString(data.industry, "industry", 150);
      const location = requiredString(data.location, "location", 150);

      let productCategories = [];
      if (role === "supplier") {
        if (!Array.isArray(data.productCategories) || data.productCategories.length > 20) {
          throw new HttpsError("invalid-argument", "Invalid product categories.");
        }
        productCategories = [...new Set(data.productCategories.map(
            (item) => requiredString(item, "productCategories", 80),
        ))];
      } else if (data.productCategories !== undefined &&
          (!Array.isArray(data.productCategories) || data.productCategories.length !== 0)) {
        throw new HttpsError("invalid-argument", "Buyers cannot submit supplier product categories.");
      }

      const profileRef = db.collection("users").doc(uid);
      try {
        await db.runTransaction(async (transaction) => {
          const existingProfile = await transaction.get(profileRef);
          if (existingProfile.exists) {
            throw new HttpsError("already-exists", "An account profile already exists.");
          }
          transaction.create(profileRef, {
            uid, role, name, companyName, email, phone, industry, location,
            productCategories,
            status: "active",
            emailVerified: request.auth.token.email_verified === true,
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });
        });
        return {
          success: true,
          status: "active",
          message: "Registration successful. Your account is active.",
        };
      } catch (error) {
        if (error instanceof HttpsError) throw error;
        console.error("Account registration failed:", error);
        throw new HttpsError("internal", "Unable to submit registration. Please try again.");
      }
    },
);

exports.createBuyerEnquiryUploadSession = onCall(
    {region: "asia-south1", maxInstances: 10, enforceAppCheck: false},
    async (request) => {
      const user = await requirePermission(request, "enquiries:create");
      if (user.role !== "buyer") {
        throw new HttpsError("permission-denied", "Only buyers can create enquiries.");
      }

      const data = request.data;
      validateRequestSize(data, 12000);
      validateObject(data, ["idempotencyKey", "modelNumber", "description", "contentType"]);

      const idempotencyKey = requiredString(data.idempotencyKey, "idempotencyKey", 128);
      const modelNumber = requiredString(data.modelNumber, "modelNumber", 100).toUpperCase();
      const description = requiredString(data.description, "description", 3000);
      const contentType = requiredString(data.contentType, "contentType", 40);

      if (!Object.prototype.hasOwnProperty.call(MIME_TO_EXTENSION, contentType)) {
        throw new HttpsError("invalid-argument", "Only JPEG, PNG and WEBP images are accepted.");
      }

      const requestData = {modelNumber, description, contentType};
      const crypto = require("node:crypto");
      const enquiryId = crypto.createHash("sha256")
          .update(`${user.uid}:${idempotencyKey}`)
          .digest("hex").slice(0, 32);
      const enquiryRef = getTenantCollection(user, "enquiries").doc(enquiryId);
      const uploadFileName = `photo.${MIME_TO_EXTENSION[contentType]}`;
      const uploadPath = `tenants/${user.uid}/enquiry_uploads/${enquiryId}/${uploadFileName}`;

      // Recover a session created before a previous response was interrupted.
      const existing = await enquiryRef.get();
      if (existing.exists) {
        const saved = existing.data();
        if (saved.buyerUid !== user.uid ||
            saved.modelNumber !== modelNumber ||
            saved.description !== description ||
            saved.contentType !== contentType) {
          throw new HttpsError("already-exists", "This request key belongs to a different enquiry.");
        }
        if (saved.status === "submitted") return submittedResponse(enquiryId);
        if (saved.status === "awaiting_upload") {
          return {success: true, enquiryId, status: saved.status, uploadPath, contentType};
        }
        throw new HttpsError("failed-precondition", "This enquiry session cannot be reused.");
      }

      const reservation = await reserveIdempotency(user, "enquiry_create", idempotencyKey, requestData);
      if (reservation.status === "replay") return reservation.result;
      if (reservation.status !== "acquired") {
        throw new HttpsError("aborted", "This request is already being processed. Please retry shortly.");
      }

      let created = false;
      try {
        await consumeRateLimit(user, "enquiry_create");
        await enquiryRef.create({
          enquiryId,
          tenantId: user.tenantId,
          buyerUid: user.uid,
          status: "awaiting_upload",
          modelNumber,
          description,
          contentType,
          uploadFileName,
          uploadPath,
          createdAt: FieldValue.serverTimestamp(),
          expiresAt: Timestamp.fromMillis(Date.now() + 30 * 60 * 1000),
        });
        created = true;

        const result = {success: true, enquiryId, status: "awaiting_upload", uploadPath, contentType};
        await completeIdempotency(user, "enquiry_create", idempotencyKey, reservation.ownerToken, result);
        return result;
      } catch (error) {
        if (!created) {
          await releaseIdempotency(user, "enquiry_create", idempotencyKey, reservation.ownerToken)
              .catch((releaseError) => console.error("Idempotency release failed:", releaseError));
        }
        if (error instanceof HttpsError) throw error;
        console.error("Enquiry upload session creation failed:", error);
        throw new HttpsError("internal", "Unable to create an enquiry upload session.");
      }
    },
);

exports.finalizeBuyerEnquiry = onCall(
    {region: "asia-south1", maxInstances: 10, enforceAppCheck: false},
    async (request) => {
      const user = await requirePermission(request, "enquiries:create");
      if (user.role !== "buyer") {
        throw new HttpsError("permission-denied", "Only buyers can submit enquiries.");
      }

      const data = request.data;
      validateRequestSize(data, 4000);
      validateObject(data, ["idempotencyKey", "enquiryId"]);
      const idempotencyKey = requiredString(data.idempotencyKey, "idempotencyKey", 128);
      const enquiryId = requiredString(data.enquiryId, "enquiryId", 64);
      if (!/^[a-f0-9]{32}$/.test(enquiryId)) {
        throw new HttpsError("invalid-argument", "Invalid enquiry ID.");
      }

      const collection = getTenantCollection(user, "enquiries");
      const enquiryRef = collection.doc(enquiryId);
      const current = await enquiryRef.get();
      if (!current.exists || current.data().buyerUid !== user.uid) {
        throw new HttpsError("not-found", "Enquiry upload session was not found.");
      }
      if (current.data().status === "submitted") return submittedResponse(enquiryId);
      if (current.data().status !== "awaiting_upload") {
        throw new HttpsError("failed-precondition", "This enquiry is not awaiting an upload.");
      }
      if (current.data().expiresAt.toMillis() <= Date.now()) {
        throw new HttpsError("deadline-exceeded", "Upload session expired. Please start a new enquiry.");
      }

      const reservationData = {operation: "finalize", enquiryId};
      const reservation = await reserveIdempotency(
          user, "enquiry_create", idempotencyKey, reservationData,
      );
      if (reservation.status === "replay") return reservation.result;
      if (reservation.status !== "acquired") {
        throw new HttpsError("aborted", "This submission is already processing. Please retry shortly.");
      }

      let finalized = false;
      try {
        await consumeRateLimit(user, "enquiry_create");

        const uploadPath = current.data().uploadPath;
        const file = getStorage().bucket().file(uploadPath);
        const [metadata] = await file.getMetadata();
        const size = Number(metadata.size);
        if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_IMAGE_BYTES) {
          throw new HttpsError("invalid-argument", "Image must be between 1 byte and 10 MB.");
        }
        if (metadata.contentType !== current.data().contentType) {
          throw new HttpsError("invalid-argument", "Uploaded image type does not match the session.");
        }
        if (!metadata.metadata ||
            metadata.metadata.ownerUid !== user.uid ||
            metadata.metadata.enquiryId !== enquiryId) {
          throw new HttpsError("permission-denied", "Uploaded image ownership metadata is invalid.");
        }

        const [bytes] = await file.download();
        if (bytes.length !== size || !hasValidImageSignature(bytes, current.data().contentType)) {
          throw new HttpsError("invalid-argument", "The uploaded file is not a valid supported image.");
        }

        await db.runTransaction(async (transaction) => {
          const latest = await transaction.get(enquiryRef);
          if (!latest.exists || latest.data().buyerUid !== user.uid) {
            throw new HttpsError("not-found", "Enquiry not found.");
          }
          if (latest.data().status === "submitted") return;
          if (latest.data().status !== "awaiting_upload") {
            throw new HttpsError("failed-precondition", "Enquiry is not awaiting upload.");
          }

          transaction.update(enquiryRef, {
            status: "submitted",
            photo: {
              storagePath: uploadPath,
              contentType: current.data().contentType,
              sizeBytes: size,
              verified: true,
            },
            submittedAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });

          const auditRef = getTenantCollection(user, "audit_logs").doc();
          transaction.create(auditRef, {
            actorUid: user.uid,
            actorRole: user.role,
            tenantId: user.tenantId,
            action: "enquiry.created",
            resourceType: "enquiry",
            resourceId: enquiryId,
            outcome: "success",
            createdAt: FieldValue.serverTimestamp(),
          });
        });
        finalized = true;

        const result = submittedResponse(enquiryId);
        await completeIdempotency(
            user, "enquiry_create", idempotencyKey, reservation.ownerToken, result,
        );
        return result;
      } catch (error) {
        if (!finalized) {
          await releaseIdempotency(user, "enquiry_create", idempotencyKey, reservation.ownerToken)
              .catch((releaseError) => console.error("Idempotency release failed:", releaseError));
        }
        if (error instanceof HttpsError) throw error;
        if (error.code === 404 || error.code === "storage/object-not-found") {
          throw new HttpsError("failed-precondition", "Upload the enquiry photo before submitting.");
        }
        console.error("Enquiry finalization failed:", error);
        throw new HttpsError("internal", "Unable to verify and submit this enquiry.");
      }
    },
);
'@

$storageRules = @'
rules_version = '2';

service firebase.storage {
  match /b/{bucket}/o {
    match /tenants/{uid}/enquiry_uploads/{enquiryId}/{fileName} {
      function activeBuyer() {
        return request.auth != null
          && request.auth.uid == uid
          && firestore.get(
            /databases/(default)/documents/users/$(uid)
          ).data.status == 'active'
          && firestore.get(
            /databases/(default)/documents/users/$(uid)
          ).data.role == 'buyer';
      }

      function validPendingSession() {
        let session = firestore.get(
          /databases/(default)/documents/tenants/$(uid)/enquiries/$(enquiryId)
        ).data;
        return session.buyerUid == uid
          && session.status == 'awaiting_upload'
          && request.time < session.expiresAt
          && session.uploadFileName == fileName
          && session.uploadPath == 'tenants/' + uid + '/enquiry_uploads/' + enquiryId + '/' + fileName
          && session.contentType == request.resource.contentType;
      }

      function validImage() {
        return request.resource.size > 0
          && request.resource.size <= 10 * 1024 * 1024
          && request.resource.contentType.matches('image/(jpeg|png|webp)')
          && request.resource.metadata.ownerUid == uid
          && request.resource.metadata.enquiryId == enquiryId;
      }

      allow create: if activeBuyer() && validPendingSession() && validImage();
      allow read, update, delete: if false;
    }

    match /{allPaths=**} {
      allow read, write: if false;
    }
  }
}
'@

$indexPath = Join-Path (Get-Location) "functions/index.js"
$rulesPath = Join-Path (Get-Location) "storage.rules"
if (-not (Test-Path "functions/security/idempotency.js")) {
  throw "Missing functions/security/idempotency.js. Run this script from the PARTBRIDGE AI project root."
}
if (-not (Test-Path "functions/security/rbac.js")) {
  throw "Missing functions/security/rbac.js. Run this script from the PARTBRIDGE AI project root."
}

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($indexPath, $index, $utf8NoBom)
[System.IO.File]::WriteAllText($rulesPath, $storageRules, $utf8NoBom)

Write-Host "Updated functions/index.js and storage.rules (UTF-8 without BOM)." -ForegroundColor Green
Write-Host "Next run: npm --prefix functions run lint" -ForegroundColor Cyan
