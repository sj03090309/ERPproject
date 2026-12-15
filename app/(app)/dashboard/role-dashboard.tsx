'use client';

import Link from 'next/link';
import { DeliveryTrend } from '@/components/transaction-charts';
import { companyEvents, confirmationOf, seoulDay } from '@/lib/security/analytics';
import { useWorkspaceState } from '@/components/use-workspace-state';
import { WorkspaceSyncStatus } from '@/components/workspace-sync-status';
import { Alert, Box, Button, Row, Rows, formatBusinessNumber } from '@/components/ui';
import { receivableReadiness, sumRecordAmounts } from '@/lib/security/finance';
import { formatRecordAmount } from '@/lib/security/workspace';
import { CONFIRMATION_LABEL, CONFIRMATION_TONE, shortDate } from '@/lib/labels';
import { BackupReminder } from './backup-reminder';
import { useAppPath, useIsDemo } from '@/components/app-path';
import type { CompanyType, UserRole } from '@/types/erp';

type Props = {
  companyId: string;
  userId: string;
  companyType: CompanyType;
  role: UserRole;
  userName: string;
};

type Task = { title: string; count: number; href: string; tone: 'accent' | 'warn' | 'danger' };

/**
 * 홈. 맨 위에 '지금 할 일'을 한 문장으로, 그 아래 할 일 목록과 주 버튼 하나, 합계, 최근 거래 순서다.
 * 숫자를 해석하지 않아도 무엇을 눌러야 하는지 알 수 있게 한다.
 */
