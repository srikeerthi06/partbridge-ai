const {onCall, HttpsError} = require("firebase-functions/v2/https");
const {initializeApp} = require("firebase-admin/app");
// eslint-disable-next-line max-len
const {getFirestore, FieldValue, Timestamp} = require("firebase-admin/firestore");
const {getStorage} = require("firebase-admin/storage");
const {
  validateGeoCoordinates,
  formatBusinessLocation,
  DEFAULT_CITY,
  DEFAULT_STATE,
} = require("./marketplace/logic");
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
const {writeAuditLog} = require("./security/audit");
const {
  reserveIdempotency,
  completeIdempotency,
  releaseIdempotency,
} = require("./security/idempotency");

initializeApp();

const db = getFirestore();
const ENFORCE_APP_CHECK = process.env.PARTBRIDGE_ENFORCE_APP_CHECK === "true";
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
        "role",
        "name",
        "companyName",
        "phone",
        "industry",
        "location",
        "shopAddress",
        "city",
        "state",
        "latitude",
        "longitude",
        "productCategories",
        "preferredLanguage",
      ]);

      const role = data.role;
      if (!["buyer", "supplier"].includes(role)) {
        throw new HttpsError("invalid-argument", "Invalid role.");
      }

      const SUPPORTED_LANGS = ["mr-IN", "te-IN", "en-IN", "hi-IN"];
      const preferredLanguage = data.preferredLanguage === undefined ? "mr-IN" :
        (SUPPORTED_LANGS.includes(data.preferredLanguage) ?
          data.preferredLanguage : null);
      if (!preferredLanguage) {
        throw new HttpsError("invalid-argument", "Unsupported language.");
      }

      const name = requiredString(data.name, "name", 150);
      const companyName = requiredString(data.companyName, "companyName", 150);
      const phone = requiredString(data.phone, "phone", 30);
      const industry = requiredString(data.industry, "industry", 150);
      const rawLocation = optionalString(data.location, "location", 200);
      const shopAddress = optionalString(data.shopAddress, "shopAddress", 250);
      const city = optionalString(data.city, "city", 80);
      const state = optionalString(data.state, "state", 80);
      const hasStructuredLocation = Boolean(
          shopAddress || city || state ||
          data.latitude !== undefined || data.longitude !== undefined,
      );
      if (role !== "supplier" && hasStructuredLocation) {
        throw new HttpsError(
            "invalid-argument",
            "Buyers cannot submit supplier coordinates on registration.",
        );
      }
      const {latitude, longitude} = validateGeoCoordinates(
          data.latitude, data.longitude,
      );
      const resolvedCity = role === "supplier" && hasStructuredLocation ?
        (city || DEFAULT_CITY) : (city || null);
      const resolvedState = role === "supplier" && hasStructuredLocation ?
        (state || DEFAULT_STATE) : (state || null);
      const location = role === "supplier" && shopAddress ?
        formatBusinessLocation({
          shopAddress,
          city: resolvedCity,
          state: resolvedState,
          fallback: rawLocation || "",
        }) :
        (rawLocation || formatBusinessLocation({
          shopAddress, city: resolvedCity, state: resolvedState,
        }));
      if (!location) {
        throw new HttpsError("invalid-argument", "Invalid location.");
      }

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
          const profileDoc = {
            uid, role, name, companyName, email, phone, industry, location,
            productCategories,
            preferredLanguage,
            status: "active",
            emailVerified: request.auth.token.email_verified === true,
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          };
          if (role === "supplier" && hasStructuredLocation) {
            profileDoc.shopAddress = shopAddress || location;
            profileDoc.city = resolvedCity;
            profileDoc.state = resolvedState;
            profileDoc.latitude = latitude;
            profileDoc.longitude = longitude;
          }
          transaction.create(profileRef, profileDoc);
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
    {region: "asia-south1", maxInstances: 10,
      enforceAppCheck: ENFORCE_APP_CHECK},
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
        "partNumber",
        "brand",
        "quantity",
        "description",
        "contentType",
        "deliveryAddress",
      ]);

      const idempotencyKey = requiredString(
          data.idempotencyKey, "idempotencyKey", 128,
      );
      const modelNumber = requiredString(
          data.modelNumber, "modelNumber", 100,
      ).toUpperCase();
      const partNumber = optionalString(
          data.partNumber, "partNumber", 80,
      );
      const brand = optionalString(
          data.brand, "brand", 80,
      );
      const quantity = data.quantity === undefined ? 1 : data.quantity;
      if (!Number.isSafeInteger(quantity) || quantity < 1 ||
          quantity > 1000000) {
        throw new HttpsError(
            "invalid-argument",
            "Quantity must be between 1 and 1000000.",
        );
      }
      const description = requiredString(
          data.description, "description", 3000,
      );
      const contentType = optionalString(
          data.contentType, "contentType", 40,
      );
      const deliveryAddress = optionalString(
          data.deliveryAddress, "deliveryAddress", 250,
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

      const requestData = {
        modelNumber, partNumber, brand, quantity, description, contentType,
        ...(deliveryAddress ? {deliveryAddress} : {}),
      };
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
          (saved.partNumber || null) !== partNumber ||
          (saved.brand || null) !== brand ||
          (saved.quantity || 1) !== quantity ||
          saved.description !== description ||
          (saved.contentType || null) !== contentType ||
          (saved.deliveryAddress || null) !== deliveryAddress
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
              partNumber,
              brand,
              quantity,
              description,
              ...(deliveryAddress ? {deliveryAddress} : {}),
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
          partNumber,
          brand,
          quantity,
          description,
          ...(deliveryAddress ? {deliveryAddress} : {}),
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

/**
 * Issues a short-lived read URL for the buyer's own verified enquiry image.
 */
exports.getBuyerEnquiryImageUrl = onCall(
    {region: "asia-south1", maxInstances: 10,
      enforceAppCheck: ENFORCE_APP_CHECK},
    async (request) => {
      const user = await requirePermission(request, "enquiries:read");
      if (user.role !== "buyer") {
        await writeAuditLog(user, {
          action: "account.access_denied",
          resourceType: "enquiry_image",
          outcome: "denied",
        }).catch(() => {});
        throw new HttpsError(
            "permission-denied",
            "Only buyers can analyze their enquiry images.",
        );
      }
      const data = request.data;
      validateRequestSize(data, 1000);
      validateObject(data, ["enquiryId"]);
      const enquiryId = requiredString(data.enquiryId, "enquiryId", 32);
      if (!/^[a-f0-9]{32}$/.test(enquiryId)) {
        throw new HttpsError("invalid-argument", "Invalid enquiry ID.");
      }
      await consumeRateLimit(user, "enquiry_image_read");

      const snapshot = await getTenantCollection(user, "enquiries")
          .doc(enquiryId).get();
      if (!snapshot.exists || snapshot.data().buyerUid !== user.uid) {
        await writeAuditLog(user, {
          action: "account.access_denied",
          resourceType: "enquiry_image",
          resourceId: enquiryId,
          outcome: "denied",
        }).catch(() => {});
        throw new HttpsError("not-found", "Enquiry image was not found.");
      }
      const record = snapshot.data();
      const photo = record.photo;
      const expectedPrefix =
        `tenants/${user.uid}/enquiry_uploads/${enquiryId}/`;
      if (record.status !== "submitted" || !photo ||
          photo.verified !== true ||
          typeof photo.storagePath !== "string" ||
          !photo.storagePath.startsWith(expectedPrefix) ||
          !["image/jpeg", "image/png", "image/webp"].includes(
              photo.contentType) ||
          !Number.isSafeInteger(photo.sizeBytes) || photo.sizeBytes < 1 ||
          photo.sizeBytes > MAX_IMAGE_BYTES) {
        throw new HttpsError(
            "failed-precondition",
            "This enquiry has no verified image to analyze.",
        );
      }

      try {
        const file = getStorage().bucket().file(photo.storagePath);
        const isStorageEmulator =
          process.env.FUNCTIONS_EMULATOR === "true" &&
          Boolean(process.env.FIREBASE_STORAGE_EMULATOR_HOST);
        let downloadUrl;
        if (isStorageEmulator) {
          const [meta] = await file.getMetadata();
          const rawTokens = meta.metadata &&
            meta.metadata.firebaseStorageDownloadTokens;
          const dlToken = typeof rawTokens === "string" ?
            rawTokens.split(",")[0].trim() : "";
          const emulatorHost = process.env.FIREBASE_STORAGE_EMULATOR_HOST
              .replace(/^https?:\/\//, "").replace(/\/$/, "");
          const encodedPath = encodeURIComponent(photo.storagePath);
          downloadUrl = dlToken ?
            `http://${emulatorHost}/v0/b/${meta.bucket}/o/${encodedPath}` +
            `?alt=media&token=${encodeURIComponent(dlToken)}` :
            meta.mediaLink;
        } else {
          const [signedUrl] = await file.getSignedUrl({
            version: "v4",
            action: "read",
            expires: Date.now() + 5 * 60 * 1000,
          });
          downloadUrl = signedUrl;
        }
        if (typeof downloadUrl !== "string" || !downloadUrl) {
          throw new Error("Empty image download URL.");
        }
        return {
          success: true,
          downloadUrl,
          contentType: photo.contentType,
          sizeBytes: photo.sizeBytes,
          expiresInSeconds: 300,
        };
      } catch (error) {
        console.error("Enquiry image URL generation failed:", error);
        throw new HttpsError(
            "unavailable", "Image analysis is temporarily unavailable.");
      }
    },
);

exports.finalizeBuyerEnquiry = onCall(
    {region: "asia-south1", maxInstances: 10,
      enforceAppCheck: ENFORCE_APP_CHECK},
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
          partNumber: data.partNumber || null,
          brand: data.brand || null,
          quantity: data.quantity || 1,
          description: data.description,
          deliveryAddress: data.deliveryAddress || null,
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
          location: profile.location || "",
          shopAddress: profile.shopAddress || null,
          city: profile.city || null,
          state: profile.state || null,
          latitude: typeof profile.latitude === "number" ?
            profile.latitude : null,
          longitude: typeof profile.longitude === "number" ?
            profile.longitude : null,
          deliveryAddress: profile.deliveryAddress || null,
          preferredLanguage: profile.preferredLanguage || "mr-IN",
          status: profile.status,
        },
      };
    },
);

