'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useWorkspaceState } from '@/components/use-workspace-state';
import { WorkspaceSyncStatus } from '@/components/workspace-sync-status';
import { Alert, Badge, Card, Select, formatBusinessNumber } from '@/components/ui';
import { companyEvents, confirmationOf, duePeriods, inPeriod, seoulDay } from '@/lib/security/analytics';
import { formatRecordAmount } from '@/lib/security/workspace';

export function InboxPanel({ companyId }: { companyId: string }) {
  const { state, phase, error, readAt, refresh } = useWorkspaceState(companyId);
  const [filter, setFilter] = useState('all');
  const decisions = new Map((state?.decisions ?? []).map(decision => [decision.event_id, decision]));
  const current = companyEvents(state?.events ?? [], companyId);
  // 지급예정일은 한국 날짜다. 갱신 시각 기준 서울 날짜로 '오늘~7일 후'를 정한다.
  const upcoming = duePeriods(seoulDay(readAt ?? undefined)).find(period => period.key === 'week')!;
  const tasks = current.flatMap(event => {
    const status = confirmationOf(decisions.get(event.id));
    const base = { id: event.id, date: event.delivered_on, amount: event.amount, party: event.buyer_id === companyId ? event.supplier_number : event.buyer_number };
    const result = [];
    if (status === 'pending') result.push({ ...base, kind: 'pending', title: event.buyer_id === companyId ? '납품 사실을 확인해 주세요' : '상대방 확인을 기다리고 있어요', detail: event.buyer_id === companyId ? '거래 내용을 검토한 뒤 확인 또는 이의를 기록하세요.' : '거래 상대방이 아직 확인하지 않았습니다.', href: '/deliveries?confirmation=pending' });
    if (status === 'disputed') result.push({ ...base, kind: 'disputed', title: '이의가 기록된 거래가 있어요', detail: '이의 사유를 확인하고 거래 상대방과 내용을 점검하세요.', href: '/deliveries?confirmation=disputed' });
    if (inPeriod(event.due_on, upcoming)) result.push({ ...base, kind: 'due', title: `지급예정일 ${event.due_on}`, detail: '오늘부터 7일 안에 등록된 지급예정일이 도래합니다. 실제 지급 여부는 별도로 확인하세요.', href: `/deliveries?from=${event.delivered_on}&to=${event.delivered_on}` });
    return result;
  });
  const visible = tasks.filter(task => filter === 'all' || task.kind === filter);
  return <div className="space-y-5">
    <WorkspaceSyncStatus phase={phase} readAt={readAt} refresh={refresh} />
    {error ? <Alert tone="danger">{error}{state ? ' 이전에 확인한 알림을 표시합니다.' : ''}</Alert> : null}
    {!state ? <p role="status">업무 알림을 불러오는 중…</p> : <Card title="확인할 업무" description="현재 거래 상태에 따라 자동으로 정리합니다. 처리된 확인 요청은 다음 갱신 때 목록에서 빠집니다.">
      {state.truncated ? <Alert tone="warn">최근 조회된 1,000건 안에서 표시한 알림입니다.</Alert> : null}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><p className="text-[15px] text-muted">표시 {visible.length}건</p><Select aria-label="업무 알림 종류" value={filter} onChange={event => setFilter(event.target.value)} style={{ width: 'auto' }}><option value="all">전체 알림</option><option value="pending">확인 요청·대기</option><option value="disputed">이의 제기</option><option value="due">다가오는 지급예정일</option></Select></div>
      <ul className="divide-y divide-line">{visible.map(task => <li key={`${task.kind}:${task.id}`} className="flex flex-wrap items-center justify-between gap-3 py-5"><div className="min-w-0 flex-1"><div className="flex items-center gap-2"><Badge tone={task.kind === 'disputed' ? 'danger' : task.kind === 'due' ? 'accent' : 'warn'}>{task.kind === 'disputed' ? '이의' : task.kind === 'due' ? '일정' : '확인'}</Badge><p className="text-[15px] font-semibold">{task.title}</p></div><p className="mt-2 text-[14px] text-muted">{task.detail}</p><p className="tnum mt-2 text-[13px] text-muted">{formatBusinessNumber(task.party)} · 거래일 {task.date} · {formatRecordAmount(task.amount)}</p></div><Link prefetch={false} href={task.href} className="inline-flex min-h-11 items-center rounded-lg border border-line px-3 text-[14px] font-semibold text-accent">거래 보기</Link></li>)}</ul>
      {!visible.length ? <p className="py-10 text-center text-[15px] text-muted">현재 확인할 알림이 없습니다.</p> : null}
    </Card>}
  </div>;
}
