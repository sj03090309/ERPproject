'use client';

import { usePathname } from 'next/navigation';
import { useRef, type ReactNode } from 'react';

export function MobileNavigation({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const detailsRef = useRef<HTMLDetailsElement>(null);

  return (
    <details key={pathname} ref={detailsRef} className="mobile-navigation px-4 pb-3">
      <summary className="cursor-pointer text-[13px] font-semibold text-accent">업무 메뉴</summary>
      <nav
        className="max-h-[50dvh] overflow-y-auto overscroll-contain pt-2"
        aria-label="주요 메뉴"
        onClick={(event) => {
          // Also close when choosing the page already open. Native details keeps
          // this menu keyboard-accessible and usable before hydration.
          if (event.target instanceof Element && event.target.closest('a') && detailsRef.current) {
            detailsRef.current.open = false;
          }
        }}
      >
        {children}
      </nav>
    </details>
  );
}
