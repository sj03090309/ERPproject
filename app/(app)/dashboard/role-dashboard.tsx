'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import {
  Alert,
  Badge,
  EmptyRow,
  Table,
  formatBusinessNumber,
  formatDateTime,
} from '@/components/ui';
import { activeGrant, sumRecordAmounts } from '@/lib/security/finance';
import { workspaceRequest } from '@/lib/security/api';
import {
  formatRecordAmount,
  type Grant,
  type LedgerEvent,
  type WorkspaceState,
} from '@/lib/security/workspace';
import type { CompanyType, UserRole } from '@/types/erp';

type Props = {
  companyId: string;
  companyName: string;
  companyType: CompanyType;
  role: UserRole;
  userName: string;
};

type Snapshot = {
  state: WorkspaceState;
  readAt: number;
};

type Task = {
  title: string;
  detail: string;
  count: number;
  href: string;
  tone: 'accent' | 'warn' | 'danger' | 'neutral';
};

const actionLinkClass =
  'motion-action inline-flex min-h-10 items-center justify-center rounded-[10px] border border-line-strong bg-surface px-3.5 text-[13px] font-semibold text-foreground hover:border-accent/40 hover:bg-accent-soft hover:text-accent';
const primaryActionLinkClass =
  'motion-action inline-flex min-h-10 items-center justify-center rounded-[10px] border border-accent bg-accent px-3.5 text-[13px] font-semibold text-white shadow-[0_4px_12px_rgb(36_107_221/18%)] hover:bg-accent-hover';

function currentEvents(events: LedgerEvent[]): LedgerEvent[] {
  const superseded = new Set(events.flatMap((event) => event.previous_id ? [event.previous_id] : []));
  return events.filter((event) => !superseded.has(event.id));
}

function decisionLabel(decision: WorkspaceState['decisions'][number] | undefined) {
  if (decision?.decision === 'confirmed') return <Badge tone="ok">확인 완료</Badge>;
  if (decision?.decision === 'disputed') return <Badge tone="danger">이의 확인</Badge>;
  return <Badge tone="warn">확인 대기</Badge>;
}

function Metric({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="min-w-0 border-t border-line px-5 py-4 first:border-t-0 sm:border-l sm:border-t-0 sm:first:border-l-0">
      <p className="text-[12px] font-semibold text-muted">{label}</p>
      <p className="tnum mt-1 text-[24px] font-bold tracking-[-0.025em] sm:text-[27px]">{value}</p>
      <p className="mt-1 text-[12px] leading-5 text-muted">{hint}</p>
    </div>
  );
}

