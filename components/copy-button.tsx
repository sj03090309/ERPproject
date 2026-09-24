'use client';

import { useEffect, useRef, useState } from 'react';

export function CopyButton({ value, label = '값', compact = false }: { value: string; label?: string; compact?: boolean }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  async function copy() {
    if (timer.current) clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(value);
      setState('copied');
    } catch { setState('failed'); }
    timer.current = setTimeout(() => setState('idle'), 2500);
  }
  return <span className="relative inline-flex items-center gap-1.5">
    <button type="button" disabled={!value} onClick={() => void copy()} aria-label={`${label} 복사`} title={`${label} 복사`}
      className="copy-button inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-lg px-2 text-[12px] font-medium text-muted hover:bg-accent-soft hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50">
      {state === 'copied' ? <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" className="text-accent"><path d="m5 12 4 4L19 6" /></svg> : <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg>}
      {!compact ? (state === 'copied' ? '복사됨' : '복사') : null}
    </button>
    <span role="status" className={state === 'failed' ? 'max-w-48 text-[12px] text-danger' : 'sr-only'}>{state === 'copied' ? `${label}을 복사했습니다.` : state === 'failed' ? '복사를 허용하지 않은 브라우저입니다. 값을 직접 선택해 복사해 주세요.' : ''}</span>
  </span>;
}
