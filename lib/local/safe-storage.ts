/**
 * Safari private browsing, strict content blockers, and managed browser policy
 * can expose Web Storage while still throwing on access. Keep those failures
 * local so an optional readiness marker never blocks the encrypted vault.
 */
export function readLocalStorage(key: string): { available: boolean; value: string | null } {
  if (typeof window === 'undefined') return { available: false, value: null };
  try {
    return { available: true, value: window.localStorage.getItem(key) };
  } catch {
    return { available: false, value: null };
  }
}

export function writeLocalStorage(key: string, value: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}
