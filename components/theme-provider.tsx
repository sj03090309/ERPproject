'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { THEME_COOKIE, type ThemePreference } from '@/lib/theme';

type ThemeContextValue = {
  preference: ThemePreference;
  setPreference: (preference: ThemePreference) => void;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

function applyTheme(preference: ThemePreference) {
  const root = document.documentElement;
  root.dataset.themePreference = preference;
  if (preference === 'system') delete root.dataset.theme;
  else root.dataset.theme = preference;
}

function persistTheme(preference: ThemePreference) {
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${THEME_COOKIE}=${preference}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
}

export function ThemeProvider({
  initialPreference,
  children,
}: {
  initialPreference: ThemePreference;
  children: ReactNode;
}) {
  const [preference, setPreferenceState] = useState(initialPreference);

  useEffect(() => {
    applyTheme(preference);
  }, [preference]);

  const setPreference = useCallback((next: ThemePreference) => {
    if (next === preference) return;

    const update = () => {
      applyTheme(next);
      persistTheme(next);
      setPreferenceState(next);
    };

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion || typeof document.startViewTransition !== 'function') {
      update();
      return;
    }

    const root = document.documentElement;
    root.dataset.themeTransition = 'true';
    const transition = document.startViewTransition(update);
    void transition.finished.finally(() => {
      delete root.dataset.themeTransition;
    });
  }, [preference]);

  const value = useMemo<ThemeContextValue>(() => ({ preference, setPreference }), [preference, setPreference]);

  return <ThemeContext value={value}>{children}</ThemeContext>;
}

export function useTheme(): ThemeContextValue {
  const value = useContext(ThemeContext);
  if (!value) throw new Error('ThemeProvider is required');
  return value;
}
