import React, { useEffect, useRef, useState } from "react";
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  updateProfile,
} from "firebase/auth";
import { doc, getDoc, serverTimestamp, setDoc } from "firebase/firestore";
import { AuthProvider, useAuth } from "../../context/AuthContext";
import { LanguageProvider, useLanguage } from "../../context/LanguageContext";
import { auth, db } from "../../firebase/firebase";
import { requestAccountRegistration } from "../../firebase/functions";
import {
  createRfqAndQueueCall,
  isValidSupplierPhone,
  normalizePhone,
  subscribeSupplierRfqs,
  triggerBuyerAgentCall,
} from "../../services/partbridgeBackend";
import { isRefBridgeMessage, type RefBridgeOutbound } from "./referenceBridge";

type BridgeAuthMsg =
  | {
      type: "AUTH_REGISTER";
      email: string;
      password: string;
      fullName?: string;
      role?: "buyer" | "supplier";
      phone?: string;
    }
  | {
      type: "AUTH_LOGIN";
      email: string;
      password: string;
    };

type BridgeResultMsg =
  | RefBridgeOutbound
  | { type: "AUTH_REGISTER_RESULT"; ok: boolean; error?: string }
  | { type: "AUTH_LOGIN_RESULT"; ok: boolean; error?: string };

function formatFirebaseAuthError(err: unknown, fallback: string): string {
  const code = typeof (err as { code?: unknown } | null)?.code === "string"
    ? (err as { code: string }).code
    : "";
  const msg = err instanceof Error ? err.message : fallback;
  if (code === "auth/email-already-in-use" || /email-already-in-use/i.test(msg)) {
    return "auth/email-already-in-use: This email is already registered. Switch to Sign In.";
  }
  if (
    code === "auth/invalid-credential" ||
    code === "auth/wrong-password" ||
    code === "auth/user-not-found" ||
    /invalid-credential|wrong-password|user-not-found/i.test(msg)
  ) {
    return `${code || "auth/invalid-credential"}: Invalid email or password.`;
  }
  if (code === "auth/weak-password" || /weak-password/i.test(msg)) {
    return "auth/weak-password: Password must be at least 6 characters.";
  }
  return msg || fallback;
}

