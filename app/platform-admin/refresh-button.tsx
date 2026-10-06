'use client';

import { useRouter } from 'next/navigation';
import { useTransition } from 'react';

/** 화면을 다시 그려 최신 집계를 받는다. 조회는 분당 횟수 제한과 감사 기록을 그대로 거친다. */
export function RefreshButton() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      className="admin-button admin-button--ghost"
      disabled={pending}
      onClick={() => start(() => router.refresh())}
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={pending ? 'animate-spin' : ''}><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" /></svg>
      {pending ? '불러오는 중…' : '새로고침'}
    </button>
  );
}
