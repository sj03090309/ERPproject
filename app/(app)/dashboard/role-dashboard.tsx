'use client';

import Link from 'next/link';
import { ConfirmationChart, DeliveryTrend } from '@/components/transaction-charts';
import { companyEvents } from '@/lib/security/analytics';
import { useEffect, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Table,
  formatBusinessNumber,
  formatDateTime,
} from '@/components/ui';
import { receivableReadiness, sumRecordAmounts } from '@/lib/security/finance';
import { workspaceRequest } from '@/lib/security/api';
import {
  formatRecordAmount,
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

type Snapshot = { state: WorkspaceState; readAt: number };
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
  'motion-action inline-flex min-h-10 items-center justify-center rounded-lg border border-accent bg-accent px-3.5 text-[13px] font-semibold text-accent-foreground hover:bg-accent-hover';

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

function TaskList({ tasks, emptyHref, emptyLabel }: { tasks: Task[]; emptyHref: string; emptyLabel: string }) {
  const activeTasks = tasks.filter((task) => task.count > 0);
  return (
    <section className="overflow-hidden rounded-xl border border-line bg-surface" aria-labelledby="tasks-title">
      <div className="border-b border-line px-5 py-4">
        <h2 id="tasks-title" className="font-bold">확인할 업무</h2>
      </div>
      <ul className="divide-y divide-line">
        {activeTasks.map((task) => (
          <li key={task.title}>
            <Link href={task.href} prefetch={false} className="interactive-row flex items-center gap-4 px-5 py-4 hover:bg-background/70">
              <span className={`grid size-9 shrink-0 place-items-center rounded-xl text-[13px] font-bold ${
                task.tone === 'danger' ? 'bg-danger-soft text-danger'
                  : task.tone === 'warn' ? 'bg-warn-soft text-warn'
                    : task.tone === 'accent' ? 'bg-accent-soft text-accent'
                      : 'bg-background text-muted'
              }`} aria-hidden>{task.count.toLocaleString('ko-KR')}</span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{task.title}</span>
                <span className="mt-0.5 block text-[12px] leading-5 text-muted">{task.detail}</span>
              </span>
              <span className="text-[13px] font-semibold text-accent">보기</span>
            </Link>
          </li>
        ))}
        {!activeTasks.length ? <li className="px-5 py-8">
          <p className="font-semibold">현재 확인 대기 중인 업무가 없습니다</p>
          <p className="mt-1 text-[13px] text-muted">새 거래가 등록되면 이곳에 필요한 확인 작업이 표시됩니다.</p>
          <Link href={emptyHref} prefetch={false} className="mt-4 inline-flex min-h-11 items-center text-[13px] font-semibold text-accent hover:underline">{emptyLabel} →</Link>
        </li> : null}
      </ul>
    </section>
  );
}

export function RoleDashboard({ companyId, companyName, companyType, role, userName }: Props) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const isAdmin = role === 'admin';

  useEffect(() => {
    let active = true;
    workspaceRequest<WorkspaceState>('state')
      .then((state) => { if (active) { setSnapshot({ state, readAt: Date.now() }); setError(''); setRefreshing(false); } })
      .catch((cause) => {
        if (active) { setError(cause instanceof Error ? cause.message : '업무 현황을 불러오지 못했습니다.'); setRefreshing(false); }
      });
    return () => { active = false; };
  }, [companyId, refresh]);

  if (error && !snapshot) return <Alert tone="danger" title="업무 현황을 불러오지 못했습니다">{error}<Button className="mt-3" variant="secondary" onClick={() => { setError(''); setRefresh(value => value + 1); }}>다시 불러오기</Button></Alert>;
  if (!snapshot) {
    return (
      <div role="status" aria-live="polite" className="skeleton-stack space-y-4">
        <span className="sr-only">업무 화면을 불러오는 중입니다.</span>
        <div className="skeleton h-36 rounded-2xl" />
        <div className="skeleton h-28 rounded-2xl" />
        <div className="skeleton h-64 rounded-2xl" />
      </div>
    );
  }

  const { state, readAt } = snapshot;
  const decisions = new Map(state.decisions.map((decision) => [decision.event_id, decision]));
  const related = companyEvents(state.events, companyId, companyType === 'buyer' ? 'buyer' : 'supplier')
    .toSorted((left, right) => right.created_at.localeCompare(left.created_at));
  const waiting = related.filter((event) => !decisions.has(event.id));
  const disputed = related.filter((event) => decisions.get(event.id)?.decision === 'disputed');
  const needsEvidence = related.filter((event) => event.reason_code !== 'cancellation' && event.evidence_hashes.length === 0);
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(readAt);
  const readyForSubmission = related.filter((event) => receivableReadiness(event, decisions.get(event.id), today).ready);
  const recentEvents = related.slice(0, 6);
  const metrics = companyType === 'buyer'
    ? [
        { label: '확인할 매입 거래', value: `${related.length.toLocaleString('ko-KR')}건`, hint: '우리 회사가 구매자로 지정된 거래' },
        { label: '확인 대기', value: `${waiting.length.toLocaleString('ko-KR')}건`, hint: '금액·날짜를 확인해야 함' },
        { label: '이의 확인', value: `${disputed.length.toLocaleString('ko-KR')}건`, hint: '공급기업의 정정 필요' },
      ]
    : [
        { label: '등록 매출채권', value: formatRecordAmount(sumRecordAmounts(related.map((event) => event.amount))), hint: `${related.length.toLocaleString('ko-KR')}건 · 지급 여부는 별도 확인` },
        { label: '상대방 확인 대기', value: `${waiting.length.toLocaleString('ko-KR')}건`, hint: disputed.length ? `이의 확인 ${disputed.length.toLocaleString('ko-KR')}건 별도` : '최신 거래 기록 기준' },
        { label: '제출 준비 완료', value: `${readyForSubmission.length.toLocaleString('ko-KR')}건`, hint: '상대방 확인·원본 해시·만기 점검' },
      ];
  const tasks: Task[] = companyType === 'buyer'
    ? [
        { title: '거래 사실 확인', detail: '금액·날짜가 다르면 확인 대신 이의를 기록합니다.', count: waiting.length, href: '/deliveries?confirmation=pending', tone: waiting.length ? 'accent' : 'neutral' },
        { title: '이의가 기록된 거래', detail: '공급기업의 정정 기록이 필요한 거래입니다.', count: disputed.length, href: '/deliveries?confirmation=disputed', tone: disputed.length ? 'danger' : 'neutral' },
        { title: '이용 기록 확인', detail: '중요한 열람과 변경이 감사 기록에 남습니다.', count: 0, href: '/audit', tone: 'neutral' },
      ]
    : [
        { title: '상대방 확인을 기다리는 거래', detail: '구매기업의 거래 사실 확인이 필요합니다.', count: waiting.length, href: '/deliveries?confirmation=pending', tone: waiting.length ? 'accent' : 'neutral' },
        { title: '원본 연결이 필요한 거래', detail: '제출 자료에 증빙 해시가 포함되도록 준비합니다.', count: needsEvidence.length, href: '/inventory', tone: needsEvidence.length ? 'warn' : 'neutral' },
        { title: isAdmin ? '제출 묶음 생성 가능' : '관리자 내려받기 대기', detail: isAdmin ? '준비된 거래를 골라 제출 파일로 만듭니다.' : '자료 준비 상태를 확인하고 관리자에게 생성을 요청합니다.', count: readyForSubmission.length, href: '/financing', tone: readyForSubmission.length ? 'accent' : 'neutral' },
      ];

  return (
    <div className="space-y-7">
      <header className="flex flex-wrap items-end justify-between gap-5 border-b border-line pb-6" aria-labelledby="role-dashboard-title">
        <div>
          <p className="mb-2 text-[12px] font-semibold text-muted">{companyName} · {isAdmin ? '기업 관리자' : '담당자'}</p>
          <h1 id="role-dashboard-title" className="text-[26px] font-bold leading-tight tracking-[-0.04em] sm:text-[32px]">업무 현황</h1>
          <p className="mt-2 text-[14px] text-muted">{userName}님, 거래와 확인이 필요한 일을 한곳에서 확인하세요.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/imports" prefetch={false} className={actionLinkClass}>파일 가져오기</Link>
          <Link href={companyType === 'buyer' ? '/deliveries' : '/inventory'} prefetch={false} className={primaryActionLinkClass}>{companyType === 'buyer' ? '거래 확인' : '입출고 기록'}</Link>
        </div>
      </header>

      <nav aria-label="업무 바로가기" className="flex flex-wrap items-center gap-x-5 gap-y-1 border-b border-line pb-4 text-[13px]">
        <span className="font-semibold text-muted">바로가기</span>
        <Link href="/inventory" prefetch={false} className="inline-flex min-h-10 items-center font-semibold hover:text-accent">입출고</Link>
        <Link href="/deliveries" prefetch={false} className="inline-flex min-h-10 items-center font-semibold hover:text-accent">납품 확인</Link>
        <Link href="/financing" prefetch={false} className="inline-flex min-h-10 items-center font-semibold hover:text-accent">제출 자료</Link>
      </nav>

      <section aria-label="거래 요약" className="overflow-hidden rounded-xl border border-line bg-surface">
        <div className="grid sm:grid-cols-3">{metrics.map((metric) => <Metric key={metric.label} {...metric} />)}</div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-5 py-2.5 text-[12px] text-muted">
          <span className="tnum">마지막 확인 {formatDateTime(new Date(readAt).toISOString())}</span>
          <Button variant="ghost" size="sm" disabled={refreshing} onClick={() => { setRefreshing(true); setRefresh(value => value + 1); }}>{refreshing ? '확인 중…' : '현황 새로고침'}</Button>
        </div>
      </section>
      {error ? <Alert tone="danger">{error} 이전 조회 결과를 표시하고 있습니다.</Alert> : null}
      {state.truncated ? <Alert tone="warn">최근 1,000건 기준 요약입니다. 이전 거래는 이 화면의 합계에 포함되지 않으며, 과거 정정 이력이 필요한 제출은 제한될 수 있습니다.</Alert> : null}

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_260px]">
        <TaskList tasks={tasks} emptyHref={companyType === 'buyer' ? '/deliveries' : '/inventory'} emptyLabel={companyType === 'buyer' ? '거래 확인 화면 열기' : '첫 거래 기록하기'} />
        <aside className="border-l-2 border-accent/35 py-2 pl-5" aria-label="역할과 데이터 보호 상태">
          <p className="text-[12px] font-semibold text-accent">우리 회사 자료의 경계</p>
          <h2 className="mt-2 text-[18px] font-bold">원본은 우리 기기에,<br />확인은 필요한 만큼만.</h2>
          <p className="mt-3 text-[13px] leading-6 text-muted">품목·단가·원본은 암호화해 기기에 보관합니다. 플랫폼 운영자는 장부와 복호화 키를 볼 수 없습니다.</p>
          <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-[12px] font-semibold text-accent">
            <Link href="/settings" prefetch={false}>{isAdmin ? '기업 관리' : '내 보관 설정'} ↗</Link>
            <Link href="/trust" prefetch={false}>보호 방식 ↗</Link>
          </div>
        </aside>
      </div>
      {related.length ? <div className="grid min-w-0 items-start gap-5 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <DeliveryTrend events={related} today={today} truncated={state.truncated} />
        <ConfirmationChart events={related} decisions={decisions} truncated={state.truncated} />
      </div> : null}
      <section aria-labelledby="recent-work-title">
        <div className="mb-3 flex items-end justify-between gap-3">
          <div><h2 id="recent-work-title" className="text-[19px] font-bold tracking-[-0.02em]">최근 거래</h2><p className="mt-1 text-[12px] text-muted">정정 이력을 반영하고 취소된 거래는 제외합니다.</p></div>
          <Link href={companyType === 'buyer' ? '/deliveries' : '/financing'} prefetch={false} className="text-[13px] font-semibold text-accent hover:underline">전체 보기 ↗</Link>
        </div>
        {recentEvents.length ? <Table head={<><th>거래</th><th>당사자</th><th>금액·만기</th><th>상대방 확인</th></>}>
          {recentEvents.map((event) => (
            <tr key={event.id}>
              <td className="tnum whitespace-nowrap">{event.delivered_on}<p className="mono mt-1 text-[11px] text-subtle">{event.id.slice(0, 8)}</p></td>
              <td className="text-[13px]">{formatBusinessNumber(event.supplier_number)}<span className="mx-1.5 text-subtle">→</span>{formatBusinessNumber(event.buyer_number)}</td>
              <td className="tnum whitespace-nowrap font-semibold">{formatRecordAmount(event.amount)}<p className="mt-1 text-[11px] font-normal text-muted">만기 {event.due_on}</p></td>
              <td>{decisionLabel(decisions.get(event.id))}</td>
            </tr>
          ))}
        </Table> : <div className="rounded-2xl border border-line bg-surface px-5 py-8 text-center text-[13px] leading-6 text-muted"><p className="font-semibold text-foreground">아직 등록된 거래가 없습니다</p><p className="mt-1">{companyType === 'buyer' ? '공급기업이 거래를 등록하면 여기에서 확인할 수 있습니다.' : '입출고를 기록하거나 기존 파일을 가져와 첫 거래를 시작하세요.'}</p></div>}
      </section>
    </div>
  );
}
