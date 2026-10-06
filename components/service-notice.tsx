'use client';

import { useEffect, useState } from 'react';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';

type Notice = { id: number; message: string; tone: 'info' | 'warning' };

const DISMISSED_KEY = 'moarc-notice-dismissed';

function readNotice(value: unknown): Notice | null {
  if (!value || typeof value !== 'object') return null;
  const notice = value as Record<string, unknown>;
  if (typeof notice.id !== 'number' || typeof notice.message !== 'string' || notice.message.length > 200) return null;
  if (notice.tone !== 'info' && notice.tone !== 'warning') return null;
  return { id: notice.id, message: notice.message, tone: notice.tone };
}

/**
 * 운영자가 올린 서비스 공지(점검·장애 안내). 화면을 처음 열 때 한 번만 묻고, 닫으면 이 탭에서는 같은 공지를 다시 띄우지 않는다.
 * 공지는 운영자가 쓴 한 줄 글뿐이며 React 가 글자로만 그린다.
 */
export function ServiceNotice({ className = '' }: { className?: string }) {
  const [notice, setNotice] = useState<Notice | null>(null);
  useEffect(() => {
    let cancelled = false;
    createSupabaseBrowserClient().rpc('platform_notice').then(({ data, error }) => {
      const next = error ? null : readNotice(data);
      if (cancelled || !next) return;
      try { if (sessionStorage.getItem(DISMISSED_KEY) === String(next.id)) return; } catch { /* 저장소를 막아도 공지는 보인다 */ }
      setNotice(next);
    }, () => {});
    return () => { cancelled = true; };
  }, []);
  if (!notice) return null;
  return (
    <div role="status" className={`service-notice ${className}`} data-tone={notice.tone}>
      <span className="service-notice-label">{notice.tone === 'warning' ? '점검·장애 안내' : '서비스 공지'}</span>
      <p className="min-w-0 flex-1">{notice.message}</p>
      <button
        type="button"
        aria-label="공지 닫기"
        onClick={() => {
          try { sessionStorage.setItem(DISMISSED_KEY, String(notice.id)); } catch { /* 이번 화면에서만 닫는다 */ }
          setNotice(null);
        }}
      >
        닫기
      </button>
    </div>
  );
}
