'use client';

import { useCallback, useSyncExternalStore } from 'react';
import { preferenceSnapshot } from '@/lib/browser-preferences';

function subscribe(changed: () => void) {
  window.addEventListener('storage', changed); window.addEventListener('moarc:preferences', changed);
  return () => { window.removeEventListener('storage', changed); window.removeEventListener('moarc:preferences', changed); };
}
const serverSnapshot = () => null;
export function usePreference<T>(key: string, fallback: T, valid: (value: unknown) => value is T): T {
  const raw = useSyncExternalStore(subscribe, useCallback(() => preferenceSnapshot(key), [key]), serverSnapshot);
  try { const value: unknown = raw ? JSON.parse(raw) : null; return valid(value) ? value : fallback; } catch { return fallback; }
}
