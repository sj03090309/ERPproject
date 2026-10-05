'use client';

import Link, { useLinkStatus } from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { NavigationIcon } from '@/components/navigation-icon';

function NavigationPending() {
  const { pending } = useLinkStatus();
  return <span className="nav-pending-dot" data-pending={pending || undefined} aria-hidden />;
}

/** 이 메뉴가 맡는 화면인가. 장부처럼 한 메뉴 아래 여러 화면(품목·거래처·서류)이 있으면 match 로 함께 표시한다. */
export function isActivePath(pathname: string, href: string, match: string[] = []) {
  return [href, ...match].some(path => pathname === path || pathname.startsWith(`${path}/`));
}

/**
 * list: 사이드바의 한 줄 메뉴.
 * tab: 휴대폰 하단 탭(아이콘 위, 글자 아래). iOS 앱 탭 막대와 같은 형태다.
 */
export function NavLink({ href, children, icon, match, variant = 'list' }: { href: string; children: ReactNode; icon: string; match?: string[]; variant?: 'list' | 'tab' }) {
  const pathname = usePathname();
  const active = isActivePath(pathname, href, match);

  if (variant === 'tab') {
    return (
      <Link href={href} prefetch={false} aria-current={active ? 'page' : undefined} data-active={active || undefined} className="tab-link">
        <span className="tab-link-icon"><NavigationIcon name={icon} /></span>
        <span className="tab-link-label">{children}</span>
        <NavigationPending />
      </Link>
    );
  }

  return (
    <Link href={href} prefetch={false} aria-current={active ? 'page' : undefined} data-active={active || undefined} className="nav-link relative block whitespace-nowrap">
      <span className="flex items-center gap-3"><NavigationIcon name={icon} />{children}</span>
      <NavigationPending />
    </Link>
  );
}
