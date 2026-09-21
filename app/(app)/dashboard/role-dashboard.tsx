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
import { receivableReadiness, sumRecordAmounts } from '@/lib/security/finance';
import { workspaceRequest } from '@/lib/security/api';
import {
  formatRecordAmount,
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
    <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]" aria-labelledby="tasks-title">
      <div className="border-b border-line px-5 py-4">
        <h2 id="tasks-title" className="font-bold">지금 확인할 일</h2>
      </div>
      <ul className="divide-y divide-line">
        {tasks.map((task) => (
          <li key={task.title}>
            <Link href={task.href} className="interactive-row flex items-center gap-4 px-5 py-4 hover:bg-background/70">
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
      </ul>
    </section>
  );
}

export function RoleDashboard({ companyId, companyName, companyType, role, userName }: Props) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState('');
  const isAdmin = role === 'admin';

  useEffect(() => {
    let active = true;
    workspaceRequest<WorkspaceState>('state')
      .then((state) => { if (active) setSnapshot({ state, readAt: Date.now() }); })
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : '업무 현황을 불러오지 못했습니다.');
      });
    return () => { active = false; };
  }, []);

  if (error) return <Alert tone="danger" title="업무 현황을 불러오지 못했습니다">{error}</Alert>;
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
  const events = currentEvents(state.events);
  const decisions = new Map(state.decisions.map((decision) => [decision.event_id, decision]));
  const related = events
    .filter((event) => companyType === 'buyer' ? event.buyer_id === companyId : event.supplier_id === companyId)
    .toSorted((left, right) => right.created_at.localeCompare(left.created_at));
  const waiting = related.filter((event) => !decisions.has(event.id));
  const disputed = related.filter((event) => decisions.get(event.id)?.decision === 'disputed');
  const needsEvidence = related.filter((event) => event.reason_code !== 'cancellation' && event.evidence_hashes.length === 0);
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(readAt);
  const readyForSubmission = related.filter((event) => receivableReadiness(event, decisions.get(event.id), today).ready);
  const recentEvents = related.slice(0, 6);
  const roleName = isAdmin ? '기업 관리자' : '업무 담당자';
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
        { title: '거래 사실 확인', detail: '금액·날짜가 다르면 확인 대신 이의를 기록합니다.', count: waiting.length, href: '/deliveries', tone: waiting.length ? 'accent' : 'neutral' },
        { title: '이의가 기록된 거래', detail: '공급기업의 정정 기록이 필요한 거래입니다.', count: disputed.length, href: '/deliveries', tone: disputed.length ? 'danger' : 'neutral' },
        { title: '이용 기록 확인', detail: '중요한 열람과 변경이 감사 기록에 남습니다.', count: 0, href: '/audit', tone: 'neutral' },
      ]
    : [
        { title: '상대방 확인을 기다리는 거래', detail: '구매기업의 거래 사실 확인이 필요합니다.', count: waiting.length, href: '/deliveries', tone: waiting.length ? 'accent' : 'neutral' },
        { title: '원본 연결이 필요한 거래', detail: '제출 자료에 증빙 해시가 포함되도록 준비합니다.', count: needsEvidence.length, href: '/inventory', tone: needsEvidence.length ? 'warn' : 'neutral' },
        { title: isAdmin ? '제출 묶음 생성 가능' : '관리자 내려받기 대기', detail: isAdmin ? '준비된 거래를 골라 제출 파일로 만듭니다.' : '자료 준비 상태를 확인하고 관리자에게 생성을 요청합니다.', count: readyForSubmission.length, href: '/financing', tone: readyForSubmission.length ? 'accent' : 'neutral' },
      ];

  return (
    <div className="space-y-6">
      <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]" aria-labelledby="role-dashboard-title">
        <div className="flex flex-col gap-5 px-5 py-5 sm:px-7 sm:py-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <div className="mb-2 flex flex-wrap items-center gap-2"><Badge tone="neutral">{roleName}</Badge><span className="text-[12px] text-muted">{companyName}</span></div>
            <h1 id="role-dashboard-title" className="text-[25px] font-bold leading-tight tracking-[-0.03em] sm:text-[30px]">{userName}님, 오늘 처리할 업무입니다</h1>
            <p className="mt-2 max-w-2xl text-[13px] leading-6 text-muted sm:text-[14px]">거래·증빙·제출 준비 상태를 함께 보되, 품목·단가·원본 파일은 이 기기의 암호화 보관함에 남습니다.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href="/imports" className={actionLinkClass}>파일 가져오기</Link>
            <Link href={companyType === 'buyer' ? '/deliveries' : '/financing'} className={primaryActionLinkClass}>{companyType === 'buyer' ? '거래 확인' : '제출 자료'}</Link>
          </div>
        </div>
        <div className="grid border-t border-line sm:grid-cols-3">{metrics.map((metric) => <Metric key={metric.label} {...metric} />)}</div>
      </section>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_310px]">
        <div className="min-w-0 space-y-6">
          <TaskList tasks={tasks} />
          <section aria-labelledby="recent-work-title">
            <div className="mb-3 flex items-end justify-between gap-3">
              <div><h2 id="recent-work-title" className="text-[19px] font-bold tracking-[-0.02em]">최근 거래</h2><p className="mt-1 text-[12px] text-muted">정정·취소 관계를 반영한 최신 기록입니다.</p></div>
              <Link href={companyType === 'buyer' ? '/deliveries' : '/financing'} className="text-[13px] font-semibold text-accent hover:underline">전체 보기</Link>
            </div>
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
          </section>
        </div>

        <aside className="space-y-4" aria-label="역할과 데이터 보호 상태">
          <section className="rounded-2xl bg-inverse px-5 py-5 text-inverse-foreground shadow-[var(--shadow-card)]">
            <div className="flex items-center justify-between gap-3"><h2 className="font-bold">기기 보관 원칙</h2><span className="rounded-full border border-inverse-muted/25 bg-inverse-foreground/8 px-2.5 py-1 text-[11px] font-semibold text-inverse-muted">보호 중</span></div>
            <p className="mt-3 text-[13px] leading-6 text-inverse-muted">품목·수량·단가·연락처·원본은 플랫폼에 보내지 않고 기기에 암호화해 보관합니다.</p>
            <Link href="/trust" className="mt-4 inline-block text-[12px] font-semibold text-inverse-foreground underline decoration-inverse-muted/40 underline-offset-4">데이터 보호 방식 확인</Link>
          </section>
          <section className="rounded-2xl border border-line bg-surface px-5 py-5 shadow-[var(--shadow-card)]">
            <h2 className="font-bold">내 권한</h2>
            <dl className="mt-4 grid grid-cols-[5.5rem_1fr] gap-y-2 text-[12px]"><dt className="text-subtle">소속</dt><dd className="font-semibold">{companyName}</dd><dt className="text-subtle">역할</dt><dd className="font-semibold">{roleName}</dd><dt className="text-subtle">관리 기능</dt><dd className="font-semibold">{isAdmin ? '사용 가능' : '관리자 승인 필요'}</dd></dl>
            <Link href="/settings" className="mt-4 inline-flex text-[13px] font-semibold text-accent hover:underline">{isAdmin ? '기업 관리 열기' : '내 보관·보안 설정'}</Link>
          </section>
          <section className="rounded-2xl border border-line bg-surface px-5 py-5 text-[12px] leading-5 text-muted shadow-[var(--shadow-card)]"><p className="font-semibold text-foreground">마지막 확인</p><p className="tnum mt-1">{formatDateTime(new Date(readAt).toISOString())}</p><p className="mt-2">모든 서버 작업은 메뉴 표시와 별개로 권한과 보안 게이트웨이에서 다시 확인합니다.</p></section>
        </aside>
      </div>
    </div>
  );
}
