import React, {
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
import { AuthUserProfile } from '../types';

interface AuthContextValue {
  firebaseUser: User | null;
  profile: AuthUserProfile | null;
  loading: boolean;
  error: string | null;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(
  undefined
);

interface AuthProviderProps {
  children: ReactNode;
}

const VALID_ROLES = ['buyer', 'supplier'] as const;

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
          productCategories: categories,
          status: 'active',
          emailVerified: user.emailVerified,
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

  const logout = async () => {
    // Invalidate pending profile requests before signing out.
    requestVersion.current++;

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
