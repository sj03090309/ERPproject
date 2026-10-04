'use client';

import Link from 'next/link';
import { useMemo, useState, useTransition } from 'react';
import { useWorkspaceState } from '@/components/use-workspace-state';
import { WorkspaceSyncStatus } from '@/components/workspace-sync-status';
import { Alert, Badge, Button, Card, Stat, Table, formatBusinessNumber } from '@/components/ui';
import { DueChart } from '@/components/transaction-charts';
import { aggregatePeriods, companyEvents, duePeriods, inPeriod, seoulDay } from '@/lib/security/analytics';
import { downloadFile } from '@/lib/local/download';
import { workspaceRequest } from '@/lib/security/api';
import {
  receivableReadiness,
  sumRecordAmounts,
  type SubmissionPacket,
} from '@/lib/security/finance';
import { TitleWithHelp } from '@/components/help-text';
import {
  formatRecordAmount,
  type LedgerEvent,
  type WorkspaceState,
} from '@/lib/security/workspace';

function collectLineage(event: LedgerEvent, events: LedgerEvent[]): LedgerEvent[] {
  const byId = new Map(events.map((row) => [row.id, row]));
  const lineage: LedgerEvent[] = [];
  const visited = new Set<string>();
  let cursor: LedgerEvent | undefined = event;

  while (cursor) {
    if (visited.has(cursor.id)) throw new Error('정정 이력이 순환하여 제출 자료를 만들 수 없습니다.');
    visited.add(cursor.id);
    lineage.unshift(cursor);
    if (!cursor.previous_id) break;
    cursor = byId.get(cursor.previous_id);
    if (!cursor) throw new Error('직전 정정 기록이 없어 제출 자료를 만들 수 없습니다.');
  }

  return lineage;
}

const packageFiles = [
  ['문서', '검토 요약', '거래 내용과 상대방 확인 결과를 읽기 쉽게 정리'],
  ['엑셀용', '거래 목록', '엑셀 같은 표 프로그램에서 열 수 있는 목록'],
  ['확인 기록', '검증 자료', '상대방 확인과 정정 이력'],
  ['위변조 확인', '파일 목록', '파일이 바뀌지 않았는지 확인하는 값'],
] as const;

