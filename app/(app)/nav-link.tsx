'use client';

import Link, { useLinkStatus } from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { NavigationIcon } from '@/components/navigation-icon';

function NavigationPending() {
  const { pending } = useLinkStatus();
  return <span className="nav-pending-dot" data-pending={pending || undefined} aria-hidden />;
}

/**
 * list: 사이드바·전체 메뉴의 한 줄 메뉴.
 * tab: 모바일 하단 탭(아이콘 위, 글자 아래). iOS 앱 탭 막대와 같은 형태다.
 */
export function NavLink({ href, children, variant = 'list' }: { href: string; children: ReactNode; variant?: 'list' | 'tab' }) {
  const pathname = usePathname();
  const active = pathname === href || pathname.startsWith(`${href}/`);

  if (variant === 'tab') {
    return (
      <Link href={href} prefetch={false} aria-current={active ? 'page' : undefined} data-active={active || undefined} className="tab-link">
        <span className="tab-link-icon"><NavigationIcon name={href.slice(1)} /></span>
        <span className="tab-link-label">{children}</span>
        <NavigationPending />
      </Link>
    );
  }

  return (
    <Link
      href={href}
      prefetch={false}
      aria-current={active ? 'page' : undefined}
      data-active={active || undefined}
      className={
        active
          ? 'nav-link relative block whitespace-nowrap rounded-[10px] border border-accent/20 bg-accent-soft px-3.5 py-2.5 pr-8 text-[16px] font-semibold text-accent'
          : 'nav-link relative block whitespace-nowrap rounded-[10px] border border-transparent px-3.5 py-2.5 pr-8 text-[16px] font-medium text-foreground hover:border-line hover:bg-surface'
      }
    >
      <span className="flex items-center gap-3"><NavigationIcon name={href.slice(1)} />{children}</span>
      <NavigationPending />
    </Link>
  );
}
