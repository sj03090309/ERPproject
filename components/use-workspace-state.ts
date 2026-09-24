'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { workspaceRequest, WORKSPACE_CHANGED } from '@/lib/security/api';
import type { WorkspaceState } from '@/lib/security/workspace';

const REFRESH_INTERVAL = 30_000;
type Snapshot = { companyId: string; state: WorkspaceState; readAt: number };
type Phase = 'loading' | 'refreshing' | 'ready' | 'offline' | 'error';

/** Read through the existing authenticated gateway. Polling never touches idle sessions. */
export function useWorkspaceState(companyId: string, enabled = true) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState('');
  const [phase, setPhase] = useState<Phase>('loading');
  const loader = useRef<(() => Promise<WorkspaceState | undefined>) | null>(null);
  const refresh = useCallback(() => loader.current?.() ?? Promise.resolve(undefined), []);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let inFlight: Promise<WorkspaceState | undefined> | null = null;
    let dirty = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;

    function schedule() {
      clearTimeout(timer);
      if (active && document.visibilityState === 'visible' && navigator.onLine) {
        timer = setTimeout(() => { void load(); }, REFRESH_INTERVAL * Math.min(4, 2 ** failures));
      }
    }

    function load(): Promise<WorkspaceState | undefined> {
      if (inFlight) return inFlight;
      clearTimeout(timer);
      if (!navigator.onLine) {
        setPhase('offline');
        return Promise.resolve(undefined);
      }
      setPhase('refreshing');
      inFlight = workspaceRequest<WorkspaceState>('state')
        .then(state => {
          if (active) {
            setSnapshot({ companyId, state, readAt: Date.now() });
            setError('');
            setPhase(navigator.onLine ? 'ready' : 'offline');
            failures = 0;
          }
          return active ? state : undefined;
        })
        .catch((cause: unknown) => {
          if (active) {
            setError(cause instanceof Error ? cause.message : '현황을 불러오지 못했습니다.');
            setPhase(navigator.onLine ? 'error' : 'offline');
            failures += 1;
          }
          return undefined;
        })
        .finally(() => {
          inFlight = null;
          if (active && dirty && document.visibilityState === 'visible') {
            dirty = false;
            void load();
          } else schedule();
        });
      return inFlight;
    }

    function changed() {
      if (document.visibilityState !== 'visible') { dirty = true; return; }
      if (inFlight) dirty = true;
      else { dirty = false; void load(); }
    }
    function visibility() {
      if (document.visibilityState === 'visible') changed();
      else clearTimeout(timer);
    }
    function offline() { clearTimeout(timer); setPhase('offline'); }

    loader.current = load;
    // Only the invalidation signal crosses tabs, never transaction data or credentials.
    let channel: BroadcastChannel | undefined;
    try {
      channel = new BroadcastChannel(WORKSPACE_CHANGED);
      channel.onmessage = changed;
    } catch { /* Polling also works where BroadcastChannel is unavailable. */ }
    window.addEventListener(WORKSPACE_CHANGED, changed);
    window.addEventListener('focus', changed);
    window.addEventListener('online', changed);
    window.addEventListener('offline', offline);
    document.addEventListener('visibilitychange', visibility);
    if (document.visibilityState === 'visible') void load();

    return () => {
      active = false;
      loader.current = null;
      clearTimeout(timer);
      channel?.close();
      window.removeEventListener(WORKSPACE_CHANGED, changed);
      window.removeEventListener('focus', changed);
      window.removeEventListener('online', changed);
      window.removeEventListener('offline', offline);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [companyId, enabled]);

  const current = snapshot?.companyId === companyId ? snapshot : null;
  return { state: current?.state ?? null, readAt: current?.readAt ?? null, error, phase, refresh };
}
