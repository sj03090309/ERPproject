'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { readPreference, writePreference } from '@/lib/browser-preferences';

import { usePreference } from './use-preference';

type Menu = { href: string; label: string };
type Saved = { favorites: string[]; recent: string[] };
export function WorkspaceShortcuts({ scope, menus, placement = 'down' }: { scope: string; menus: Menu[]; placement?: 'down' | 'up' }) {
  const path = usePathname();
  const storageKey = `moarc:shortcuts:v1:${scope}`;
  const valid = (value: unknown): value is Saved => {
    if (!value || typeof value !== 'object') return false;
    const data = value as Saved;
    return [data.favorites, data.recent].every(list => Array.isArray(list) && list.length <= 12 && list.every(href => menus.some(menu => menu.href === href)));
  };
  const saved = usePreference(storageKey, { favorites: [], recent: [] } as Saved, valid);
  useEffect(() => {
    const read = () => readPreference(storageKey, { favorites: [], recent: [] } as Saved, (value): value is Saved => {
      if (!value || typeof value !== 'object') return false;
      const data = value as Saved;
      return [data.favorites, data.recent].every(list => Array.isArray(list) && list.length <= 12 && list.every(href => menus.some(menu => menu.href === href)));
    });
    const current = read();
    const next = { ...current, recent: menus.some(menu => menu.href === path) ? [path, ...current.recent.filter(href => href !== path)].slice(0, 4) : current.recent };
    writePreference(storageKey, next);
  }, [storageKey, path, menus]);
  const favorite = saved.favorites.includes(path);
  function toggle() {
    const next = { ...saved, favorites: favorite ? saved.favorites.filter(href => href !== path) : [...saved.favorites, path].slice(0, 12) };
    writePreference(storageKey, next);
  }
  return <details className="relative text-[13px]">
    <summary className="flex min-h-11 cursor-pointer items-center gap-1.5 rounded-lg px-2 hover:bg-background"><span aria-hidden="true">☆</span>빠른 이동</summary>
    <div className={`absolute z-40 w-52 rounded-xl border border-line bg-surface p-3 text-foreground shadow-[var(--shadow-float)] sm:w-64 ${placement === 'up' ? 'bottom-full left-0 mb-2' : 'right-0 mt-2'}`}>
      <button type="button" className="min-h-11 w-full rounded-lg bg-accent-soft px-3 text-left text-accent" aria-pressed={favorite} onClick={toggle}>{favorite ? '★ 즐겨찾기에서 빼기' : '☆ 이 화면 즐겨찾기'}</button>
      {([['즐겨찾기', saved.favorites], ['최근 방문', saved.recent]] as const).map(([label, paths]) => <div key={label} className="mt-3"><p className="px-2 text-[12px] text-muted">{label}</p>{paths.length ? paths.map(href => <Link key={href} prefetch={false} href={href} className="flex min-h-11 items-center rounded-lg px-2 hover:bg-background" onClick={event => { event.currentTarget.closest('details')?.removeAttribute('open'); }}>{menus.find(menu => menu.href === href)?.label}</Link>) : <p className="px-2 py-3 text-muted">아직 저장한 화면이 없습니다.</p>}</div>)}
    </div>
  </details>;
}