exports.updateMySupplierLocation = onCall(
    {region: "asia-south1", maxInstances: 20,
      enforceAppCheck: ENFORCE_APP_CHECK},
    async (request) => {
      const user = await requirePermission(request, "inventory:manage");
      if (user.role !== "supplier") {
        throw new HttpsError(
            "permission-denied",
            "Only suppliers can save shop locations.",
        );
      }
      const data = request.data || {};
      validateRequestSize(data, 4000);
      validateObject(data, [
        "shopAddress",
        "city",
        "state",
        "latitude",
        "longitude",
      ]);

      const shopAddress = requiredString(data.shopAddress, "shopAddress", 250);
      const city = optionalString(data.city, "city", 80) || DEFAULT_CITY;
      const state = optionalString(data.state, "state", 80) || DEFAULT_STATE;
      const {latitude, longitude} = validateGeoCoordinates(
          data.latitude, data.longitude,
      );
      const formattedLocation = formatBusinessLocation({
        shopAddress, city, state,
      });

      await consumeRateLimit(user, "profile_update");

      const listingsSnap = await db.collection("marketplace_listings")
          .where("supplierUid", "==", user.uid)
          .get();

      const userRef = db.collection("users").doc(user.uid);
      const locationPatch = {
        shopAddress,
        city,
        state,
        location: formattedLocation,
        latitude,
        longitude,
        updatedAt: FieldValue.serverTimestamp(),
      };

      const listingRefs = listingsSnap.docs.map((d) => d.ref);
      const CHUNK = 400;
      await db.runTransaction(async (tx) => {
        tx.update(userRef, locationPatch);
        listingRefs.slice(0, CHUNK).forEach((ref) => {
          tx.update(ref, locationPatch);
        });
      });
      for (let i = CHUNK; i < listingRefs.length; i += CHUNK) {
        const slice = listingRefs.slice(i, i + CHUNK);
        await db.runTransaction(async (tx) => {
          slice.forEach((ref) => tx.update(ref, locationPatch));
        });
      }

      await writeAuditLog(user, {
        action: "supplier.location_updated",
        resourceType: "user_profile",
        resourceId: user.uid,
        outcome: "success",
      }).catch(() => {});

      return {
        success: true,
        location: {
          shopAddress,
          city,
          state,
          location: formattedLocation,
          latitude,
          longitude,
        },
      };
    },
);

