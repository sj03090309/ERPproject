'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

export function NavLink({ href, children }: { href: string; children: ReactNode }) {
  const pathname = usePathname();
  const active = pathname === href || pathname.startsWith(`${href}/`);

  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      className={
        active
          ? 'block whitespace-nowrap rounded-xl bg-accent-soft px-3.5 py-2.5 text-[14px] font-semibold text-accent'
          : 'block whitespace-nowrap rounded-xl px-3.5 py-2.5 text-[14px] font-medium text-muted transition-colors hover:bg-background hover:text-foreground'
      }
    >
      {children}
    </Link>
  );
}
