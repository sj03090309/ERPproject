'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import { safeReturnPath } from '@/lib/security/return-path';
import { sessionTouchSchema } from '@/lib/security/session';

const ACTIVITY_THROTTLE_MS = 60_000;
const WARNING_MS = 2 * 60_000;

/** A warning and honest activity signal; the database is the authority. */
export function SessionGuard() {
  const router = useRouter();
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [warning, setWarning] = useState(false);
  const lastTouch = useRef(0);
  const touching = useRef(false);
  const ending = useRef(false);
  const mounted = useRef(false);

  const expire = useCallback(async () => {
    if (!mounted.current || ending.current) return;
    ending.current = true;
    try {
      await createSupabaseBrowserClient().auth.signOut({ scope: 'local' });
    } finally {
      // The database has already denied the session even if Auth is offline.
      const next = safeReturnPath(location.pathname + location.search);
      router.replace(`/login?error=session_expired${next ? `&next=${encodeURIComponent(next)}` : ''}`);
    }
  }, [router]);

  const touch = useCallback(async (force = false) => {
    if (!mounted.current || ending.current || touching.current) return;
    const now = Date.now();
    if (!force && now - lastTouch.current < ACTIVITY_THROTTLE_MS) return;
    lastTouch.current = now;
    touching.current = true;
    try {
      const { data, error } = await createSupabaseBrowserClient().rpc('security_session_touch');
      if (!mounted.current) return;
      // A route change or brief connection loss can cancel this request. It
      // does not prove expiry; the database still rejects any expired access.
      if (error) return;
      const result = sessionTouchSchema.safeParse(data);
      if (!result.success || !result.data.active) {
        await expire();
        return;
      }
      lastTouch.current = Date.now();
      const offset = Date.now() - Date.parse(result.data.serverNow);
      setExpiresAt(Math.min(
        Date.parse(result.data.idleExpiresAt),
        Date.parse(result.data.absoluteExpiresAt),
      ) + offset);
      setWarning(false);
    } catch {
      // Network failures are not an expiry decision. The next activity retries.
    } finally {
      touching.current = false;
    }
  }, [expire]);

  useEffect(() => {
    mounted.current = true;
    const initialTouch = window.setTimeout(() => { void touch(true); }, 0);
    const onActivity = () => { void touch(); };
    window.addEventListener('pointerdown', onActivity, { passive: true });
    window.addEventListener('keydown', onActivity);
    window.addEventListener('scroll', onActivity, { passive: true });
    return () => {
      mounted.current = false;
      window.clearTimeout(initialTouch);
      window.removeEventListener('pointerdown', onActivity);
      window.removeEventListener('keydown', onActivity);
      window.removeEventListener('scroll', onActivity);
    };
  }, [touch]);

  useEffect(() => {
    if (expiresAt === null) return;
    const check = () => {
      const remaining = expiresAt - Date.now();
      if (remaining <= 0) void expire();
      else setWarning(remaining <= WARNING_MS);
    };
    check();
    const timer = window.setInterval(check, 15_000);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [expiresAt, expire]);

  if (!warning) return null;
  return (
    <div role="alert" aria-labelledby="session-warning-title"
      aria-describedby="session-warning-description"
      className="fixed inset-x-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-[100] mx-auto max-w-sm rounded-xl border border-line bg-surface p-5 text-foreground shadow-2xl lg:bottom-6">
      <h2 id="session-warning-title" className="text-[16px] font-bold">곧 자동으로 로그아웃됩니다</h2>
      <p id="session-warning-description" className="mt-2 text-[14px] leading-5 text-muted">
        계정을 안전하게 보호하기 위해 세션이 만료됩니다. 작업을 계속하려면 아래 버튼을 눌러 주세요.
      </p>
      <div className="mt-4 flex gap-2">
        <button type="button" onClick={() => void touch(true)}
          className="min-h-11 flex-1 rounded-lg bg-accent px-4 text-[14px] font-semibold text-accent-foreground">
          계속 작업
        </button>
        <button type="button" onClick={() => void expire()}
          className="min-h-11 rounded-lg border border-line px-4 text-[14px] font-semibold">
          로그아웃
        </button>
      </div>
    </div>
  );
}
