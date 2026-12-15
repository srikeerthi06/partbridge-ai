const fs = require("node:fs");
const {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} = require("@firebase/rules-unit-testing");

const { doc, setDoc, Timestamp } = require("firebase/firestore");
const { before, after, test } = require("node:test");

const PROJECT_ID = "partbridge-ai";
const HOST = "127.0.0.1";
const FIRESTORE_PORT = 8080;
const STORAGE_PORT = 9199;

let testEnv;

const validBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

async function seedSession(uid, enquiryId, options = {}) {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();

    await setDoc(doc(db, `users/${uid}`), {
      uid,
      role: options.role || "buyer",
      status: options.status || "active",
    });

    await setDoc(doc(db, `tenants/${uid}/enquiries/${enquiryId}`), {
      buyerUid: uid,
      status: options.sessionStatus || "awaiting_upload",
      expiresAt: options.expiresAt ||
        Timestamp.fromDate(new Date(Date.now() + 60 * 60 * 1000)),
      uploadFileName: options.fileName || "part.png",
      uploadPath:
        `tenants/${uid}/enquiry_uploads/${enquiryId}/${options.fileName || "part.png"}`,
      contentType: options.contentType || "image/png",
    });
  });
}

function uploadFor(uid, enquiryId, bytes = validBytes, contentType = "image/png") {
  const context = testEnv.authenticatedContext(uid);
  const storage = context.storage();

  return storage
    .ref(`tenants/${uid}/enquiry_uploads/${enquiryId}/part.png`)
    .put(bytes, {
      contentType,
      customMetadata: {
        ownerUid: uid,
        enquiryId,
      },
    });
}

before(async () => {
  const firestoreRules = fs.readFileSync("firestore.rules", "utf8");
  const storageRules = fs.readFileSync("storage.rules", "utf8");

  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      host: HOST,
      port: FIRESTORE_PORT,
      rules: firestoreRules,
    },
    storage: {
      host: HOST,
      port: STORAGE_PORT,
      rules: storageRules,
    },
  });

  await testEnv.clearFirestore();
  await testEnv.clearStorage();

  await seedSession("buyer-A", "valid-enquiry");
  await seedSession("buyer-A", "expired-enquiry", {
    expiresAt: Timestamp.fromDate(new Date(Date.now() - 60 * 1000)),
  });
  await seedSession("buyer-A", "wrong-type-enquiry", {
    contentType: "image/gif",
  });
  await seedSession("supplier-A", "supplier-enquiry", {
    role: "supplier",
  });
});

after(async () => {
  if (testEnv) await testEnv.cleanup();
});

test("Active buyer can upload to their valid enquiry session", async () => {
  await assertSucceeds(uploadFor("buyer-A", "valid-enquiry"));
});

test("Supplier cannot upload enquiry images", async () => {
  await assertFails(uploadFor("supplier-A", "supplier-enquiry"));
});

test("Anonymous user cannot upload enquiry images", async () => {
  const storage = testEnv.unauthenticatedContext().storage();
  await assertFails(
    storage.ref("tenants/buyer-A/enquiry_uploads/valid-enquiry/part.png")
      .put(validBytes, {
        contentType: "image/png",
        customMetadata: {
          ownerUid: "buyer-A",
          enquiryId: "valid-enquiry",
        },
      }),
  );
});

test("Buyer cannot upload into another buyer's folder", async () => {
  const storage = testEnv.authenticatedContext("buyer-A").storage();
  await assertFails(
    storage.ref("tenants/buyer-B/enquiry_uploads/valid-enquiry/part.png")
      .put(validBytes, {
        contentType: "image/png",
        customMetadata: {
          ownerUid: "buyer-B",
          enquiryId: "valid-enquiry",
        },
      }),
  );
});

test("Expired enquiry upload session is rejected", async () => {
  await assertFails(uploadFor("buyer-A", "expired-enquiry"));
});

test("Unsupported image content type is rejected", async () => {
  await assertFails(
    uploadFor("buyer-A", "wrong-type-enquiry", validBytes, "image/gif"),
  );
});

test("Files larger than 10 MB are rejected", async () => {
  const oversized = Buffer.alloc(10 * 1024 * 1024 + 1);
  await assertFails(uploadFor("buyer-A", "valid-enquiry", oversized));
});

test("Client cannot download an enquiry image", async () => {
  const storage = testEnv.authenticatedContext("buyer-A").storage();
  await assertFails(
    storage.ref("tenants/buyer-A/enquiry_uploads/valid-enquiry/part.png")
      .getDownloadURL(),
  );
});

test("Client cannot delete an enquiry image", async () => {
  const storage = testEnv.authenticatedContext("buyer-A").storage();
  await assertFails(
    storage.ref("tenants/buyer-A/enquiry_uploads/valid-enquiry/part.png")
      .delete(),
  );
});
