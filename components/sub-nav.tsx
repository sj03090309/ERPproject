'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAppPath } from '@/components/app-path';

/** 한 메뉴 안의 작은 탭(예: 장부의 거래 · 품목 · 거래처 · 서류). 각 탭은 주소가 있는 화면이라 뒤로 가기가 그대로 동작한다. */
export function SubNav({ label, items }: { label: string; items: { href: string; label: string; match?: string[] }[] }) {
  const pathname = usePathname();
  const path = useAppPath();
  return <nav className="subnav" aria-label={label}>
    {items.map(item => {
      const active = [item.href, ...(item.match ?? [])].map(path).includes(pathname);
      return <Link key={item.href} href={path(item.href)} prefetch={false} aria-current={active ? 'page' : undefined}>{item.label}</Link>;
    })}
  </nav>;
}
