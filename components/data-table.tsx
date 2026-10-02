'use client';

import { Children, Fragment, cloneElement, isValidElement, useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { writePreference } from '@/lib/browser-preferences';
import { usePreference } from './use-preference';
import { Button, Input, Select, Table } from './ui';

type Preferences = { order: number[]; hidden: number[]; widths: Record<string, number>; pageSize: number; sort: 'original' | 'asc' | 'desc' };
type Cell = ReactElement<{ children?: ReactNode; style?: React.CSSProperties; colSpan?: number }>;
const flatten = (nodes: ReactNode): ReactNode[] => Children.toArray(nodes).flatMap(node => isValidElement<{ children: ReactNode }>(node) && node.type === Fragment ? flatten(node.props.children) : [node]);
const textOf = (node: ReactNode): string => typeof node === 'string' || typeof node === 'number' ? String(node) : isValidElement<{ children?: ReactNode }>(node) ? flatten(node.props.children).map(textOf).join(' ') : '';

export function DataTable({ storageKey, head, children }: { storageKey: string; head: ReactNode; children: ReactNode }) {
  const headings = flatten(head).filter(isValidElement) as Cell[];
  const initial: Preferences = { order: headings.map((_, index) => index), hidden: [], widths: {}, pageSize: 20, sort: 'original' };
  const preferences = usePreference(storageKey, initial, (value): value is Preferences => {
      if (!value || typeof value !== 'object') return false;
      const p = value as Preferences;
      return Array.isArray(p.order) && p.order.length === headings.length && new Set(p.order).size === headings.length && p.order.every(index => Number.isInteger(index) && index >= 0 && index < headings.length)
        && Array.isArray(p.hidden) && p.hidden.every(index => p.order.includes(index)) && p.hidden.length < headings.length
        && !!p.widths && typeof p.widths === 'object' && Object.values(p.widths).every(width => Number.isFinite(width) && width >= 100 && width <= 480)
        && [10, 20, 50, 100].includes(p.pageSize) && ['original', 'asc', 'desc'].includes(p.sort);
  });
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const position = useRef({ page: 0, top: 0, left: 0 });
  useEffect(() => {
    const key = `${storageKey}:position`;
    let ready = false;
    const frame = requestAnimationFrame(() => {
      try {
        const stored = JSON.parse(sessionStorage.getItem(key) ?? 'null');
        if (stored && ['page', 'top', 'left'].every(key => Number.isInteger(stored[key]) && stored[key] >= 0)) {
          position.current = stored; setPage(stored.page);
          window.scrollTo({ top: stored.top, behavior: 'instant' });
          root.current?.querySelector('.ui-table')?.scrollTo({ left: stored.left, behavior: 'instant' });
        }
      } catch { /* Storage is optional. */ }
      ready = true;
    });
    const save = () => {
      if (!ready) return;
      position.current = { ...position.current, top: Math.round(window.scrollY), left: Math.round(root.current?.querySelector('.ui-table')?.scrollLeft ?? 0) };
      try { sessionStorage.setItem(key, JSON.stringify(position.current)); } catch { /* Keep working without storage. */ }
    };
    window.addEventListener('scroll', save, { passive: true });
    const table = root.current?.querySelector('.ui-table');
    table?.addEventListener('scroll', save, { passive: true });
    return () => { cancelAnimationFrame(frame); window.removeEventListener('scroll', save); table?.removeEventListener('scroll', save); };
  }, [storageKey]);
  const rows = flatten(children).filter(isValidElement) as Cell[];
  const filtered = query.trim() ? rows.filter(row => textOf(row).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())) : rows;
  const collator = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' });
  const sorted = preferences.sort === 'original' ? filtered : filtered.toSorted((left, right) => {
    const first = (row: Cell) => textOf(flatten(row.props.children)[0]);
    return collator.compare(first(left), first(right)) * (preferences.sort === 'desc' ? -1 : 1);
  });
  const lastPage = Math.max(0, Math.ceil(sorted.length / preferences.pageSize) - 1);
  const currentPage = Math.min(page, lastPage);
  const columns = preferences.order.filter(index => !preferences.hidden.includes(index));
  function update(next: Preferences) { go(0); writePreference(storageKey, next); }
  function go(next: number) { setPage(next); position.current.page = next; try { sessionStorage.setItem(`${storageKey}:position`, JSON.stringify(position.current)); } catch { /* No persistence; table still works. */ } }
  function move(index: number, offset: number) {
    const order = [...preferences.order]; const position = order.indexOf(index); const next = position + offset;
    if (next < 0 || next >= order.length) return;
    [order[position], order[next]] = [order[next], order[position]]; update({ ...preferences, order });
  }
  return <div ref={root} className="space-y-3">
    <div className="flex flex-wrap items-center gap-2">
      <Input aria-label="목록 검색" placeholder="이 목록에서 검색" value={query} onChange={event => { setQuery(event.target.value); go(0); }} className="flex-1 basis-36" style={{ width: 'auto', minWidth: 120 }} />
      <Select aria-label="목록 정렬" value={preferences.sort} onChange={event => update({ ...preferences, sort: event.target.value as Preferences['sort'] })} style={{ width: 'auto', maxWidth: 192 }}>
        <option value="original">기본 순서</option><option value="asc">{textOf(headings[0])} 오름차순</option><option value="desc">{textOf(headings[0])} 내림차순</option>
      </Select>
      <details className="text-[13px] open:basis-full">
        <summary className="flex min-h-11 w-fit cursor-pointer items-center rounded-lg border border-line bg-surface px-3">표 표시 설정</summary>
        <div className="mt-2 grid max-h-[60vh] grid-cols-1 gap-3 overflow-y-auto rounded-xl border border-line bg-surface p-3 sm:grid-cols-2">
          <p className="text-muted sm:col-span-2">표시할 열과 순서·너비를 정하세요.</p>
          {preferences.order.map((index, position) => <div key={index} className="flex flex-wrap items-center gap-1 border-b border-line pb-2">
            <label className="flex min-h-11 flex-1 items-center gap-2"><input type="checkbox" aria-label={`${textOf(headings[index])} 열 표시`} checked={!preferences.hidden.includes(index)} disabled={!preferences.hidden.includes(index) && columns.length === 1} onChange={event => update({ ...preferences, hidden: event.target.checked ? preferences.hidden.filter(value => value !== index) : [...preferences.hidden, index] })} />{textOf(headings[index])}</label>
            <button type="button" className="min-h-11 min-w-11 rounded hover:bg-background disabled:opacity-30" aria-label={`${textOf(headings[index])} 열 앞으로`} disabled={position === 0} onClick={() => move(index, -1)}>←</button>
            <button type="button" className="min-h-11 min-w-11 rounded hover:bg-background disabled:opacity-30" aria-label={`${textOf(headings[index])} 열 뒤로`} disabled={position === preferences.order.length - 1} onClick={() => move(index, 1)}>→</button>
            <input type="range" aria-label={`${textOf(headings[index])} 열 너비`} min={100} max={480} step={20} value={preferences.widths[index] ?? 180} onChange={event => update({ ...preferences, widths: { ...preferences.widths, [index]: Number(event.target.value) } })} className="h-8 w-full accent-accent" />
          </div>)}
          <Button type="button" size="sm" variant="secondary" className="sm:col-span-2" onClick={() => update(initial)}>기본 표시로 되돌리기</Button>
        </div>
      </details>
    </div>
    <Table head={columns.map(index => cloneElement(headings[index], { key: index, style: { ...headings[index].props.style, minWidth: preferences.widths[index], width: preferences.widths[index] } }))}>
      {sorted.slice(currentPage * preferences.pageSize, (currentPage + 1) * preferences.pageSize).map(row => {
        if (row.type !== 'tr') return row;
        const cells = flatten(row.props.children).filter(isValidElement) as Cell[];
        if (cells.length !== headings.length) return row;
        return cloneElement(row, {}, columns.map(index => cloneElement(cells[index], { key: index, style: { ...cells[index].props.style, minWidth: preferences.widths[index], width: preferences.widths[index], maxWidth: preferences.widths[index], overflowWrap: 'anywhere' } })));
      })}
    </Table>
    {!sorted.length ? <p className="py-4 text-center text-[15px] text-muted">{query ? '검색 결과가 없습니다.' : '등록한 자료가 없습니다.'}</p> : null}
    <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-muted">
      <label className="flex items-center gap-2 whitespace-nowrap">표시 행 수<Select aria-label="표시 행 수" value={preferences.pageSize} onChange={event => update({ ...preferences, pageSize: Number(event.target.value) })} style={{ width: 104 }}>{[10, 20, 50, 100].map(count => <option key={count} value={count}>{count}개</option>)}</Select></label>
      <span role="status">{sorted.length}건 · {currentPage + 1} / {lastPage + 1} 페이지</span>
      <div className="flex gap-1"><Button type="button" size="sm" variant="secondary" disabled={currentPage === 0} onClick={() => go(currentPage - 1)}>이전</Button><Button type="button" size="sm" variant="secondary" disabled={currentPage >= lastPage} onClick={() => go(currentPage + 1)}>다음</Button></div>
    </div>
  </div>;
}
