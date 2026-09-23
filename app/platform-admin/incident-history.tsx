'use client';

import { useState, useTransition } from 'react';
import { getPlatformIncidentHistory, type PlatformIncidentHistory, type PlatformIncidentTarget } from '@/app/actions/platform-admin';
import { Alert, Button, formatDateTime } from '@/components/ui';

const labels: Record<string, string> = {
  'platform.company_access_suspended': '회사 접근 중지',
  'platform.company_access_restored': '회사 접근 복구',
  'platform.customer_user_suspended': '계정 접근 중지',
  'platform.customer_user_restored': '계정 접근 복구',
  'platform.customer_sessions_blocked': '기존 세션 차단',
};
const reasons: Record<string, string> = {
  suspected_account_takeover: '계정 탈취 의심', suspected_data_exposure: '정보 노출 의심',
  malicious_activity: '악성 행위 탐지', customer_request: '고객사 요청',
  threat_contained: '위협 차단 완료', identity_verified: '본인 확인 완료', false_positive: '오탐 확인',
};

export function IncidentHistory({ target, incidentReference }: { target: PlatformIncidentTarget; incidentReference: string }) {
  const [history, setHistory] = useState<PlatformIncidentHistory | null>(null);
  const [error, setError] = useState('');
  const [pending, start] = useTransition();
  return <section className="border-t border-line px-5 py-6 sm:px-7" aria-labelledby="incident-history-title">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h3 id="incident-history-title" className="text-[17px] font-bold">사건별 조치 이력</h3><p className="mt-1 text-[12px] text-muted">{incidentReference} · 선택한 회사의 접근 조치만 최대 100건 표시합니다.</p></div>
      <Button variant="secondary" size="sm" disabled={pending} onClick={() => start(async () => {
        setError('');
        const result = await getPlatformIncidentHistory({ companyId: target.company.id, incidentReference });
        if (result.ok) setHistory(result.data); else { setHistory(null); setError(result.error.message); }
      })}>{pending ? '이력 확인 중…' : '조치 이력 새로고침'}</Button>
    </div>
    {error ? <div className="mt-4"><Alert tone="danger">{error}</Alert></div> : null}
    <div aria-live="polite" className="mt-4">
      {!history ? <p className="text-[13px] text-muted">이력 조회도 감사기록에 남습니다. 버튼을 눌러 최신 조치를 확인하세요.</p> : history.entries.length ? <ol className="divide-y divide-line border-y border-line">
        {history.entries.map((entry, index) => <li key={`${entry.occurredAt}:${index}`} className="grid gap-2 py-4 sm:grid-cols-[160px_1fr]">
          <time className="tnum text-[12px] text-muted" dateTime={entry.occurredAt}>{formatDateTime(entry.occurredAt)}</time>
          <div><p className="text-[14px] font-semibold"><span>{labels[entry.action]}</span><span className="ml-2 text-[12px] font-normal text-muted">{entry.userId ? target.members.find(member => member.userId === entry.userId)?.name ?? '지정 계정' : '회사 전체'}</span></p><p className="mt-1 text-[12px] text-muted">{reasons[entry.reasonCode]} · 처리자 {entry.actorName}</p></div>
        </li>)}
      </ol> : <p className="rounded-xl bg-background p-4 text-[13px] text-muted">이 사건번호로 기록된 접근 조치가 없습니다. 사건번호가 맞는지 확인하세요.</p>}
      {history?.truncated ? <p className="mt-3 text-[12px] text-warn">최근 100건만 표시했습니다. 이전 기록은 별도 감사 절차로 확인하세요.</p> : null}
    </div>
  </section>;
}
