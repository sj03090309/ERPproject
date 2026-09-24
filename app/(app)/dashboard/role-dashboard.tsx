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

function Metric({ label, value, hint, icon }: { label: string; value: string; hint: string; icon: string }) {
  return <div className="dashboard-metric">
    <p className="dashboard-metric-label"><NavigationIcon name={icon} />{label}</p>
    <p className="dashboard-metric-value tnum">{value}</p>
    <p className="dashboard-metric-hint">{hint}</p>
  </div>;
}

function TaskList({ tasks, emptyHref, emptyLabel }: { tasks: Task[]; emptyHref: string; emptyLabel: string }) {
  const activeTasks = tasks.filter((task) => task.count > 0);
  return (
    <section className="dashboard-section" aria-labelledby="tasks-title">
      <div className="dashboard-section-heading">
        <h2 id="tasks-title">확인할 업무</h2>
        <span>지금 처리할 일</span>
      </div>
      <ul className="divide-y divide-line">
        {activeTasks.map((task) => (
          <li key={task.title}>
            <Link href={task.href} prefetch={false} className="dashboard-task interactive-row hover:bg-background/70">
              <span className={`dashboard-task-count tnum ${
                task.tone === 'danger' ? 'bg-danger-soft text-danger'
                  : task.tone === 'warn' ? 'bg-warn-soft text-warn'
                    : task.tone === 'accent' ? 'bg-accent-soft text-accent'
                      : 'bg-background text-muted'
              }`}>{task.count.toLocaleString('ko-KR')}</span>
              <span className="min-w-0 flex-1">
                <span className="dashboard-task-title">{task.title}</span>
                <span className="dashboard-task-detail">{task.detail}</span>
              </span>
              <span className="dashboard-task-chevron" aria-hidden="true">›</span>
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
  const { state, readAt, error, phase, refresh } = useWorkspaceState(companyId);
  const isAdmin = role === 'admin';

  if (!state || !readAt) {
    if (error || phase === 'offline') return <Alert tone="danger" title="업무 현황을 불러오지 못했습니다">{error || '네트워크 연결을 확인해 주세요.'}<Button className="mt-3" variant="secondary" onClick={refresh}>다시 불러오기</Button></Alert>;
    return <div role="status" className="skeleton-stack space-y-4"><span className="sr-only">업무 화면을 불러오는 중입니다.</span><div className="skeleton h-20 rounded-xl" /><div className="skeleton h-28 rounded-xl" /><div className="skeleton h-80 rounded-xl" /></div>;
  }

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
    <div className="dashboard">
      <header className="dashboard-heading" aria-labelledby="role-dashboard-title">
        <div><h1 id="role-dashboard-title">업무 현황</h1><p>{userName}님, {companyName}의 거래 흐름을 확인하세요.</p></div>
        <div className="dashboard-heading-actions">
          <Link href="/imports" prefetch={false} className={actionLinkClass}>파일 가져오기</Link>
          <Link href={companyType === 'buyer' ? '/deliveries' : '/inventory'} prefetch={false} className={primaryActionLinkClass}><NavigationIcon name={companyType === 'buyer' ? 'deliveries' : 'inventory'} />{companyType === 'buyer' ? '거래 확인' : '입출고 기록'}</Link>
        </div>
      </header>
      <section aria-label="거래 요약" className="dashboard-metrics">
        {metrics.map((metric, index) => <Metric key={metric.label} {...metric} icon={['inventory', 'deliveries', 'financing'][index]} />)}
      </section>
      <WorkspaceSyncStatus readAt={readAt} phase={phase} refresh={refresh} />
      {error ? <Alert tone="danger">{error} 이전 조회 결과를 표시하고 있습니다.</Alert> : null}
      {state.truncated ? <Alert tone="warn">최근 1,000건 기준 요약입니다. 이전 거래는 이 화면의 합계에 포함되지 않으며, 과거 정정 이력이 필요한 제출은 제한될 수 있습니다.</Alert> : null}
      <div className="dashboard-analytics">
        <DeliveryTrend events={related} today={today} truncated={state.truncated} />
        <ConfirmationChart events={related} decisions={decisions} truncated={state.truncated} />
      </div>
      <div className="dashboard-lower">
      <section className="dashboard-section dashboard-recent" aria-labelledby="recent-work-title">
        <div className="dashboard-section-heading">
          <h2 id="recent-work-title">최근 등록 거래</h2>
          <Link href="/deliveries" prefetch={false}>전체 보기</Link>
        </div>
        {recentEvents.length ? <Table head={<><th>납품일</th><th>거래 상대방</th><th className="text-right">금액·만기</th><th>확인 상태</th></>}>
          {recentEvents.map((event) => (
            <tr key={event.id}>
              <td className="tnum whitespace-nowrap">{event.delivered_on}</td>
              <td className="text-[13px]">{formatBusinessNumber(companyType === 'buyer' ? event.supplier_number : event.buyer_number)}</td>
              <td className="tnum whitespace-nowrap text-right font-semibold">{formatRecordAmount(event.amount)}<p className="mt-1 text-[11px] font-normal text-muted">만기 {event.due_on}</p></td>
              <td>{decisionLabel(decisions.get(event.id))}</td>
            </tr>
          ))}
        </Table> : <div className="dashboard-empty"><p className="font-semibold text-foreground">아직 등록된 거래가 없습니다</p><p className="mt-1">{companyType === 'buyer' ? '공급기업이 거래를 등록하면 여기에서 확인할 수 있습니다.' : '입출고를 기록하거나 기존 파일을 가져와 첫 거래를 시작하세요.'}</p></div>}
      </section>
      <TaskList tasks={tasks} emptyHref={companyType === 'buyer' ? '/deliveries' : '/inventory'} emptyLabel={companyType === 'buyer' ? '거래 확인 화면 열기' : '첫 거래 기록하기'} />
      </div>
    </div>
  );
}
