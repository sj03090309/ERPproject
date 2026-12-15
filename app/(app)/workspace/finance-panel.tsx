'use client';

import Link from 'next/link';
import { useMemo, useState, useTransition } from 'react';
import { useWorkspaceState } from '@/components/use-workspace-state';
import { useAppPath } from '@/components/app-path';
import { WorkspaceSyncStatus } from '@/components/workspace-sync-status';
import { Alert, Box, Button, EmptyState, RowDetail, Rows, formatBusinessNumber } from '@/components/ui';
import { companyEvents, seoulDay } from '@/lib/security/analytics';
import { shortDate } from '@/lib/labels';
import { downloadFile } from '@/lib/local/download';
import { workspaceRequest } from '@/lib/security/api';
import {
  receivableReadiness,
  sumRecordAmounts,
  type SubmissionPacket,
} from '@/lib/security/finance';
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


export function FinancePanel({ companyId, isAdmin, companySide }: { companyId: string; isAdmin: boolean; companySide: 'supplier' | 'buyer' }) {
  const path = useAppPath();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState<{ tone: 'ok' | 'danger'; text: string } | null>(null);
  const [pending, start] = useTransition();
  const { state, readAt, phase, error, refresh } = useWorkspaceState(companyId, !pending);
  const [referenceTime] = useState(() => Date.now());
  const today = seoulDay(readAt ?? referenceTime);

  const supplierEvents = useMemo(() => companyEvents(state?.events ?? [], companyId, 'supplier')
    .toSorted((left, right) => right.delivered_on.localeCompare(left.delivered_on)), [state, companyId]);
  const decisions = useMemo(
    () => new Map((state?.decisions ?? []).map((decision) => [decision.event_id, decision])),
    [state],
  );
  const readinessByEvent = new Map(
    supplierEvents.map((event) => [event.id, receivableReadiness(event, decisions.get(event.id), today)]),
  );
  const ready = supplierEvents.filter((event) => readinessByEvent.get(event.id)?.ready);
  const notReady = supplierEvents.filter((event) => !readinessByEvent.get(event.id)?.ready);
  const selectedReady = ready.filter((event) => selected.has(event.id));
  const thisYear = today.slice(0, 4);

  function choose(id: string, checked: boolean) {
    setSelected((previous) => {
      const next = new Set(previous);
      if (checked) {
        if (next.size >= 20) {
          setNotice({ tone: 'danger', text: '한 번에 20건까지 고를 수 있어요.' });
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
      setNotice({ tone: 'danger', text: '제출 서류는 관리자만 만들 수 있어요.' });
      return;
    }
    start(async () => {
      setNotice(null);
      try {
        if (!selectedReady.length) throw new Error('제출할 거래를 골라 주세요.');
        // Revalidate selected immutable records before exporting: another tab may
        // have corrected or cancelled a delivery since the displayed snapshot.
        const latest = await workspaceRequest<WorkspaceState>('state');
        const latestDecisions = new Map(latest.decisions.map(decision => [decision.event_id, decision]));
        const selectedCurrent = companyEvents(latest.events, companyId, 'supplier').filter(event => selected.has(event.id));
        const exportDay = seoulDay();
        if (selectedCurrent.length !== selected.size || selectedCurrent.some(event => !receivableReadiness(event, latestDecisions.get(event.id), exportDay).ready)) {
          setSelected(new Set());
          throw new Error('고른 거래의 상태가 바뀌었어요. 다시 골라 주세요.');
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
          text: `${packets.length}건으로 제출 서류(ZIP)를 만들어 이 기기에 저장했어요. 은행에는 직접 내 주세요. 자동으로 보내지 않아요.`,
        });
      } catch (error) {
        setNotice({ tone: 'danger', text: error instanceof Error ? error.message : '제출 서류를 만들지 못했어요. 다시 시도해 주세요.' });
      }
    });
  }

  // 제출 서류는 납품한 쪽(공급기업)이 만든다. 구매기업에는 빈 표 대신 할 수 있는 일을 알려 준다.
  if (companySide === 'buyer' && state && !supplierEvents.length) {
    return (
      <Box>
        <EmptyState title="제출 서류는 납품한 회사가 만들어요" body="받은 거래가 맞는지 확인해 주시면, 공급 회사가 그 확인을 바탕으로 은행에 낼 서류를 만들어요."
          action={<Link prefetch={false} href={path('/deliveries?confirmation=pending')} className="home-cta">확인할 거래 보기</Link>} />
      </Box>
    );
  }

  if (!state) {
    return <><WorkspaceSyncStatus readAt={readAt} phase={phase} refresh={refresh} />{error ? <Alert tone="danger">{error}</Alert> : <p role="status" className="py-8 text-center text-[16px] text-muted">거래를 불러오는 중…</p>}</>;
  }

  const allChosen = ready.length > 0 && ready.slice(0, 20).every(event => selected.has(event.id));
  return (
    <div className="stack finance">
      <p className="page-lead -mt-3">상대 회사가 확인한 거래를 골라 은행에 낼 서류(ZIP)를 만들어요. 서류는 직접 내야 해요.</p>
      {error ? <Alert tone="danger">{error} 마지막으로 불러온 내용을 보여 드려요.</Alert> : null}
      {notice ? <Alert tone={notice.tone} onDismiss={() => setNotice(null)}>{notice.text}</Alert> : null}
      {state.truncated ? <Alert tone="warn">최근 거래 1,000건만 보고 있어요. 오래된 거래는 여기서 고를 수 없어요.</Alert> : null}

      <Box title={`낼 수 있는 거래 ${ready.length}건`} id="ready"
        action={ready.length && isAdmin ? <button type="button" className="box-link" disabled={pending} onClick={() => setSelected(allChosen ? new Set() : new Set(ready.slice(0, 20).map(event => event.id)))}>{allChosen ? '모두 빼기' : ready.length > 20 ? '20건 고르기' : '모두 고르기'}</button> : undefined}>
        {ready.length ? <ul className="rows" aria-label="낼 수 있는 거래">
          {ready.map(event => <li key={event.id}>
            <label className="row pick-row">
              <input type="checkbox" className="pick" aria-label={`${event.delivered_on} ${formatRecordAmount(event.amount)} 거래 제출 선택`} checked={selected.has(event.id)} disabled={pending || !isAdmin} onChange={(change) => choose(event.id, change.target.checked)} />
              <span className="row-main"><span className="row-title tnum">{formatBusinessNumber(event.buyer_number)}</span><span className="row-sub">{shortDate(event.delivered_on, thisYear)} 납품 · 결제일 {shortDate(event.due_on, thisYear)} · 서류 {event.evidence_hashes.length}개</span></span>
              <span className="row-side"><span className="row-value">{formatRecordAmount(event.amount)}</span></span>
            </label>
          </li>)}
        </ul> : <EmptyState title="지금 낼 수 있는 거래가 없어요" body="상대 회사가 확인하고, 서류가 붙어 있고, 결제일이 지나지 않은 거래만 낼 수 있어요." />}
      </Box>

      {notReady.length ? <Box title={`아직 낼 수 없는 거래 ${notReady.length}건`} id="not-ready">
        <Rows label="아직 낼 수 없는 거래">
          {notReady.map(event => {
            const readiness = readinessByEvent.get(event.id)!;
            return <RowDetail key={event.id} title={formatBusinessNumber(event.buyer_number)} sub={`${shortDate(event.delivered_on, thisYear)} 납품`}
              value={formatRecordAmount(event.amount)} note={readiness.label} tone={readiness.code === 'disputed' ? 'danger' : 'warn'}>
              <p>{readiness.detail}</p>
            </RowDetail>;
          })}
        </Rows>
      </Box> : null}

      <details className="box text-[15px]">
        <summary className="cursor-pointer font-semibold">ZIP 안에는 무엇이 들어 있나요?</summary>
        <ul className="mt-3 list-disc space-y-1 pl-5 text-muted">
          <li>거래 요약 문서(워드)</li>
          <li>거래 목록(엑셀에서 열 수 있는 CSV)</li>
          <li>상대 회사 확인 기록과 고친 기록</li>
          <li>파일이 바뀌지 않았는지 확인하는 목록</li>
        </ul>
        <p className="mt-3 text-muted">품목·단가·메모·서류 파일은 들어가지 않아요. ‘제출 가능’은 은행 승인을 뜻하지 않아요.</p>
      </details>

      <div className="action-bar" data-sticky>
        <p className="action-bar-note">{isAdmin ? <><strong className="text-foreground">{selectedReady.length}건</strong> 골랐어요 · 합계 <strong className="tnum text-foreground">{formatRecordAmount(sumRecordAmounts(selectedReady.map((event) => event.amount)))}</strong></> : '제출 서류는 관리자만 만들 수 있어요.'}</p>
        <Button size="lg" disabled={pending || !isAdmin || selectedReady.length === 0} onClick={downloadSelected}>
          {pending ? '서류 만드는 중…' : '제출 서류 만들기'}
        </Button>
      </div>
    </div>
  );
}
