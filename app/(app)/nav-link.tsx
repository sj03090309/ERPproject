'use client';

import Link, { useLinkStatus } from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { NavigationIcon } from '@/components/navigation-icon';

function NavigationPending() {
  const { pending } = useLinkStatus();
  return <span className="nav-pending-dot" data-pending={pending || undefined} aria-hidden />;
}

export function NavLink({ href, children }: { href: string; children: ReactNode }) {
  const pathname = usePathname();
  const active = pathname === href || pathname.startsWith(`${href}/`);

  return (
    <Link
      href={href}
      prefetch={false}
      aria-current={active ? 'page' : undefined}
      data-active={active || undefined}
      className={
        active
          ? 'nav-link relative block whitespace-nowrap rounded-[10px] border border-accent/20 bg-accent-soft px-3.5 py-2.5 pr-8 text-[14px] font-semibold text-accent shadow-[0_1px_2px_rgb(18_34_49/4%)]'
          : 'nav-link relative block whitespace-nowrap rounded-[10px] border border-transparent px-3.5 py-2.5 pr-8 text-[14px] font-medium text-muted hover:border-line hover:bg-surface hover:text-foreground'
      }
    >
      <span className="flex items-center gap-3"><NavigationIcon name={href.slice(1)} />{children}</span>
      <NavigationPending />
    </Link>
  );
}