const ReferenceFactoryFrameInner: React.FC = () => {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const { firebaseUser, profile } = useAuth();
  const { language, setLanguage } = useLanguage();
  const [bridgeRole, setBridgeRole] = useState<"buyer" | "supplier" | null>(null);

  const latestRef = useRef({ firebaseUser, profile, language, setLanguage });
  latestRef.current = { firebaseUser, profile, language, setLanguage };

  const postToFrame = (msg: BridgeResultMsg) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    win.postMessage(msg, window.location.origin);
  };

  useEffect(() => {
    const activeRole = profile?.role === "supplier" ? "supplier" : bridgeRole;
    const activeUid = auth.currentUser?.uid ?? firebaseUser?.uid ?? null;
    if (!activeUid || activeRole !== "supplier") {
      return;
    }
    const unsubscribe = subscribeSupplierRfqs(
      (rfqs) => {
        postToFrame({ type: "SUPPLIER_RFQS", rfqs });
      },
      (err) => {
        console.error("[PB SUPPLIER_RFQS]", err);
      }
    );
    return () => unsubscribe();
  }, [firebaseUser?.uid, profile?.role, bridgeRole]);

  useEffect(() => {
    const onMessage = async (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.source !== iframeRef.current?.contentWindow) return;
      if (!isRefBridgeMessage(event.data)) return;

      const data = event.data as Record<string, unknown>;
      const {
        firebaseUser: curUser,
        profile: curProfile,
        language: curLang,
        setLanguage: curSetLang,
      } = latestRef.current;

      const profileRec = curProfile as Record<string, unknown> | null | undefined;
      const profileName =
        (typeof profileRec?.fullName === "string" && profileRec.fullName) ||
        (typeof profileRec?.displayName === "string" && profileRec.displayName) ||
        (typeof profileRec?.name === "string" && profileRec.name) ||
        undefined;
      const profilePhone =
        typeof profileRec?.phone === "string" ? profileRec.phone : null;

      if (data.type === "PARTBRIDGE_REF_READY") {
        const activeUser = auth.currentUser ?? curUser;
        let role: "buyer" | "supplier" | "guest" =
          curProfile?.role === "supplier"
            ? "supplier"
            : activeUser
              ? "buyer"
              : "guest";
        let resolvedName = profileName || activeUser?.displayName || "Guest";
        let resolvedPhone = profilePhone;

        if (activeUser) {
          try {
            const snap = await getDoc(doc(db, "users", activeUser.uid));
            if (snap.exists()) {
              const u = snap.data() as Record<string, unknown>;
              role = u.role === "supplier" ? "supplier" : "buyer";
              setBridgeRole(role);
              resolvedName =
                (typeof u.fullName === "string" && u.fullName) ||
                (typeof u.name === "string" && u.name) ||
                resolvedName;
              resolvedPhone = typeof u.phone === "string" ? u.phone : resolvedPhone;
              if (typeof u.hubAddress === "string" && u.hubAddress) {
                postToFrame({
                  type: "PROFILE_SYNC",
                  role,
                  hubAddress: u.hubAddress,
                  lat: Number(u.hubLat) || 21.1458,
                  lng: Number(u.hubLng) || 79.0882,
                });
              }
            }
          } catch (err) {
            console.error("[PB READY_USER_LOAD]", err);
          }
        } else {
          setBridgeRole(null);
        }

        postToFrame({
          type: "AUTH_STATE",
          authenticated: Boolean(activeUser),
          uid: activeUser?.uid ?? null,
          email: activeUser?.email ?? null,
          role,
          displayName: resolvedName,
          phone: resolvedPhone,
        });
        postToFrame({ type: "LANG_SYNC", code: curLang });
      } else if (data.type === "AUTH_LOGIN") {
        const login = data as unknown as Extract<BridgeAuthMsg, { type: "AUTH_LOGIN" }>;
        const email = String(login.email || "").trim();
        const password = String(login.password || "");
        if (!email || !password) {
          postToFrame({
            type: "AUTH_LOGIN_RESULT",
            ok: false,
            error: "Email and password are required.",
          });
          return;
        }
        try {
          const cred = await signInWithEmailAndPassword(auth, email, password);
          const userRef = doc(db, "users", cred.user.uid);
          const snap = await getDoc(userRef);
          let role: "buyer" | "supplier" = "buyer";
          let displayName = cred.user.displayName || cred.user.email?.split("@")[0] || "User";
          let phone: string | null = null;
          let hubAddress = "";
          let hubLat = 21.1458;
          let hubLng = 79.0882;

          if (snap.exists()) {
            const u = snap.data() as Record<string, unknown>;
            role = u.role === "supplier" ? "supplier" : "buyer";
            displayName =
              (typeof u.fullName === "string" && u.fullName) ||
              (typeof u.name === "string" && u.name) ||
              displayName;
            phone = typeof u.phone === "string" ? u.phone : null;
            hubAddress =
              (typeof u.hubAddress === "string" && u.hubAddress) ||
              (typeof u.shopAddress === "string" && u.shopAddress) ||
              (typeof u.location === "string" && u.location) ||
              "";
            hubLat = Number(u.hubLat ?? u.latitude) || 21.1458;
            hubLng = Number(u.hubLng ?? u.longitude) || 79.0882;
          }

          setBridgeRole(role);
          postToFrame({ type: "AUTH_LOGIN_RESULT", ok: true });
          postToFrame({
            type: "AUTH_STATE",
            authenticated: true,
            uid: cred.user.uid,
            email: cred.user.email,
            role,
            displayName,
            phone,
          });
          if (hubAddress) {
            postToFrame({
              type: "PROFILE_SYNC",
              role,
              hubAddress,
              lat: hubLat,
              lng: hubLng,
            });
          }
        } catch (err) {
          console.error("[PB AUTH_LOGIN]", err);
          postToFrame({
            type: "AUTH_LOGIN_RESULT",
            ok: false,
            error: formatFirebaseAuthError(err, "Sign in failed"),
          });
        }
      } else if (data.type === "AUTH_REGISTER") {
        const reg = data as unknown as Extract<BridgeAuthMsg, { type: "AUTH_REGISTER" }>;
        const role: "buyer" | "supplier" = reg.role === "supplier" ? "supplier" : "buyer";
        const phone = role === "supplier" ? normalizePhone(reg.phone) : "";
        const email = String(reg.email || "").trim();
        const password = String(reg.password || "");
        const displayName = String(reg.fullName || "").trim() || email.split("@")[0] || "User";

        if (role === "supplier" && !isValidSupplierPhone(phone)) {
          postToFrame({
            type: "AUTH_REGISTER_RESULT",
            ok: false,
            error: "Supplier phone number (10-15 digits) is required.",
          });
          return;
        }

        try {
          const cred = await createUserWithEmailAndPassword(auth, email, password);
          await updateProfile(cred.user, { displayName }).catch(() => {});
          await requestAccountRegistration({
            role,
            name: displayName,
            companyName: displayName,
            phone: role === "supplier" ? phone : "Not provided",
            industry: "Industrial Manufacturing",
            location: "Nagpur, Maharashtra",
            ...(role === "supplier"
              ? {
                  shopAddress: "MIDC Industrial Area",
                  city: "Nagpur",
                  state: "Maharashtra",
                  productCategories: ["Spare Parts"],
                }
              : {}),
          });
          setBridgeRole(role);
          postToFrame({ type: "AUTH_REGISTER_RESULT", ok: true });
          postToFrame({
            type: "AUTH_STATE",
            authenticated: true,
            uid: cred.user.uid,
            email: cred.user.email,
            role,
            displayName,
            phone: role === "supplier" ? phone : null,
          });
        } catch (err) {
          console.error("[PB AUTH_REGISTER]", err);
          postToFrame({
            type: "AUTH_REGISTER_RESULT",
            ok: false,
            error: formatFirebaseAuthError(err, "Registration failed"),
          });
        }
      } else if (data.type === "LANG_SYNC") {
        curSetLang(String(data.code) as never);
        postToFrame({
          type: "BRIDGE_ACK",
          ackType: "LANG_SYNC",
          ok: true,
          detail: String(data.code),
        });
      } else if (data.type === "LOCATION_SAVED") {
        window.dispatchEvent(new CustomEvent("partbridge:ref-location", { detail: data }));
        postToFrame({
          type: "BRIDGE_ACK",
          ackType: "LOCATION_SAVED",
          ok: true,
          detail: String(data.address || ""),
        });
      } else if (data.type === "RFQ_SUBMIT") {
        const activeUser = auth.currentUser ?? curUser;
        const queryText = String(data.query || "").trim();
        try {
          if (!activeUser) {
            throw new Error("Sign in as a buyer before submitting an RFQ.");
          }
          const created = await createRfqAndQueueCall({
            buyerUid: activeUser.uid,
            buyerEmail: activeUser.email ?? null,
            queryText,
            partName: typeof data.partName === "string" ? data.partName : queryText,
            quantity: typeof data.quantity === "number" ? data.quantity : 1,
            hubAddress: typeof data.hubAddress === "string" ? data.hubAddress : "",
            language: curLang,
          });
          window.dispatchEvent(
            new CustomEvent("partbridge:ref-rfq", { detail: { ...data, rfqId: created.rfqId } })
          );
          postToFrame({ type: "RFQ_CREATED", rfqId: created.rfqId, status: created.callQueued ? "calling" : "open" });
          postToFrame({
            type: "BRIDGE_ACK",
            ackType: "RFQ_SUBMIT",
            ok: true,
            detail: created.rfqId,
          });
        } catch (err) {
          console.error("[PB RFQ_SUBMIT]", err);
          postToFrame({
            type: "BRIDGE_ACK",
            ackType: "RFQ_SUBMIT",
            ok: false,
            detail: err instanceof Error ? err.message : "RFQ submit failed",
          });
        }
      } else if (data.type === "QUOTE_APPROVE") {
        const uid = auth.currentUser?.uid ?? curUser?.uid;
        try {
          if (uid) {
            await setDoc(
              doc(db, "quoteApprovals", `${uid}_${String(data.quoteId)}`),
              {
                uid,
                quoteId: String(data.quoteId),
                status: "approved",
                approvedAt: serverTimestamp(),
              },
              { merge: true }
            );
          }
          window.dispatchEvent(new CustomEvent("partbridge:ref-quote-approve", { detail: data }));
          postToFrame({
            type: "BRIDGE_ACK",
            ackType: "QUOTE_APPROVE",
            ok: true,
            detail: String(data.quoteId || ""),
          });
        } catch (err) {
          console.error("[PB QUOTE_APPROVE]", err);
          postToFrame({
            type: "BRIDGE_ACK",
            ackType: "QUOTE_APPROVE",
            ok: false,
            detail: err instanceof Error ? err.message : "Quote approval failed",
          });
        }
      } else if (data.type === "VOICE_CALL_START") {
        const lang = String(data.language || curLang);
        const supplierPhone =
          typeof data.supplierPhone === "string" ? normalizePhone(data.supplierPhone) : undefined;
        const rfqId = typeof data.rfqId === "string" ? data.rfqId : undefined;
        const callRes = await triggerBuyerAgentCall({ rfqId, language: lang, supplierPhone });
        window.dispatchEvent(new CustomEvent("partbridge:ref-voice-call", { detail: { ...data, callRes } }));
        postToFrame({
          type: "VOICE_CALL_STATUS",
          rfqId,
          status: callRes.ok ? "queued" : "failed",
          detail: callRes.detail,
        });
        postToFrame({
          type: "BRIDGE_ACK",
          ackType: "VOICE_CALL_START",
          ok: callRes.ok,
          detail: callRes.detail,
        });
      }
    };

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  useEffect(() => {
    postToFrame({ type: "LANG_SYNC", code: language });
  }, [language]);

  return (
    <iframe
      ref={iframeRef}
      title="PARTBRIDGE AI — 3D Industrial Factory"
      src="/partbridge-ref-ui.html"
      className="fixed inset-0 z-30 h-screen w-screen border-0 bg-[#080C16]"
    />
  );
};

export const ReferenceFactoryFrame: React.FC = () => {
  return (
    <AuthProvider>
      <LanguageProvider>
        <ReferenceFactoryFrameInner />
      </LanguageProvider>
    </AuthProvider>
  );
};