function TaskList({ tasks }: { tasks: Task[] }) {
  return (
    <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]" aria-labelledby="dashboard-tasks">
      <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
        <h2 id="dashboard-tasks" className="text-[17px] font-bold tracking-[-0.015em]">처리할 일</h2>
        <span className="text-[12px] font-semibold text-muted">
          {tasks.reduce((sum, task) => sum + task.count, 0).toLocaleString('ko-KR')}건
        </span>
      </div>
      <ul className="divide-y divide-line">
        {tasks.map((task) => (
          <li key={task.title}>
            <Link href={task.href} className="interactive-row flex items-center gap-4 px-5 py-4 hover:bg-background/70">
              <span
                className={`grid size-9 shrink-0 place-items-center rounded-xl text-[13px] font-bold ${
                  task.tone === 'danger'
                    ? 'bg-danger-soft text-danger'
                    : task.tone === 'warn'
                      ? 'bg-warn-soft text-warn'
                      : task.tone === 'accent'
                        ? 'bg-accent-soft text-accent'
                        : 'bg-background text-muted'
                }`}
                aria-hidden
              >
                {task.count.toLocaleString('ko-KR')}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{task.title}</span>
                <span className="mt-0.5 block text-[12px] leading-5 text-muted">{task.detail}</span>
              </span>
              <span className="text-[13px] font-semibold text-accent">보기</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function RoleDashboard({ companyId, companyName, companyType, role, userName }: Props) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState('');
  const isFinancial = companyType === 'financial_institution';
  const isAdmin = role === 'admin';

  useEffect(() => {
    let active = true;
    workspaceRequest<WorkspaceState>('state')
      .then((state) => {
        if (active) setSnapshot({ state, readAt: Date.now() });
      })
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : '업무 현황을 불러오지 못했습니다.');
      });
    return () => { active = false; };
  }, []);

  const roleName = isFinancial
    ? isAdmin ? '금융기관 관리자' : '금융기관 담당자'
    : isAdmin ? '기업 관리자' : '업무 담당자';

  if (error) return <Alert tone="danger" title="업무 현황을 불러오지 못했습니다">{error}</Alert>;
  if (!snapshot) {
    return (
      <div role="status" aria-live="polite" className="skeleton-stack space-y-4">
        <span className="sr-only">역할별 업무 화면을 불러오는 중입니다.</span>
        <div className="skeleton h-36 rounded-2xl" />
        <div className="skeleton h-28 rounded-2xl" />
        <div className="skeleton h-64 rounded-2xl" />
      </div>
    );
  }

  const { state, readAt } = snapshot;
  const events = currentEvents(state.events);
  const decisions = new Map(state.decisions.map((decision) => [decision.event_id, decision]));
  const activeGrants = state.grants.filter((grant) => activeGrant(grant, readAt));
  const expiringSoon = (grant: Grant) => {
    const remaining = new Date(grant.expires_at).getTime() - readAt;
    return remaining > 0 && remaining <= 24 * 60 * 60 * 1000;
  };

  let metrics: Array<{ label: string; value: string; hint: string }>;
  let tasks: Task[];
  let recentEvents: LedgerEvent[];
  let financialGrants: Grant[] = [];

  if (isFinancial) {
    financialGrants = state.grants
      .filter((grant) => grant.recipient_id === companyId)
      .toSorted((a, b) => new Date(a.expires_at).getTime() - new Date(b.expires_at).getTime());
    const available = financialGrants.filter((grant) => activeGrant(grant, readAt));
    const expiring = available.filter(expiringSoon);
    recentEvents = [];
    metrics = [
      { label: '현재 검토 가능', value: `${available.length.toLocaleString('ko-KR')}건`, hint: '동의 범위와 기간이 유효한 거래' },
      { label: '거래 상세', value: available.length ? '열람 전' : '-', hint: '검토 자료에서 열람하면 이용 기록에 남음' },
      { label: '24시간 안에 만료', value: `${expiring.length.toLocaleString('ko-KR')}건`, hint: '만료 후에는 다시 동의가 필요' },
    ];
    tasks = [
      { title: '검토할 거래 자료', detail: '기업이 거래별로 동의한 최소정보를 확인합니다.', count: available.length, href: '/financing', tone: available.length ? 'accent' : 'neutral' },
      { title: '만료가 가까운 열람 권한', detail: '필요한 검토를 마치거나 기업에 새 동의를 요청합니다.', count: expiring.length, href: '/financing', tone: expiring.length ? 'warn' : 'neutral' },
      { title: '봉인된 원본 확인', detail: '수신용 비밀키는 이 브라우저 메모리에서만 사용합니다.', count: 0, href: '/inbox', tone: 'neutral' },
    ];
  } else {
    const related = events
      .filter((event) => companyType === 'buyer' ? event.buyer_id === companyId : event.supplier_id === companyId)
      .toSorted((a, b) => b.created_at.localeCompare(a.created_at));
    const outgoing = activeGrants.filter((grant) => grant.supplier_id === companyId);
    const waitingForCounterparty = related.filter((event) => !decisions.has(event.id));
    const disputed = related.filter((event) => decisions.get(event.id)?.decision === 'disputed');
    const needsEvidence = related.filter((event) => event.reason_code !== 'cancellation' && event.evidence_hashes.length === 0);
    const readyForConsent = related.filter((event) =>
      event.reason_code !== 'cancellation'
      && decisions.get(event.id)?.decision === 'confirmed'
      && event.evidence_hashes.length > 0
      && !outgoing.some((grant) => grant.event_id === event.id),
    );
    const expiring = outgoing.filter(expiringSoon);
    recentEvents = related.slice(0, 6);
    metrics = [
      {
        label: companyType === 'buyer' ? '확인할 매입 거래' : '등록 매출채권',
        value: companyType === 'buyer'
          ? `${related.length.toLocaleString('ko-KR')}건`
          : formatRecordAmount(sumRecordAmounts(related.map((event) => event.amount))),
        hint: companyType === 'buyer' ? '우리 회사가 구매자로 지정된 거래' : '지급·연체 여부는 별도로 확인',
      },
      { label: '상대방 확인 대기', value: `${waitingForCounterparty.length.toLocaleString('ko-KR')}건`, hint: disputed.length ? `이의 확인 ${disputed.length.toLocaleString('ko-KR')}건 포함` : '최신 거래 기록 기준' },
      { label: '금융기관 제공 중', value: `${outgoing.length.toLocaleString('ko-KR')}건`, hint: expiring.length ? `24시간 안에 ${expiring.length.toLocaleString('ko-KR')}건 만료` : '거래별 동의만 집계' },
    ];
    tasks = companyType === 'buyer'
      ? [
          { title: '거래 사실 확인', detail: '금액·날짜가 다르면 확인 대신 이의를 기록합니다.', count: waitingForCounterparty.length, href: '/deliveries', tone: waitingForCounterparty.length ? 'accent' : 'neutral' },
          { title: '이의가 기록된 거래', detail: '공급기업의 정정 기록이 필요한 거래입니다.', count: disputed.length, href: '/deliveries', tone: disputed.length ? 'danger' : 'neutral' },
          { title: '이용 기록 확인', detail: '중요한 열람과 변경이 감사 기록에 남습니다.', count: 0, href: '/audit', tone: 'neutral' },
        ]
      : [
          { title: '상대방 확인을 기다리는 거래', detail: '구매기업의 거래 사실 확인이 필요합니다.', count: waitingForCounterparty.length, href: '/deliveries', tone: waitingForCounterparty.length ? 'accent' : 'neutral' },
          { title: '원본 연결이 필요한 거래', detail: '금융기관 제공 전에 증빙 원본 해시를 준비합니다.', count: needsEvidence.length, href: '/inventory', tone: needsEvidence.length ? 'warn' : 'neutral' },
          { title: isAdmin ? '금융기관 제공 동의 가능' : '관리자 제공 동의 대기', detail: isAdmin ? '거래별 제공 대상·범위·기간을 확인합니다.' : '자료 준비 후 기업 관리자가 거래별로 동의합니다.', count: readyForConsent.length, href: '/financing', tone: readyForConsent.length ? 'accent' : 'neutral' },
        ];
  }

  return (
    <div className="space-y-6">
      <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]" aria-labelledby="role-dashboard-title">
        <div className="flex flex-col gap-5 px-5 py-5 sm:px-7 sm:py-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <Badge tone={isFinancial ? 'accent' : 'neutral'}>{roleName}</Badge>
              <span className="text-[12px] text-muted">{companyName}</span>
            </div>
            <h1 id="role-dashboard-title" className="text-[25px] font-bold leading-tight tracking-[-0.03em] sm:text-[30px]">
              {isFinancial ? `${userName}님, 검토할 자료를 모았습니다` : `${userName}님, 오늘 처리할 업무입니다`}
            </h1>
            <p className="mt-2 max-w-2xl text-[13px] leading-6 text-muted sm:text-[14px]">
              {isFinancial
                ? '기업이 동의한 거래만 정해진 기간 동안 확인합니다. 심사와 금융 실행 여부는 기관이 별도로 판단합니다.'
                : '거래·증빙·제공 상태를 함께 보되, 품목·단가·원본 파일은 이 기기의 암호화 보관함에 남습니다.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {isFinancial ? (
              <>
                <Link href="/access" className={actionLinkClass}>열람 요청</Link>
                <Link href="/financing" className={primaryActionLinkClass}>검토 자료</Link>
              </>
            ) : (
              <>
                <Link href="/imports" className={actionLinkClass}>파일 가져오기</Link>
                <Link href="/inventory" className={primaryActionLinkClass}>입출고 기록</Link>
              </>
            )}
          </div>
        </div>
        <div className="grid border-t border-line sm:grid-cols-3">
          {metrics.map((metric) => <Metric key={metric.label} {...metric} />)}
        </div>
      </section>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_310px]">
        <div className="min-w-0 space-y-6">
          <TaskList tasks={tasks} />

          <section aria-labelledby="recent-work-title">
            <div className="mb-3 flex items-end justify-between gap-3">
              <div>
                <h2 id="recent-work-title" className="text-[19px] font-bold tracking-[-0.02em]">
                  {isFinancial ? '최근 열람 권한' : '최근 거래'}
                </h2>
                <p className="mt-1 text-[12px] text-muted">
                  {isFinancial
                    ? '거래 상세는 검토 화면에서 명시적으로 열람하며 이용 기록에 남습니다.'
                    : '정정·취소 관계를 반영한 최신 기록입니다.'}
                </p>
              </div>
              <Link href={isFinancial ? '/financing' : '/access'} className="text-[13px] font-semibold text-accent hover:underline">
                전체 보기
              </Link>
            </div>
            {isFinancial ? (
              <Table head={<><th>동의 기록</th><th>거래 참조</th><th>만료</th><th>상태</th></>}>
                {financialGrants.length ? financialGrants.slice(0, 6).map((grant) => {
                  const available = activeGrant(grant, readAt);
                  const expiresSoon = available && expiringSoon(grant);
                  return (
                    <tr key={grant.id}>
                      <td className="mono text-[12px]">{grant.id.slice(0, 8)}</td>
                      <td className="mono text-[12px]">{grant.event_id.slice(0, 8)}</td>
                      <td className="tnum whitespace-nowrap text-[12px]">{formatDateTime(grant.expires_at)}</td>
                      <td>
                        <Badge tone={available ? expiresSoon ? 'warn' : 'ok' : 'neutral'}>
                          {available ? expiresSoon ? '만료 임박' : '열람 가능' : grant.revoked ? '철회' : '만료'}
                        </Badge>
                      </td>
                    </tr>
                  );
                }) : <EmptyRow colSpan={4}>현재 검토 가능한 열람 권한이 없습니다.</EmptyRow>}
              </Table>
            ) : (
              <Table head={<><th>거래</th><th>당사자</th><th>금액·만기</th><th>상대방 확인</th></>}>
                {recentEvents.length ? recentEvents.map((event) => (
                  <tr key={event.id}>
                    <td className="tnum whitespace-nowrap">{event.delivered_on}<p className="mono mt-1 text-[11px] text-subtle">{event.id.slice(0, 8)}</p></td>
                    <td className="text-[13px]">{formatBusinessNumber(event.supplier_number)}<span className="mx-1.5 text-subtle">→</span>{formatBusinessNumber(event.buyer_number)}</td>
                    <td className="tnum whitespace-nowrap font-semibold">{formatRecordAmount(event.amount)}<p className="mt-1 text-[11px] font-normal text-muted">만기 {event.due_on}</p></td>
                    <td>{decisionLabel(decisions.get(event.id))}</td>
                  </tr>
                )) : <EmptyRow colSpan={4}>등록된 최신 거래가 없습니다.</EmptyRow>}
              </Table>
            )}
          </section>
        </div>

        <aside className="space-y-4" aria-label="역할과 데이터 보호 상태">
          <section className="rounded-2xl bg-inverse px-5 py-5 text-inverse-foreground shadow-[var(--shadow-card)]">
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-bold">{isFinancial ? '검토 권한 경계' : '기기 보관 원칙'}</h2>
              <span className="rounded-full border border-inverse-muted/25 bg-inverse-foreground/8 px-2.5 py-1 text-[11px] font-semibold text-inverse-muted">보호 중</span>
            </div>
            <p className="mt-3 text-[13px] leading-6 text-inverse-muted">
              {isFinancial
                ? '기업이 동의한 당사자·금액·날짜·만기·확인·해시만 볼 수 있습니다.'
                : '품목·수량·단가·연락처·원본은 플랫폼에 보내지 않고 기기에 암호화해 보관합니다.'}
            </p>
            <Link href="/trust" className="mt-4 inline-block text-[12px] font-semibold text-inverse-foreground underline decoration-inverse-muted/40 underline-offset-4">
              데이터 보호 방식 확인
            </Link>
          </section>

          <section className="rounded-2xl border border-line bg-surface px-5 py-5 shadow-[var(--shadow-card)]">
            <h2 className="font-bold">내 권한</h2>
            <dl className="mt-4 grid grid-cols-[5.5rem_1fr] gap-y-2 text-[12px]">
              <dt className="text-subtle">소속</dt><dd className="font-semibold">{companyName}</dd>
              <dt className="text-subtle">역할</dt><dd className="font-semibold">{roleName}</dd>
              <dt className="text-subtle">관리 기능</dt><dd className="font-semibold">{isAdmin ? '사용 가능' : '관리자 승인 필요'}</dd>
            </dl>
            <Link href="/settings" className="mt-4 inline-flex text-[13px] font-semibold text-accent hover:underline">
              {isAdmin ? isFinancial ? '기관 관리 열기' : '기업 관리 열기' : '내 보관·보안 설정'}
            </Link>
          </section>

          <section className="rounded-2xl border border-line bg-surface px-5 py-5 text-[12px] leading-5 text-muted shadow-[var(--shadow-card)]">
            <p className="font-semibold text-foreground">마지막 확인</p>
            <p className="tnum mt-1">{formatDateTime(new Date(readAt).toISOString())}</p>
            <p className="mt-2">메뉴를 숨기는 것과 별개로 모든 작업은 서버 권한과 보안 게이트웨이에서 다시 확인합니다.</p>
          </section>
        </aside>
      </div>
    </div>
  );
}
