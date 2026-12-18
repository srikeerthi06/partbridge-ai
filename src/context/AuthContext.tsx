
async function recoverInvalidRefreshToken(err: unknown): Promise<boolean> {
  const code = (err as { code?: string } | null)?.code ?? "";
  const msg = String(err ?? "");
  if (code === "auth/invalid-refresh-token" || msg.includes("invalid-refresh-token")) {
    try {
      const { signOut } = await import("firebase/auth");
      const { auth } = await import("../firebase/firebase");
      await signOut(auth);
    } catch {}
    return true;
  }
  return false;
}

﻿import React, {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  ReactNode,
} from 'react';

import {
  User,
  onAuthStateChanged,
  signOut,
} from 'firebase/auth';

import {
  doc,
  getDoc,
} from 'firebase/firestore';

import { auth, db } from '../firebase/firebase';
import { updateMyPresence } from '../firebase/functions';
import { AuthUserProfile } from '../types';
import { normalizeAppLanguage } from '../utils/languages';

interface AuthContextValue {
  firebaseUser: User | null;
  profile: AuthUserProfile | null;
  loading: boolean;
  error: string | null;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(
  undefined
);

interface AuthProviderProps {
  children: ReactNode;
}

const VALID_ROLES = ['buyer', 'supplier'] as const;

function parseBuyerDeliveryAddress(raw: unknown) {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const formattedAddress =
    typeof obj.formattedAddress === 'string' ? obj.formattedAddress : '';
  if (!formattedAddress) return null;
  return {
    place: typeof obj.place === 'string' ? obj.place : '',
    mandal: typeof obj.mandal === 'string' ? obj.mandal : '',
    district: typeof obj.district === 'string' ? obj.district : '',
    state: typeof obj.state === 'string' ? obj.state : '',
    pincode: typeof obj.pincode === 'string' ? obj.pincode : '',
    country: typeof obj.country === 'string' ? obj.country : '',
    formattedAddress,
  };
}

/**
 * Converts Firestore timestamps or date strings into ISO strings.
 */
function normalizeCreatedAt(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
  }

  if (
    value &&
    typeof value === 'object' &&
    'toDate' in value &&
    typeof value.toDate === 'function'
  ) {
    const date = value.toDate();

    if (date instanceof Date && !Number.isNaN(date.getTime())) {
      return date.toISOString();
    }
  }

  return undefined;
}

