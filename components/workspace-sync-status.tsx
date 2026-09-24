'use client';

export function WorkspaceSyncStatus({ readAt, phase, refresh }: {
  readAt: number | null;
  phase: 'loading' | 'refreshing' | 'ready' | 'offline' | 'error';
  refresh: () => unknown;
}) {
  const stale = phase === 'error' || phase === 'offline';
  const busy = phase === 'loading' || phase === 'refreshing';
  return <div className="live-status" data-stale={stale} aria-label="데이터 갱신 상태">
    <span className="live-status-label" role="status"><span className="live-status-dot" aria-hidden="true" />{phase === 'offline' ? '오프라인 · 갱신 대기' : phase === 'error' ? '갱신 실패 · 다시 확인 필요' : '30초마다 자동 갱신'}</span>
    {readAt ? <time className="tnum" dateTime={new Date(readAt).toISOString()}>마지막 확인 {new Intl.DateTimeFormat('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZone: 'Asia/Seoul' }).format(readAt)}</time> : null}
    <button type="button" disabled={busy || phase === 'offline'} onClick={refresh} aria-label="현황 새로고침">
      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M16 7a6.5 6.5 0 1 0 .2 5M16 3v4h-4" strokeLinecap="round" strokeLinejoin="round" /></svg>
      {busy ? '확인 중' : '새로고침'}
    </button>
  </div>;
}