export function RoleDashboard({ companyId, userId, companyType, role, userName }: Props) {
  const { state, readAt, error, phase, refresh } = useWorkspaceState(companyId);
  const path = useAppPath();
  const demo = useIsDemo();
  const isAdmin = role === 'admin';
  const isBuyer = companyType === 'buyer';

  if (!state || !readAt) {
    if (error || phase === 'offline') return <Alert tone="danger" title="거래 현황을 불러오지 못했어요">{error || '인터넷 연결을 확인해 주세요.'}<Button className="mt-3" variant="secondary" onClick={refresh}>다시 불러오기</Button></Alert>;
    return <div role="status" className="skeleton-stack space-y-4"><span className="sr-only">홈 화면을 불러오는 중이에요.</span><div className="skeleton h-24 rounded-[20px]" /><div className="skeleton h-40 rounded-[20px]" /><div className="skeleton h-64 rounded-[20px]" /></div>;
  }

  const decisions = new Map(state.decisions.map((decision) => [decision.event_id, decision]));
  const related = companyEvents(state.events, companyId, isBuyer ? 'buyer' : 'supplier')
    .toSorted((left, right) => right.created_at.localeCompare(left.created_at));
  const waiting = related.filter((event) => !decisions.has(event.id));
  const disputed = related.filter((event) => decisions.get(event.id)?.decision === 'disputed');
  const confirmed = related.filter((event) => decisions.get(event.id)?.decision === 'confirmed');
  const needsEvidence = related.filter((event) => event.reason_code !== 'cancellation' && event.evidence_hashes.length === 0);
  const today = seoulDay(readAt);
  const readyForSubmission = related.filter((event) => receivableReadiness(event, decisions.get(event.id), today).ready);
  const tasks: Task[] = (isBuyer
    ? [
        { title: '확인해 줄 거래', count: waiting.length, href: '/deliveries?confirmation=pending', tone: 'accent' as const },
        { title: '문제가 있다고 한 거래', count: disputed.length, href: '/deliveries?confirmation=disputed', tone: 'danger' as const },
      ]
    : [
        { title: '상대 회사가 문제가 있다고 한 거래', count: disputed.length, href: '/deliveries?confirmation=disputed', tone: 'danger' as const },
        { title: '서류를 붙여야 하는 거래', count: needsEvidence.length, href: '/inventory', tone: 'warn' as const },
        { title: isAdmin ? '은행에 낼 수 있는 거래' : '관리자가 제출 서류를 만들 수 있는 거래', count: readyForSubmission.length, href: '/financing', tone: 'accent' as const },
      ]).filter((task) => task.count > 0);
  const headline = tasks.length
    ? `할 일이 ${tasks.reduce((sum, task) => sum + task.count, 0).toLocaleString('ko-KR')}건 있어요`
    : '지금 처리할 일이 없어요';
  const thisYear = today.slice(0, 4);

  return (
    <div className="home">
      <header className="home-head" aria-labelledby="home-title">
        <p className="home-hello">{userName}님, 안녕하세요</p>
        <h1 id="home-title" className="page-title">{headline}</h1>
        <WorkspaceSyncStatus readAt={readAt} phase={phase} refresh={refresh} />
      </header>
      {error ? <Alert tone="danger">{error} 마지막으로 불러온 내용을 보여 드려요.</Alert> : null}
      {state.truncated ? <Alert tone="warn">최근 거래 1,000건만 보고 있어요. 그보다 오래된 거래는 합계에 들어가지 않아요.</Alert> : null}

      <Box>
        {tasks.length ? <Rows label="지금 할 일">
          {tasks.map((task) => <Row key={task.title} href={path(task.href)} title={task.title} value={`${task.count.toLocaleString('ko-KR')}건`} />)}
        </Rows> : <p className="home-done" role="status"><span aria-hidden="true">✓</span>{isBuyer ? '확인해 줄 거래가 없어요.' : '새 거래를 기록하면 상대 회사가 확인할 수 있어요.'}</p>}
        <Link href={path(isBuyer ? '/deliveries' : '/inventory?write=new')} prefetch={false} className="home-cta">{isBuyer ? '받은 거래 확인하기' : '+ 납품 기록하기'}</Link>
      </Box>

      {demo ? null : <BackupReminder namespace={`${companyId}:${userId}`} />}

      <Box title={isBuyer ? '받은 거래' : '보낸 거래'} id="home-summary">
        <p className="home-total-label">{isBuyer ? '받은 거래 금액' : '기록한 거래 금액'}</p>
        <p className="big-amount">{formatRecordAmount(sumRecordAmounts(related.map((event) => event.amount)))}</p>
        <dl className="home-figures" aria-label="거래 요약">
          <div><dt>전체</dt><dd>{related.length.toLocaleString('ko-KR')}건</dd></div>
          <div><dt>{isBuyer ? '확인해 줄 거래' : '확인 기다리는 중'}</dt><dd>{waiting.length.toLocaleString('ko-KR')}건</dd></div>
          <div><dt>확인 완료</dt><dd>{confirmed.length.toLocaleString('ko-KR')}건</dd></div>
        </dl>
      </Box>

      <Box title="최근 거래" id="home-recent" action={related.length ? <Link href={path('/deliveries')} prefetch={false} className="box-link">전체 보기</Link> : undefined}>
        {related.length ? <Rows label="최근 거래">
          {related.slice(0, 5).map((event) => {
            const status = confirmationOf(decisions.get(event.id));
            return <Row key={event.id} href={path(`/deliveries?from=${event.delivered_on}&to=${event.delivered_on}`)}
              title={formatBusinessNumber(isBuyer ? event.supplier_number : event.buyer_number)}
              sub={`${shortDate(event.delivered_on, thisYear)} 납품`}
              value={formatRecordAmount(event.amount)} note={CONFIRMATION_LABEL[status]} tone={CONFIRMATION_TONE[status]} />;
          })}
        </Rows> : <div className="empty"><p className="empty-title">아직 거래가 없어요</p><p className="empty-body">{isBuyer ? '거래하는 회사가 납품을 기록하면 여기에 보여요.' : '납품을 기록하면 여기에 보여요.'}</p></div>}
      </Box>

      {!isBuyer && related.length ? <DeliveryTrend events={related} today={today} truncated={state.truncated} /> : null}
    </div>
  );
}
