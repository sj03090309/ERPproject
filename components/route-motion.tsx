'use client';

import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

/**
 * 앱 셸은 유지하고 업무 본문만 짧게 전환한다.
 * 경로가 바뀔 때만 새 요소를 만들기 때문에 입력이나 필터 변경에는 불필요한
 * 애니메이션을 반복하지 않는다.
 */
export function RouteMotion({ children }: { children: ReactNode }) {
  const pathname = usePathname();

  return (
    <div key={pathname} className="route-motion">
      {children}
    </div>
  );
}