export function FinancePanel({ companyId, isAdmin, companySide }: { companyId: string; isAdmin: boolean; companySide: 'supplier' | 'buyer' }) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dueFilter, setDueFilter] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'danger'; text: string } | null>(null);
  const [pending, start] = useTransition();
  const { state, readAt, phase, error, refresh } = useWorkspaceState(companyId, !pending);
  const [referenceTime] = useState(() => Date.now());
  const today = seoulDay(readAt ?? referenceTime);

  const supplierEvents = useMemo(() => companyEvents(state?.events ?? [], companyId, 'supplier'), [state, companyId]);
  const decisions = useMemo(
    () => new Map((state?.decisions ?? []).map((decision) => [decision.event_id, decision])),
    [state],
  );
  const dueBuckets = aggregatePeriods(supplierEvents, duePeriods(today), 'due_on');
  const activePeriod = dueBuckets.find(bucket => bucket.key === dueFilter);
  const visibleEvents = activePeriod ? supplierEvents.filter(event => inPeriod(event.due_on, activePeriod)) : supplierEvents;
  const readinessByEvent = new Map(
    supplierEvents.map((event) => [event.id, receivableReadiness(event, decisions.get(event.id), today)]),
  );
  const ready = supplierEvents.filter((event) => readinessByEvent.get(event.id)?.ready);
  const visibleReady = visibleEvents.filter(event => readinessByEvent.get(event.id)?.ready);
  const confirmed = supplierEvents.filter((event) => decisions.get(event.id)?.decision === 'confirmed');
  const selectedReady = ready.filter((event) => selected.has(event.id));
  const blockerCounts = Array.from(readinessByEvent.values())
    .filter((row) => !row.ready)
    .reduce<Record<string, { label: string; count: number }>>((result, row) => {
      result[row.code] = { label: row.label, count: (result[row.code]?.count ?? 0) + 1 };
      return result;
    }, {});

  function choose(id: string, checked: boolean) {
    setSelected((previous) => {
      const next = new Set(previous);
      if (checked) {
        if (next.size >= 20) {
          setNotice({ tone: 'danger', text: '한 번에 최대 20건까지 선택할 수 있습니다.' });
          return previous;
        }
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  }

  function downloadSelected() {
    if (!isAdmin) {
      setNotice({ tone: 'danger', text: '기업 관리자만 제출 묶음을 만들 수 있습니다.' });
      return;
    }
    start(async () => {
      setNotice(null);
      try {
        if (!selectedReady.length) throw new Error('제출할 거래를 선택해 주세요.');
        // Revalidate selected immutable records before exporting: another tab may
        // have corrected or cancelled a delivery since the displayed snapshot.
        const latest = await workspaceRequest<WorkspaceState>('state');
        const latestDecisions = new Map(latest.decisions.map(decision => [decision.event_id, decision]));
        const selectedCurrent = companyEvents(latest.events, companyId, 'supplier').filter(event => selected.has(event.id));
        const exportDay = seoulDay();
        if (selectedCurrent.length !== selected.size || selectedCurrent.some(event => !receivableReadiness(event, latestDecisions.get(event.id), exportDay).ready)) {
          setSelected(new Set());
          throw new Error('선택한 거래의 상태가 바뀌었습니다. 최신 현황을 확인하고 다시 선택해 주세요.');
        }
        const packets: SubmissionPacket[] = selectedCurrent.map((event) => ({
          event,
          confirmation: latestDecisions.get(event.id)!,
          lineage: collectLineage(event, latest.events),
        }));
        const { createFinancingSubmissionArchive } = await import('@/lib/security/financing-submission');
        const result = await createFinancingSubmissionArchive(packets, new Date().toISOString(), companyId);
        downloadFile(
          new Blob([Uint8Array.from(result.bytes)], { type: 'application/zip' }),
          result.filename,
        );
        setSelected(new Set());
        setNotice({
          tone: 'ok',
          text: `${packets.length}건을 ${result.packageId} 묶음으로 만들어 이 기기에 저장했습니다. 은행으로 자동 전송되지 않았습니다.`,
        });
      } catch (error) {
        setNotice({ tone: 'danger', text: error instanceof Error ? error.message : '제출 묶음을 만들지 못했습니다.' });
      }
    });
  }

  // 제출 자료는 납품한 쪽(공급기업)이 만든다. 구매기업에는 빈 표 대신 할 수 있는 일을 알려 준다.
  if (companySide === 'buyer' && state && !supplierEvents.length) {
    return (
      <Card title="제출 자료는 공급기업이 만듭니다">
        <p className="text-[15px] leading-6">구매기업은 받은 거래를 확인하거나 이의를 남기면 됩니다. 확인한 거래는 공급기업의 제출 자료에 ‘상대방 확인 완료’로 들어갑니다.</p>
        <Link prefetch={false} href="/deliveries?confirmation=pending" className="mt-4 inline-flex min-h-12 items-center rounded-[10px] border border-accent bg-accent px-5 text-[16px] font-semibold text-accent-foreground hover:bg-accent-hover">확인할 거래 보기</Link>
      </Card>
    );
  }

  if (!state) {
    return <><WorkspaceSyncStatus readAt={readAt} phase={phase} refresh={refresh} />{error ? <Alert tone="danger">{error}</Alert> : <p role="status">매출채권 준비 상태를 확인하는 중…</p>}</>;
  }

  return (
    <div className="space-y-5">
      <WorkspaceSyncStatus readAt={readAt} phase={phase} refresh={refresh} />
      {error ? <Alert tone="danger">{error} 이전 조회 결과를 표시하고 있습니다.</Alert> : null}
      {notice ? <Alert tone={notice.tone}>{notice.text}</Alert> : null}
      {state.truncated ? <Alert tone="warn">최근 1,000건만 표시합니다. 합계는 전체 장부 합계가 아니며, 이전 정정 이력이 없는 거래는 제출 묶음을 만들 수 없습니다.</Alert> : null}

      <section className="finance-overview" aria-labelledby="submission-title">
        <div className="px-5 py-5 sm:px-7 sm:py-6">
          <TitleWithHelp id="submission-title" title="제출 준비 현황" titleClassName="text-[18px] font-bold tracking-[-0.025em]" help={<><p>상대방 확인, 원본 연결, 지급예정일을 점검해 제출할 수 있는 거래를 보여 줍니다.</p><p>금융기관 제출은 회사가 직접 합니다. 파일을 내려받은 뒤 원하는 제출처에 전달하세요.</p></>} />
        </div>
        <div className="submission-summary-stats grid border-t border-line sm:grid-cols-3">
          <Stat label="등록한 거래 금액" value={formatRecordAmount(sumRecordAmounts(supplierEvents.map((event) => event.amount)))} hint={`${supplierEvents.length}건`} />
          <Stat label="상대방 확인 완료" value={formatRecordAmount(sumRecordAmounts(confirmed.map((event) => event.amount)))} hint={`${confirmed.length}건`} />
          <Stat label="제출할 수 있는 거래" value={formatRecordAmount(sumRecordAmounts(ready.map((event) => event.amount)))} hint={`${ready.length}건`} tone="ok" />
        </div>
      </section>

      <DueChart buckets={dueBuckets} selected={dueFilter} today={today} truncated={state.truncated} disabled={pending} onSelect={key => {
        setDueFilter(key);
        setSelected(new Set());
        if (selected.size) setNotice({ tone: 'ok', text: '기간을 변경하여 기존 제출 선택을 해제했습니다. 아래 목록에서 다시 선택해 주세요.' });
      }} />

      <Card title="1. 제출할 거래 고르기" description="점검을 통과한 거래만 고를 수 있습니다.">
        <p className="mb-3 text-[14px] text-muted" role="status">{activePeriod ? `${activePeriod.label} · ` : '모든 기간 · '}표시 {visibleEvents.length}건 / 조회 {supplierEvents.length}건</p>
        {Object.keys(blockerCounts).length ? (
          <div className="mb-4 flex flex-wrap gap-2" aria-label="보완 필요 요약">
            {Object.entries(blockerCounts).map(([code, row]) => (
              <Badge key={code} tone={code === 'disputed' ? 'danger' : 'warn'}>{row.label} {row.count}건</Badge>
            ))}
          </div>
        ) : supplierEvents.length ? <Alert tone="ok">조회된 현재 거래가 제출 자료 요건을 충족했습니다.</Alert> : null}
        <div className="mb-4 mt-3 flex flex-wrap gap-2">
          <Button type="button" variant="secondary" size="sm" disabled={!isAdmin || pending || visibleReady.length === 0} onClick={() => setSelected(new Set(visibleReady.slice(0, 20).map((event) => event.id)))}>표시된 제출 가능 거래 선택 (최대 20건)</Button>
          <Button type="button" variant="ghost" size="sm" disabled={pending || selected.size === 0} onClick={() => setSelected(new Set())}>선택 해제</Button>
        </div>
        <Table head={<><th>선택</th><th>거래·상대방</th><th>금액·만기</th><th>자료 상태</th></>}>
          {visibleEvents.map((event) => {
            const readiness = readinessByEvent.get(event.id)!;
            return (
              <tr key={event.id}>
                <td><input type="checkbox" aria-label={`${event.delivered_on} ${formatRecordAmount(event.amount)} 거래 제출 선택`} checked={selected.has(event.id)} disabled={!readiness.ready || pending || !isAdmin} onChange={(change) => choose(event.id, change.target.checked)} /></td>
                <td>{event.delivered_on}<p className="tnum">{formatBusinessNumber(event.buyer_number)}</p><p className="text-[13px] text-muted">원본 {event.evidence_hashes.length}개</p></td>
                <td>{formatRecordAmount(event.amount)}<p className="text-[13px]">{event.due_on}</p></td>
                <td><Badge tone={readiness.ready ? 'ok' : readiness.code === 'disputed' ? 'danger' : 'warn'}>{readiness.label}</Badge>{readiness.ready ? null : <p className="mt-1 max-w-sm text-[13px] text-muted">{readiness.detail}</p>}</td>
              </tr>
            );
          })}
        </Table>
        {!visibleEvents.length ? <p className="py-6 text-center text-[14px] text-muted">{activePeriod ? '이 기간에 해당하는 거래가 없습니다.' : '등록된 매출 거래가 없습니다.'}</p> : null}
      </Card>

      <Card title="2. 제출 파일 내려받기" description="고른 거래의 요약, 거래 목록, 확인 기록을 ZIP 파일 하나로 묶어 드립니다. 파일은 이 기기에만 저장되며, 제출처·보유기간·추가 서류는 해당 금융기관에 직접 확인해 주세요. ‘제출할 수 있는 거래’는 금융 승인을 뜻하지 않습니다.">
        <details className="package-contents">
        <summary className="cursor-pointer text-[15px] font-semibold text-accent">ZIP에 들어가는 파일 보기</summary>
        <div className="mt-3 grid gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-2 lg:grid-cols-4">
          {packageFiles.map(([format, title, description]) => (
            <div key={format} className="bg-surface px-4 py-4">
              <p className="text-[12px] font-bold text-accent">{format}</p>
              <p className="mt-1 font-bold">{title}</p>
              <p className="mt-1 text-[13px] leading-5 text-muted">{description}</p>
            </div>
          ))}
        </div>
        </details>
        <div className="mt-5 flex flex-col gap-4 border-t border-line pt-5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-[15px] font-bold">선택 {selectedReady.length}건 · 합계 {formatRecordAmount(sumRecordAmounts(selectedReady.map((event) => event.amount)))}</p>
          </div>
          <Button disabled={pending || !isAdmin || selectedReady.length === 0} onClick={downloadSelected}>
            {pending ? '자료 묶는 중…' : '제출 ZIP 내려받기'}
          </Button>
        </div>
      </Card>

      {!isAdmin ? <p className="text-[14px] text-muted">제출 파일은 관리자만 만들 수 있습니다.</p> : null}
    </div>
  );
}
