import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useAuth } from './AuthContext';
import { updateMyLanguagePreference } from '../firebase/functions';
import { AppLanguage, DEFAULT_LANGUAGE, isAppLanguage, normalizeAppLanguage } from '../utils/languages';

const LANGUAGE_STORAGE_KEY = 'partbridge.preferredLanguage';

interface LanguageContextValue {
  language: AppLanguage;
  savingLanguage: boolean;
  languageError: string | null;
  setLanguage: (nextLanguage: AppLanguage) => Promise<void>;
}

const LanguageContext = createContext<LanguageContextValue>({
  language: DEFAULT_LANGUAGE,
  savingLanguage: false,
  languageError: null,
  setLanguage: async () => {},
});

function readStoredLanguage(): AppLanguage {
  if (typeof window === 'undefined') return DEFAULT_LANGUAGE;
  try {
    const raw = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    return isAppLanguage(raw) ? raw : DEFAULT_LANGUAGE;
  } catch {
    return DEFAULT_LANGUAGE;
  }
}

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { firebaseUser, profile } = useAuth();
  const [language, setLanguageState] = useState<AppLanguage>(() => readStoredLanguage());
  const [savingLanguage, setSavingLanguage] = useState(false);
  const [languageError, setLanguageError] = useState<string | null>(null);
  const hydratedUidRef = useRef<string | null>(null);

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
    const accountLang = normalizeAppLanguage(profile?.preferredLanguage, DEFAULT_LANGUAGE);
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
      const previous = language;
      setLanguageState(next);
      setLanguageError(null);
      try {
        window.localStorage.setItem(LANGUAGE_STORAGE_KEY, next);
      } catch {
        // Ignore storage errors.
      }
      if (!firebaseUser) {
        return;
      }
      setSavingLanguage(true);
      try {
        await updateMyLanguagePreference({ preferredLanguage: next });
      } catch {
        setLanguageState(previous);
        try {
          window.localStorage.setItem(LANGUAGE_STORAGE_KEY, previous);
        } catch {
          // Ignore storage errors.
        }
        setLanguageError('Unable to save language preference to your account. Please try again.');
      } finally {
        setSavingLanguage(false);
      }
    },
    [firebaseUser, language],
  );

  return (
    <LanguageContext.Provider value={{ language, savingLanguage, languageError, setLanguage }}>
      {children}
    </LanguageContext.Provider>
  );
};

export function useLanguage(): LanguageContextValue {
  return useContext(LanguageContext);
}
