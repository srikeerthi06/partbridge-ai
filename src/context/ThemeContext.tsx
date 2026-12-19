import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';

export type ThemeMode = 'night' | 'day';

const THEME_STORAGE_KEY = 'partbridge.themeMode';

interface ThemeContextValue {
  theme: ThemeMode;
  isDay: boolean;
  setTheme: (next: ThemeMode) => void;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: 'night',
  isDay: false,
  setTheme: () => {},
  toggleTheme: () => {},
});

function readStoredTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'night';
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    return raw === 'day' ? 'day' : 'night';
  } catch {
    return 'night';
  }
}

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [theme, setThemeState] = useState<ThemeMode>(() => readStoredTheme());

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.classList.toggle('dark', theme === 'night');
    document.body.classList.toggle('day-mode', theme === 'day');
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage quota or private-mode restrictions.
    }
  }, [theme]);

  const setTheme = useCallback((next: ThemeMode) => {
    setThemeState(next === 'day' ? 'day' : 'night');
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => (prev === 'night' ? 'day' : 'night'));
  }, []);

  return (
    <ThemeContext.Provider value={{ theme, isDay: theme === 'day', setTheme, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
};

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
