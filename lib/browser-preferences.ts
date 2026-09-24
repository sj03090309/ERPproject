/** Device preferences only. Never store credentials, document data, or plaintext drafts here. */
const unavailableStorage = new Map<string, string | null>();
export function preferenceSnapshot(key: string): string | null {
  if (unavailableStorage.has(key)) return unavailableStorage.get(key) ?? null;
  try { return localStorage.getItem(key); } catch { return null; }
}
export function readPreference<T>(key: string, fallback: T, valid: (value: unknown) => value is T): T {
  try { const raw = preferenceSnapshot(key); if (!raw) return fallback; const value: unknown = JSON.parse(raw); return valid(value) ? value : fallback; } catch { return fallback; }
}
export function writePreference(key: string, value: unknown): boolean {
  let persisted = true;
  const raw = value === null ? null : JSON.stringify(value);
  try { if (raw === null) localStorage.removeItem(key); else localStorage.setItem(key, raw); unavailableStorage.delete(key); } catch { unavailableStorage.set(key, raw); persisted = false; }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('moarc:preferences'));
  return persisted;
}
