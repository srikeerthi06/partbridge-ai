import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useAuth } from './AuthContext';
import { updateMyLanguagePreference } from '../firebase/functions';
import {
  AppLanguage,
  DEFAULT_LANGUAGE,
  isAppLanguage,
  isBackendSupportedLanguage,
  normalizeAppLanguage,
} from '../utils/languages';
import { translateUi } from '../utils/uiTranslations';

const LANGUAGE_STORAGE_KEY = 'partbridge.preferredLanguage';

interface LanguageContextValue {
  language: AppLanguage;
  savingLanguage: boolean;
  languageError: string | null;
  setLanguage: (nextLanguage: AppLanguage) => Promise<void>;
  t: (key: string, fallback?: string) => string;
}

const LanguageContext = createContext<LanguageContextValue>({
  language: DEFAULT_LANGUAGE,
  savingLanguage: false,
  languageError: null,
  setLanguage: async () => {},
  t: (key, fallback) => translateUi(DEFAULT_LANGUAGE, key, fallback),
});

function readStoredLanguage(): AppLanguage | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    return isAppLanguage(raw) ? raw : null;
  } catch {
    return null;
  }
}

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { firebaseUser, profile } = useAuth();
  const [language, setLanguageState] = useState<AppLanguage>(() => readStoredLanguage() ?? DEFAULT_LANGUAGE);
  const [savingLanguage, setSavingLanguage] = useState(false);
  const [languageError, setLanguageError] = useState<string | null>(null);
  const hydratedUidRef = useRef<string | null>(null);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = language;
    }
  }, [language]);

  useEffect(() => {
    const uid = profile?.uid ?? null;
    if (!uid) {
      hydratedUidRef.current = null;
      return;
    }
    if (hydratedUidRef.current === uid) {
      return;
    }
    hydratedUidRef.current = uid;
    // Prefer an explicit localStorage selection (supports all 9 UI languages including ta/kn/gu/bn/pa).
    const stored = readStoredLanguage();
    const accountLang = stored ?? normalizeAppLanguage(profile?.preferredLanguage, DEFAULT_LANGUAGE);
    setLanguageState(accountLang);
    try {
      window.localStorage.setItem(LANGUAGE_STORAGE_KEY, accountLang);
    } catch {
      // Ignore storage quota or private browsing errors.
    }
  }, [profile?.uid, profile?.preferredLanguage]);

  const setLanguage = useCallback(
    async (nextRaw: AppLanguage) => {
      const next = normalizeAppLanguage(nextRaw, DEFAULT_LANGUAGE);
      setLanguageState(next);
      setLanguageError(null);
      try {
        window.localStorage.setItem(LANGUAGE_STORAGE_KEY, next);
      } catch {
        // Ignore storage errors.
      }
      if (!firebaseUser || !isBackendSupportedLanguage(next)) {
        return;
      }
      setSavingLanguage(true);
      try {
        await updateMyLanguagePreference({ preferredLanguage: next });
      } catch {
        // Keep the user's selected UI language active in browser storage even if backend sync fails.
        setLanguageError('Language switched locally. Could not sync preference to your account.');
      } finally {
        setSavingLanguage(false);
      }
    },
    [firebaseUser],
  );

  const t = useCallback(
    (key: string, fallback?: string) => translateUi(language, key, fallback),
    [language],
  );

  return (
    <LanguageContext.Provider value={{ language, savingLanguage, languageError, setLanguage, t }}>
      {children}
    </LanguageContext.Provider>
  );
};

export function useLanguage(): LanguageContextValue {
  return useContext(LanguageContext);
}
