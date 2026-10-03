'use client';

import Link from 'next/link';
import { ConfirmationChart, DeliveryTrend } from '@/components/transaction-charts';
import { companyEvents } from '@/lib/security/analytics';
import { NavigationIcon } from '@/components/navigation-icon';
import { useWorkspaceState } from '@/components/use-workspace-state';
import { WorkspaceSyncStatus } from '@/components/workspace-sync-status';
import {
  Alert,
  Badge,
  Button,
  Table,
  formatBusinessNumber,
} from '@/components/ui';
import { receivableReadiness, sumRecordAmounts } from '@/lib/security/finance';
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

type Task = {
  title: string;
  count: number;
  href: string;
  tone: 'accent' | 'warn' | 'danger' | 'neutral';
};

const actionLinkClass =
  'motion-action inline-flex min-h-12 items-center justify-center rounded-[10px] border border-line-strong bg-surface px-5 text-[16px] font-semibold text-foreground hover:border-accent/40 hover:bg-accent-soft hover:text-accent';
const primaryActionLinkClass =
  'motion-action inline-flex min-h-12 items-center justify-center rounded-[10px] border border-accent bg-accent px-5 text-[16px] font-semibold text-accent-foreground hover:bg-accent-hover';

function decisionLabel(decision: WorkspaceState['decisions'][number] | undefined) {
  if (decision?.decision === 'confirmed') return <Badge tone="ok">확인 완료</Badge>;
  if (decision?.decision === 'disputed') return <Badge tone="danger">이의 확인</Badge>;
  return <Badge tone="warn">확인 대기</Badge>;
}

type Figure = { label: string; value: string; hint?: string };

/**
 * 장부의 합계처럼: 첫 숫자는 크게 쓰고 아래에 이중 밑줄(회계에서 최종 합계를 뜻하는 표시)을 긋는다.
 * 나머지 숫자는 아이콘 없이 이름과 값만 한 줄씩.
 */
function LedgerStatement({ figures }: { figures: Figure[] }) {
  const [total, ...rest] = figures;
  return <section aria-label="거래 요약" className="ledger-statement">
    <div className="ledger-total">
      <p className="ledger-total-label">{total.label}</p>
      <p className="ledger-total-value tnum">{total.value}</p>
      {total.hint ? <p className="ledger-total-hint">{total.hint}</p> : null}
    </div>
    <dl className="ledger-figures">
      {rest.map((figure) => <div key={figure.label}><dt>{figure.label}</dt><dd className="tnum">{figure.value}</dd></div>)}
    </dl>
  </section>;
}

function Chevron() {
  return <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="size-5 shrink-0"><path d="m8 5 5 5-5 5" /></svg>;
}

/** 홈의 첫 구획. 지금 손이 가야 하는 일만 보여 주고, 없으면 없다고 분명히 말한다. */
function TodoList({ tasks, emptyHref, emptyLabel }: { tasks: Task[]; emptyHref: string; emptyLabel: string }) {
  const activeTasks = tasks.filter((task) => task.count > 0);
  return (
    <section className="dashboard-section dashboard-todo" aria-labelledby="tasks-title">
      <div className="dashboard-section-heading">
        <h2 id="tasks-title">지금 할 일</h2>
      </div>
      {activeTasks.length ? <ul>
        {activeTasks.map((task) => (
          <li key={task.title}>
            <Link href={task.href} prefetch={false} className="dashboard-task">
              <span className={`dashboard-task-count tnum ${
                task.tone === 'danger' ? 'text-danger'
                  : task.tone === 'warn' ? 'text-warn'
                    : task.tone === 'accent' ? 'text-accent'
                      : 'text-muted'
              }`}>{task.count.toLocaleString('ko-KR')}건</span>
              <span className="dashboard-task-title min-w-0 flex-1">{task.title}</span>
              <Chevron />
            </Link>
          </li>
        ))}
      </ul> : <div className="dashboard-done" role="status">
        <p><span className="dashboard-done-icon" aria-hidden="true">✓</span>지금 처리할 일이 없습니다</p>
        <Link href={emptyHref} prefetch={false}>{emptyLabel}</Link>
      </div>}
    </section>
  );
}

