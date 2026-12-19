import { initializeApp } from "firebase/app";
import {
  initializeAppCheck,
  ReCaptchaEnterpriseProvider,
} from "firebase/app-check";
import {
  connectAuthEmulator,
  getAuth,
} from "firebase/auth";
import {
  connectFirestoreEmulator,
  getFirestore,
} from "firebase/firestore";
import { getStorage, connectStorageEmulator } from "firebase/storage";

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID,
};

const requiredConfig = [
  firebaseConfig.apiKey,
  firebaseConfig.authDomain,
  firebaseConfig.projectId,
  firebaseConfig.appId,
];

if (requiredConfig.some((value) => !value)) {
  throw new Error("Firebase configuration is incomplete.");
}

const app = initializeApp(firebaseConfig);

const rawSiteKey = (import.meta.env.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY || "").trim();
const appCheckFlag = (import.meta.env.VITE_ENABLE_APP_CHECK || "").trim().toLowerCase();
const looksPlaceholderKey =
  !rawSiteKey ||
  rawSiteKey.toLowerCase().startsWith("your-") ||
  rawSiteKey.toLowerCase().startsWith("replace-");

// Initialize App Check in production only when a valid reCAPTCHA Enterprise site key
// is present and not explicitly disabled (VITE_ENABLE_APP_CHECK=false).
// Never throw hard on missing/invalid App Check so Firestore/profile loading isn't stalled.
if (!import.meta.env.DEV && appCheckFlag !== "false") {
  if (looksPlaceholderKey) {
    console.warn(
      "[PARTBRIDGE] App Check skipped: VITE_RECAPTCHA_ENTERPRISE_SITE_KEY is missing or placeholder."
    );
  } else {
    try {
      initializeAppCheck(app, {
        provider: new ReCaptchaEnterpriseProvider(rawSiteKey),
        isTokenAutoRefreshEnabled: true,
      });
    } catch (err) {
      console.warn(
        "[PARTBRIDGE] App Check initialization failed; continuing without App Check.",
        err
      );
    }
  }
}

export const auth = getAuth(app);
export const db = getFirestore(app);
export const storage = getStorage(app);

const useEmulators =
  import.meta.env.DEV &&
  import.meta.env.VITE_USE_FIREBASE_EMULATOR !== "false";

const globalForEmulators = globalThis as typeof globalThis & {
  __pbEmulatorsConnected?: boolean;
};

if (useEmulators && !globalForEmulators.__pbEmulatorsConnected) {
  globalForEmulators.__pbEmulatorsConnected = true;

  const authPort = Number(import.meta.env.VITE_FIREBASE_AUTH_EMULATOR_PORT || 9099);
  const firestorePort = Number(import.meta.env.VITE_FIREBASE_FIRESTORE_EMULATOR_PORT || 8080);
  const storagePort = Number(import.meta.env.VITE_FIREBASE_STORAGE_EMULATOR_PORT || 9199);

  connectAuthEmulator(auth, `http://127.0.0.1:${authPort}`, { disableWarnings: true });
  connectFirestoreEmulator(db, "127.0.0.1", firestorePort);
  connectStorageEmulator(storage, "127.0.0.1", storagePort);
}

export default app;
