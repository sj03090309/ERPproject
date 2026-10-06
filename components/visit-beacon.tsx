'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';

let lastSent = { path: '', at: 0 };

/**
 * 화면을 연 사실만 같은 출처의 /api/visit 로 알린다. 경로 외에는 보내지 않고, 로그인 쿠키도 붙이지 않는다.
 * 브라우저의 추적 거부(GPC·Do Not Track)를 켠 방문은 세지 않는다. 운영자 화면은 서버에서 제외한다.
 */
export function VisitBeacon() {
  const pathname = usePathname();
  useEffect(() => {
    if (!pathname) return;
    const navigatorPrivacy = navigator as Navigator & { globalPrivacyControl?: boolean };
    if (navigatorPrivacy.globalPrivacyControl === true || navigator.doNotTrack === '1') return;
    const now = Date.now();
    // React 개발 모드의 effect 재실행·같은 화면 새 렌더를 한 번으로 센다.
    if (lastSent.path === pathname && now - lastSent.at < 3000) return;
    lastSent = { path: pathname, at: now };
    void fetch('/api/visit', {
      method: 'POST',
      body: JSON.stringify({ path: pathname }),
      headers: { 'Content-Type': 'application/json' },
      credentials: 'omit',
      keepalive: true,
      cache: 'no-store',
    }).catch(() => {});
  }, [pathname]);
  return null;
}
