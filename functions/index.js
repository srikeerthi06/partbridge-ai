const {onCall, HttpsError} = require("firebase-functions/v2/https");
const {initializeApp} = require("firebase-admin/app");
// eslint-disable-next-line max-len
const {getFirestore, FieldValue, Timestamp} = require("firebase-admin/firestore");
const {getStorage} = require("firebase-admin/storage");
const {hasValidImageContent} = require("./security/imageValidation");
const {
  validateObject,
  requiredString,
  optionalString,
  validateEmail,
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
 * Returns a safe public response for a submitted enquiry.
 * @param {string} enquiryId Enquiry ID.
 * @return {object} Safe response.
 */
function submittedResponse(enquiryId) {
  return {
    success: true,
    enquiryId,
    status: "submitted",
    message: "Your enquiry was submitted successfully.",
  };
}

exports.requestAccountRegistration = onCall(
    {region: "asia-south1", maxInstances: 10},
    async (request) => {
      if (!request.auth || !request.auth.uid) {
        // eslint-disable-next-line max-len
        throw new HttpsError("unauthenticated", "Please sign in before registering.");
      }

      const uid = request.auth.uid;
      const email = validateEmail(request.auth.token.email);

      const data = request.data;
      validateRequestSize(data, 10000);
      // eslint-disable-next-line max-len
      await consumeRateLimit({uid, tenantId: uid, role: "registration"}, "registration_create");

      validateObject(data, [
        // eslint-disable-next-line max-len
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
        // eslint-disable-next-line max-len
        if (!Array.isArray(data.productCategories) || data.productCategories.length > 20) {
          // eslint-disable-next-line max-len
          throw new HttpsError("invalid-argument", "Invalid product categories.");
        }
        productCategories = [...new Set(data.productCategories.map(
            (item) => requiredString(item, "productCategories", 80),
        ))];
      } else if (data.productCategories !== undefined &&
          // eslint-disable-next-line max-len
          (!Array.isArray(data.productCategories) || data.productCategories.length !== 0)) {
        // eslint-disable-next-line max-len
        throw new HttpsError("invalid-argument", "Buyers cannot submit supplier product categories.");
      }

      const profileRef = db.collection("users").doc(uid);
      try {
        await db.runTransaction(async (transaction) => {
          const existingProfile = await transaction.get(profileRef);
          if (existingProfile.exists) {
            // eslint-disable-next-line max-len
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
        // eslint-disable-next-line max-len
        throw new HttpsError("internal", "Unable to submit registration. Please try again.");
      }
    },
);

exports.createBuyerEnquiryUploadSession = onCall(
    {region: "asia-south1", maxInstances: 10, enforceAppCheck: false},
    async (request) => {
      const user = await requirePermission(request, "enquiries:create");

      if (user.role !== "buyer") {
        throw new HttpsError(
            "permission-denied",
            "Only buyers can create enquiries.",
        );
      }

      const data = request.data;
      validateRequestSize(data, 12000);
      validateObject(data, [
        "idempotencyKey",
        "modelNumber",
        "description",
        "contentType",
      ]);

      const idempotencyKey = requiredString(
          data.idempotencyKey, "idempotencyKey", 128,
      );
      const modelNumber = requiredString(
          data.modelNumber, "modelNumber", 100,
      ).toUpperCase();
      const description = requiredString(
          data.description, "description", 3000,
      );
      const contentType = optionalString(
          data.contentType, "contentType", 40,
      );

      if (
        contentType !== null &&
        !Object.prototype.hasOwnProperty.call(
            MIME_TO_EXTENSION, contentType,
        )
      ) {
        throw new HttpsError(
            "invalid-argument",
            "Only JPEG, PNG and WEBP images are accepted.",
        );
      }

      const requestData = {modelNumber, description, contentType};
      const crypto = require("node:crypto");
      const enquiryId = crypto.createHash("sha256")
          .update(`${user.uid}:${idempotencyKey}`)
          .digest("hex").slice(0, 32);

      const enquiryRef = getTenantCollection(user, "enquiries")
          .doc(enquiryId);

      const hasPhoto = contentType !== null;
      const uploadFileName = hasPhoto ?
        `photo.${MIME_TO_EXTENSION[contentType]}` : null;
      const uploadPath = hasPhoto ?
        `tenants/${user.uid}/enquiry_uploads/${enquiryId}/${uploadFileName}` :
        null;

      const existing = await enquiryRef.get();

      if (existing.exists) {
        const saved = existing.data();

        if (
          saved.buyerUid !== user.uid ||
          saved.modelNumber !== modelNumber ||
          saved.description !== description ||
          (saved.contentType || null) !== contentType
        ) {
          throw new HttpsError(
              "already-exists",
              "This request key belongs to a different enquiry.",
          );
        }

        if (saved.status === "submitted") {
          return submittedResponse(enquiryId);
        }

        if (hasPhoto && saved.status === "awaiting_upload") {
          return {
            success: true,
            enquiryId,
            status: "awaiting_upload",
            uploadPath,
            contentType,
          };
        }

        throw new HttpsError(
            "failed-precondition",
            "This enquiry session cannot be reused.",
        );
      }

      const reservation = await reserveIdempotency(
          user, "enquiry_create", idempotencyKey, requestData,
      );

      if (reservation.status === "replay") return reservation.result;

      if (reservation.status !== "acquired") {
        throw new HttpsError(
            "aborted",
            "This request is already being processed. Please retry shortly.",
        );
      }

      let created = false;

      try {
        await consumeRateLimit(user, "enquiry_create");

        if (!hasPhoto) {
          await db.runTransaction(async (transaction) => {
            const latest = await transaction.get(enquiryRef);

            if (latest.exists) {
              throw new HttpsError(
                  "already-exists",
                  "This enquiry already exists.",
              );
            }

            transaction.create(enquiryRef, {
              enquiryId,
              tenantId: user.tenantId,
              buyerUid: user.uid,
              status: "submitted",
              modelNumber,
              description,
              createdAt: FieldValue.serverTimestamp(),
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

          created = true;
          const result = submittedResponse(enquiryId);

          await completeIdempotency(
              user, "enquiry_create", idempotencyKey,
              reservation.ownerToken, result,
          );

          return result;
        }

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

        const result = {
          success: true,
          enquiryId,
          status: "awaiting_upload",
          uploadPath,
          contentType,
        };

        await completeIdempotency(
            user, "enquiry_create", idempotencyKey,
            reservation.ownerToken, result,
        );

        return result;
      } catch (error) {
        if (!created) {
          await releaseIdempotency(
              user, "enquiry_create", idempotencyKey,
              reservation.ownerToken,
          ).catch((releaseError) => {
            console.error("Idempotency release failed:", releaseError);
          });
        }

        if (error instanceof HttpsError) throw error;

        console.error("Enquiry creation failed:", error);
        throw new HttpsError(
            "internal",
            "Unable to create your enquiry.",
        );
      }
    },
);

exports.finalizeBuyerEnquiry = onCall(
    {region: "asia-south1", maxInstances: 10, enforceAppCheck: false},
    async (request) => {
      const user = await requirePermission(request, "enquiries:create");
      if (user.role !== "buyer") {
        // eslint-disable-next-line max-len
        throw new HttpsError("permission-denied", "Only buyers can submit enquiries.");
      }

      const data = request.data;
      validateRequestSize(data, 4000);
      validateObject(data, ["idempotencyKey", "enquiryId"]);
      // eslint-disable-next-line max-len
      const idempotencyKey = requiredString(data.idempotencyKey, "idempotencyKey", 128);
      const enquiryId = requiredString(data.enquiryId, "enquiryId", 64);
      if (!/^[a-f0-9]{32}$/.test(enquiryId)) {
        throw new HttpsError("invalid-argument", "Invalid enquiry ID.");
      }

      const collection = getTenantCollection(user, "enquiries");
      const enquiryRef = collection.doc(enquiryId);
      const current = await enquiryRef.get();
      if (!current.exists || current.data().buyerUid !== user.uid) {
        // eslint-disable-next-line max-len
        throw new HttpsError("not-found", "Enquiry upload session was not found.");
      }
      // eslint-disable-next-line max-len
      if (current.data().status === "submitted") return submittedResponse(enquiryId);
      if (current.data().status !== "awaiting_upload") {
        // eslint-disable-next-line max-len
        throw new HttpsError("failed-precondition", "This enquiry is not awaiting an upload.");
      }
      if (current.data().expiresAt.toMillis() <= Date.now()) {
        // eslint-disable-next-line max-len
        throw new HttpsError("deadline-exceeded", "Upload session expired. Please start a new enquiry.");
      }

      const reservationData = {operation: "finalize", enquiryId};
      const reservation = await reserveIdempotency(
          user, "enquiry_create", idempotencyKey, reservationData,
      );
      if (reservation.status === "replay") return reservation.result;
      if (reservation.status !== "acquired") {
        // eslint-disable-next-line max-len
        throw new HttpsError("aborted", "This submission is already processing. Please retry shortly.");
      }

      let finalized = false;
      try {
        await consumeRateLimit(user, "enquiry_create");

        const uploadPath = current.data().uploadPath;
        const file = getStorage().bucket().file(uploadPath);
        const [metadata] = await file.getMetadata();
        const size = Number(metadata.size);
        // eslint-disable-next-line max-len
        if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_IMAGE_BYTES) {
          // eslint-disable-next-line max-len
          throw new HttpsError("invalid-argument", "Image must be between 1 byte and 10 MB.");
        }
        if (metadata.contentType !== current.data().contentType) {
          // eslint-disable-next-line max-len
          throw new HttpsError("invalid-argument", "Uploaded image type does not match the session.");
        }
        if (!metadata.metadata ||
            metadata.metadata.ownerUid !== user.uid ||
            metadata.metadata.enquiryId !== enquiryId) {
          // eslint-disable-next-line max-len
          throw new HttpsError("permission-denied", "Uploaded image ownership metadata is invalid.");
        }

        const [bytes] = await file.download();
        // eslint-disable-next-line max-len
        if (bytes.length !== size || !await hasValidImageContent(bytes, current.data().contentType)) {
          // eslint-disable-next-line max-len
          throw new HttpsError("invalid-argument", "The uploaded file is not a valid supported image.");
        }

        await db.runTransaction(async (transaction) => {
          const latest = await transaction.get(enquiryRef);
          if (!latest.exists || latest.data().buyerUid !== user.uid) {
            throw new HttpsError("not-found", "Enquiry not found.");
          }
          if (latest.data().status === "submitted") return;
          if (latest.data().status !== "awaiting_upload") {
            // eslint-disable-next-line max-len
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
            // eslint-disable-next-line max-len
            user, "enquiry_create", idempotencyKey, reservation.ownerToken, result,
        );
        return result;
      } catch (error) {
        if (!finalized) {
          // eslint-disable-next-line max-len
          await releaseIdempotency(user, "enquiry_create", idempotencyKey, reservation.ownerToken)
              // eslint-disable-next-line max-len
              .catch((releaseError) => console.error("Idempotency release failed:", releaseError));
        }
        if (error instanceof HttpsError) throw error;
        if (error.code === 404 || error.code === "storage/object-not-found") {
          // eslint-disable-next-line max-len
          throw new HttpsError("failed-precondition", "Upload the enquiry photo before submitting.");
        }
        console.error("Enquiry finalization failed:", error);
        // eslint-disable-next-line max-len
        throw new HttpsError("internal", "Unable to verify and submit this enquiry.");
      }
    },
);


/** Returns only the caller's own server-verified account profile.
 * Used by the separately hosted ADK service to select the correct agent.
 */
/** Lists only the authenticated buyer's own submitted enquiries. */
exports.listMyEnquiries = onCall(
    {region: "asia-south1", maxInstances: 20},
    async (request) => {
      const user = await requirePermission(request, "enquiries:read");
      if (user.role !== "buyer") {
        throw new HttpsError(
            "permission-denied", "Only buyers can list their enquiries.",
        );
      }
      const data = request.data || {};
      validateRequestSize(data, 1000);
      validateObject(data, ["limit"]);
      const limit = data.limit === undefined ? 25 : data.limit;
      if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
        throw new HttpsError("invalid-argument", "Invalid limit.");
      }
      await consumeRateLimit(user, "record_list");
      const snapshot = await getTenantCollection(user, "enquiries")
          .orderBy("createdAt", "desc").limit(limit).get();
      const records = snapshot.docs.map((document) => {
        const data = document.data();
        const createdAt = data.createdAt &&
          typeof data.createdAt.toMillis === "function" ?
          data.createdAt.toMillis() : null;
        const submittedAt = data.submittedAt &&
          typeof data.submittedAt.toMillis === "function" ?
          data.submittedAt.toMillis() : null;
        return {
          id: document.id,
          enquiryId: data.enquiryId,
          modelNumber: data.modelNumber,
          description: data.description,
          status: data.status,
          createdAt,
          submittedAt,
          photo: data.photo ? {
            contentType: data.photo.contentType,
            sizeBytes: data.photo.sizeBytes,
            verified: data.photo.verified === true,
          } : null,
        };
      });
      return {success: true, records};
    },
);

exports.getMyAccountProfile = onCall(
    {region: "asia-south1", maxInstances: 20},
    async (request) => {
      const {requireActiveUser} = require("./security/gateway");
      const user = await requireActiveUser(request);
      const profile = user.profile;
      return {
        success: true,
        profile: {
          uid: user.uid,
          role: user.role,
          name: profile.name,
          companyName: profile.companyName,
          status: profile.status,
        },
      };
    },
);

// Stage 1: marketplace (inventory, catalogue, quotations, orders).
Object.assign(exports, require("./marketplace/functions"));
