'use client';

import { usePathname } from 'next/navigation';
import { useRef, type ReactNode } from 'react';
import { NavigationIcon } from '@/components/navigation-icon';

/** 하단 탭 막대의 '전체 메뉴'. 위로 펼쳐지는 시트이며 바깥을 누르거나 Esc 로 닫는다. */
export function MobileNavigation({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  const pathname = usePathname();
  const detailsRef = useRef<HTMLDetailsElement>(null);

  function close() {
    if (detailsRef.current?.open) {
      detailsRef.current.open = false;
      detailsRef.current.querySelector('summary')?.focus();
    }
  }

  return (
    <details
      key={pathname}
      ref={detailsRef}
      className="mobile-navigation"
      // The backdrop is this element's ::before, so a tap outside the sheet targets details itself.
      onClick={(event) => { if (event.target === detailsRef.current) close(); }}
      onKeyDown={(event) => { if (event.key === 'Escape') close(); }}
    >
      <summary className="tab-link">
        <span className="tab-link-icon"><NavigationIcon name="menu" /></span>
        <span className="tab-link-label">전체 메뉴</span>
      </summary>
      <div className="mobile-sheet">
        <nav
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
        {footer}
      </div>
    </details>
  );
}