exports.updateMyLanguagePreference = onCall(
    {region: "asia-south1", maxInstances: 20},
    async (request) => {
      const {requireActiveUser} = require("./security/gateway");
      const user = await requireActiveUser(request);
      const data = request.data || {};
      validateRequestSize(data, 500);
      validateObject(data, ["preferredLanguage"]);
      const SUPPORTED = ["mr-IN", "te-IN", "en-IN", "hi-IN"];
      const lang = data.preferredLanguage;
      if (typeof lang !== "string" || !SUPPORTED.includes(lang)) {
        throw new HttpsError(
            "invalid-argument", "Unsupported preferredLanguage.");
      }
      await consumeRateLimit(user, "profile_update");
      await db.collection("users").doc(user.uid).update({
        preferredLanguage: lang,
        updatedAt: FieldValue.serverTimestamp(),
      });
      await writeAuditLog(user, {
        action: "account.language_updated",
        resourceType: "user_profile",
        resourceId: user.uid,
        outcome: "success",
      }).catch(() => {});
      return {success: true, preferredLanguage: lang};
    },
);

exports.updateMyBuyerAddress = onCall(
    {region: "asia-south1", maxInstances: 20,
      enforceAppCheck: ENFORCE_APP_CHECK},
    async (request) => {
      const user = await requirePermission(request, "enquiries:create");
      if (user.role !== "buyer") {
        throw new HttpsError(
            "permission-denied",
            "Only buyers can save a buyer delivery address.",
        );
      }
      const data = request.data || {};
      validateRequestSize(data, 4000);
      validateObject(data, [
        "place",
        "mandal",
        "district",
        "state",
        "pincode",
        "country",
        "formattedAddress",
      ]);

      const place = optionalString(data.place, "place", 120) || "";
      const mandal = optionalString(data.mandal, "mandal", 120) || "";
      const district = optionalString(data.district, "district", 120) || "";
      const state = optionalString(data.state, "state", 80) || "";
      const pincode = optionalString(data.pincode, "pincode", 16) || "";
      const country = optionalString(data.country, "country", 80) || "";
      const rawFormatted = optionalString(
          data.formattedAddress, "formattedAddress", 300,
      ) || "";
      const assembled = [place, mandal, district, state, pincode, country]
          .filter(Boolean)
          .join(", ");
      const formattedAddress = rawFormatted || assembled;
      if (!formattedAddress) {
        throw new HttpsError(
            "invalid-argument",
            "Enter at least one confirmed address field before saving.",
        );
      }

      await consumeRateLimit(user, "profile_update");

      const deliveryAddress = {
        place,
        mandal,
        district,
        state,
        pincode,
        country,
        formattedAddress,
      };
      await db.collection("users").doc(user.uid).update({
        deliveryAddress,
        location: formattedAddress.slice(0, 150),
        updatedAt: FieldValue.serverTimestamp(),
      });

      await writeAuditLog(user, {
        action: "buyer.address_updated",
        resourceType: "user_profile",
        resourceId: user.uid,
        outcome: "success",
      }).catch(() => {});

      return {success: true, deliveryAddress};
    },
);

// Stage 1: marketplace (inventory, catalogue, quotations, orders).
Object.assign(exports, require("./marketplace/functions"));
// Stage 9: tenant-isolated persistent conversation sessions.
Object.assign(exports, require("./conversations/functions"));
// Stage 10: buyer-authorized AI supplier calls & supplier consent.
Object.assign(exports, require("./calls/functions"));