export function RoleDashboard({ companyId, companyType, role }: Props) {
  const { state, readAt, error, phase, refresh } = useWorkspaceState(companyId);
  const isAdmin = role === 'admin';
  const isBuyer = companyType === 'buyer';

  if (!state || !readAt) {
    if (error || phase === 'offline') return <Alert tone="danger" title="업무 현황을 불러오지 못했습니다">{error || '네트워크 연결을 확인해 주세요.'}<Button className="mt-3" variant="secondary" onClick={refresh}>다시 불러오기</Button></Alert>;
    return <div role="status" className="skeleton-stack space-y-4"><span className="sr-only">업무 화면을 불러오는 중입니다.</span><div className="skeleton h-20 rounded-xl" /><div className="skeleton h-28 rounded-xl" /><div className="skeleton h-80 rounded-xl" /></div>;
  }

  const decisions = new Map(state.decisions.map((decision) => [decision.event_id, decision]));
  const related = companyEvents(state.events, companyId, isBuyer ? 'buyer' : 'supplier')
    .toSorted((left, right) => right.created_at.localeCompare(left.created_at));
  const waiting = related.filter((event) => !decisions.has(event.id));
  const disputed = related.filter((event) => decisions.get(event.id)?.decision === 'disputed');
  const needsEvidence = related.filter((event) => event.reason_code !== 'cancellation' && event.evidence_hashes.length === 0);
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(readAt);
  const readyForSubmission = related.filter((event) => receivableReadiness(event, decisions.get(event.id), today).ready);
  const recentEvents = related.slice(0, 6);
  const count = (value: number) => `${value.toLocaleString('ko-KR')}건`;
  const metrics = isBuyer
    ? [
        { label: '받은 거래', value: count(related.length) },
        { label: '확인할 거래', value: count(waiting.length) },
        { label: '이의를 남긴 거래', value: count(disputed.length) },
      ]
    : [
        { label: '등록한 거래 금액', value: formatRecordAmount(sumRecordAmounts(related.map((event) => event.amount))), hint: count(related.length) },
        { label: '상대방 확인 대기', value: count(waiting.length) },
        { label: '제출할 수 있는 거래', value: count(readyForSubmission.length) },
      ];
  const tasks: Task[] = isBuyer
    ? [
        { title: '확인할 거래', count: waiting.length, href: '/deliveries?confirmation=pending', tone: 'accent' },
        { title: '이의를 남긴 거래', count: disputed.length, href: '/deliveries?confirmation=disputed', tone: 'danger' },
      ]
    : [
        { title: '이의가 남은 거래', count: disputed.length, href: '/deliveries?confirmation=disputed', tone: 'danger' },
        { title: '원본 파일을 연결할 거래', count: needsEvidence.length, href: '/inventory', tone: 'warn' },
        { title: isAdmin ? '제출할 수 있는 거래' : '관리자 내려받기를 기다리는 거래', count: readyForSubmission.length, href: '/financing', tone: 'accent' },
      ];

  return (
    <div className="dashboard">
      <header className="dashboard-heading" aria-labelledby="role-dashboard-title">
        <div className="min-w-0"><h1 id="role-dashboard-title">업무 현황</h1><WorkspaceSyncStatus readAt={readAt} phase={phase} refresh={refresh} /></div>
        <div className="dashboard-heading-actions">
          <Link href="/imports" prefetch={false} className={actionLinkClass}>파일 가져오기</Link>
          <Link href={isBuyer ? '/deliveries' : '/inventory'} prefetch={false} className={primaryActionLinkClass}><NavigationIcon name={isBuyer ? 'deliveries' : 'inventory'} />{isBuyer ? '거래 확인하기' : '입출고 기록하기'}</Link>
        </div>
      </header>
      {error ? <Alert tone="danger">{error} 이전 조회 결과를 표시하고 있습니다.</Alert> : null}
      {state.truncated ? <Alert tone="warn">최근 1,000건 기준 요약입니다. 이전 거래는 이 화면의 합계에 포함되지 않으며, 과거 정정 이력이 필요한 제출은 제한될 수 있습니다.</Alert> : null}
      <div className="dashboard-top">
        <LedgerStatement figures={metrics} />
        <TodoList tasks={tasks} emptyHref={isBuyer ? '/deliveries' : '/inventory'} emptyLabel={isBuyer ? '거래 확인 화면 열기' : '입출고 기록하기'} />
      </div>
      <div className="dashboard-analytics">
        <DeliveryTrend events={related} today={today} truncated={state.truncated} />
        <ConfirmationChart events={related} decisions={decisions} truncated={state.truncated} />
      </div>
      <section className="dashboard-section dashboard-recent" aria-labelledby="recent-work-title">
        <div className="dashboard-section-heading">
          <h2 id="recent-work-title">최근 거래</h2>
          <Link href="/deliveries" prefetch={false}>전체 보기</Link>
        </div>
        {recentEvents.length ? <Table head={<><th>납품일</th><th>거래 상대방</th><th className="text-right">금액</th><th>확인 상태</th></>}>
          {recentEvents.map((event) => (
            <tr key={event.id}>
              <td className="tnum whitespace-nowrap">{event.delivered_on}</td>
              <td>{formatBusinessNumber(isBuyer ? event.supplier_number : event.buyer_number)}</td>
              <td className="tnum whitespace-nowrap text-right font-semibold">{formatRecordAmount(event.amount)}<p className="mt-1 text-[13px] font-normal text-muted">지급예정 {event.due_on}</p></td>
              <td>{decisionLabel(decisions.get(event.id))}</td>
            </tr>
          ))}
        </Table> : <div className="dashboard-empty"><p className="font-semibold text-foreground">아직 등록된 거래가 없습니다</p><p className="mt-1">{isBuyer ? '공급기업이 거래를 등록하면 여기에서 확인할 수 있습니다.' : '입출고를 기록하거나 기존 파일을 가져와 첫 거래를 시작하세요.'}</p></div>}
      </section>
    </div>
  );
}