export function AuthProvider({ children }: AuthProviderProps) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<AuthUserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Prevent older asynchronous requests from overwriting newer sessions.
  const requestVersion = useRef(0);

  useEffect(() => {
    let active = true;

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      const currentVersion = ++requestVersion.current;

      if (!active) return;

      setFirebaseUser(user);
      setProfile(null);
      setError(null);
      setLoading(true);

      if (!user) {
        setLoading(false);
        return;
      }

      try {
        const profileRef = doc(db, 'users', user.uid);
        const profileSnapshot = await getDoc(profileRef);

        // Ignore stale responses from previous authentication states.
        if (
          !active ||
          currentVersion !== requestVersion.current
        ) {
          return;
        }

        if (!profileSnapshot.exists()) {
          setError(
            'Your account profile could not be found. Please contact support.'
          );

          await signOut(auth);
          return;
        }

        const profileData = profileSnapshot.data();

        const validIdentity =
          profileData.uid === user.uid &&
          VALID_ROLES.includes(profileData.role);

        if (!validIdentity) {
          setError(
            'Your account profile is invalid. Please contact support.'
          );

          await signOut(auth);
          return;
        }

        if (profileData.status !== 'active') {
          setError(
            'Your account is not active. Please contact support.'
          );

          await signOut(auth);
          return;
        }

        if (
          !profileData.name ||
          typeof profileData.name !== 'string' ||
          !profileData.companyName ||
          typeof profileData.companyName !== 'string'
        ) {
          setError(
            'Your account profile is incomplete. Please contact support.'
          );

          await signOut(auth);
          return;
        }

        const categories = Array.isArray(profileData.productCategories)
          ? profileData.productCategories.filter(
              (item: unknown): item is string =>
                typeof item === 'string'
            )
          : [];

        const verifiedProfile: AuthUserProfile = {
          uid: user.uid,
          role: profileData.role,
          name: profileData.name,
          companyName: profileData.companyName,
          email: user.email ?? '',
          phone:
            typeof profileData.phone === 'string'
              ? profileData.phone
              : '',
          industry:
            typeof profileData.industry === 'string'
              ? profileData.industry
              : '',
          location:
            typeof profileData.location === 'string'
              ? profileData.location
              : '',
          deliveryAddress: parseBuyerDeliveryAddress(profileData.deliveryAddress),
          shopAddress:
            typeof profileData.shopAddress === 'string'
              ? profileData.shopAddress
              : undefined,
          city:
            typeof profileData.city === 'string'
              ? profileData.city
              : undefined,
          state:
            typeof profileData.state === 'string'
              ? profileData.state
              : undefined,
          latitude:
            typeof profileData.latitude === 'number' && Number.isFinite(profileData.latitude)
              ? profileData.latitude
              : null,
          longitude:
            typeof profileData.longitude === 'number' && Number.isFinite(profileData.longitude)
              ? profileData.longitude
              : null,
          productCategories: categories,
          status: 'active',
          emailVerified: user.emailVerified,
          preferredLanguage: normalizeAppLanguage(profileData.preferredLanguage),
          createdAt: normalizeCreatedAt(profileData.createdAt),
        };

        if (
          active &&
          currentVersion === requestVersion.current
        ) {
          setProfile(verifiedProfile);
          setError(null);
        }
      } catch (err) {
        await recoverInvalidRefreshToken(err);
        console.error('Profile loading failed:', err);

        if (
          active &&
          currentVersion === requestVersion.current
        ) {
          // Do not sign out on temporary network or Firestore errors.
          setProfile(null);
          setError(
            'Unable to load your account profile. Check your connection and try again.'
          );
        }
      } finally {
        if (
          active &&
          currentVersion === requestVersion.current
        ) {
          setLoading(false);
        }
      }
    });

    return () => {
      active = false;
      requestVersion.current++;
      unsubscribe();
    };
  }, []);

  const refreshProfile = async () => {
    const current = auth.currentUser;
    if (!current) return;
    try {
      const profileSnapshot = await getDoc(doc(db, 'users', current.uid));
      if (!profileSnapshot.exists()) return;
      const profileData = profileSnapshot.data();
      const categories = Array.isArray(profileData.productCategories)
        ? profileData.productCategories.filter(
            (item: unknown): item is string => typeof item === 'string'
          )
        : [];
      setProfile({
        uid: current.uid,
        role: profileData.role,
        name: profileData.name,
        companyName: profileData.companyName,
        email: current.email ?? '',
        phone: typeof profileData.phone === 'string' ? profileData.phone : '',
        industry: typeof profileData.industry === 'string' ? profileData.industry : '',
        location: typeof profileData.location === 'string' ? profileData.location : '',
        deliveryAddress: parseBuyerDeliveryAddress(profileData.deliveryAddress),
        shopAddress: typeof profileData.shopAddress === 'string' ? profileData.shopAddress : undefined,
        city: typeof profileData.city === 'string' ? profileData.city : undefined,
        state: typeof profileData.state === 'string' ? profileData.state : undefined,
        latitude:
          typeof profileData.latitude === 'number' && Number.isFinite(profileData.latitude)
            ? profileData.latitude
            : null,
        longitude:
          typeof profileData.longitude === 'number' && Number.isFinite(profileData.longitude)
            ? profileData.longitude
            : null,
        productCategories: categories,
        status: 'active',
        emailVerified: current.emailVerified,
        preferredLanguage: normalizeAppLanguage(profileData.preferredLanguage),
        createdAt: normalizeCreatedAt(profileData.createdAt),
      });
    } catch {
      // Preserve existing state on transient read failure.
    }
  };

  useEffect(() => {
    if (!firebaseUser || !profile || profile.role !== 'supplier' || profile.status !== 'active') {
      return;
    }
    let stopped = false;
    const sendHeartbeat = () => {
      if (stopped) return;
      void updateMyPresence({ status: 'online' }).catch(() => {});
    };
    sendHeartbeat();
    const timer = window.setInterval(sendHeartbeat, 90_000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [firebaseUser, profile?.uid, profile?.role, profile?.status]);

  const logout = async () => {
    // Invalidate pending profile requests before signing out.
    requestVersion.current++;
    if (profile?.role === 'supplier' && profile.status === 'active') {
      await updateMyPresence({ status: 'offline' }).catch(() => {});
    }

    setProfile(null);
    setFirebaseUser(null);
    setError(null);

    await signOut(auth);
  };

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        profile,
        loading,
        error,
        logout,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);

  if (!context) {
    throw new Error('useAuth must be used inside an AuthProvider');
  }

  return context;
}


/* PB_CLEAR_STALE_EMULATOR_TOKEN */
if (typeof window !== "undefined" && window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost") {
  window.addEventListener("unhandledrejection", (ev) => {
    const reason = ev?.reason as { code?: string; message?: string } | null;
    if (reason?.code === "auth/invalid-refresh-token" || String(reason?.message || "").includes("invalid-refresh-token")) {
      try {
        Object.keys(window.localStorage)
          .filter((k) => k.startsWith("firebase:authUser:"))
          .forEach((k) => window.localStorage.removeItem(k));
      } catch {}
    }
  });
}


/* PB_IDB_AUTH_TOKEN_SWEEPER */
function pbPurgeEmulatorAuthStorage() {
  if (typeof window === "undefined") return;
  const host = window.location.hostname;
  if (host !== "127.0.0.1" && host !== "localhost") return;
  try {
    Object.keys(window.localStorage)
      .filter((k) => k.startsWith("firebase:authUser:") || k.startsWith("firebase:host:"))
      .forEach((k) => window.localStorage.removeItem(k));
  } catch {}
  try {
    if (typeof indexedDB !== "undefined" && typeof indexedDB.deleteDatabase === "function") {
      indexedDB.deleteDatabase("firebaseLocalStorageDb");
    }
  } catch {}
}
