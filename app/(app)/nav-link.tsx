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
      className={
        active
          ? 'inline-block border-b-2 border-accent px-3 py-2 text-[13px] font-semibold text-accent'
          : 'inline-block border-b-2 border-transparent px-3 py-2 text-[13px] font-medium text-muted hover:text-foreground'
      }
    >
      {children}
    </Link>
  );
}
