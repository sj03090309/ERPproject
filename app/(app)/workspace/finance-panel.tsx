'use client';

import { useEffect, useMemo, useState, useTransition } from 'react';
import { Alert, Badge, Button, Card, Stat, Table } from '@/components/ui';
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

function todayInKorea(timestamp: number) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(timestamp);
}

function currentEvents(events: LedgerEvent[]) {
  const old = new Set(events.flatMap((event) => event.previous_id ? [event.previous_id] : []));
  return events.filter((event) => !old.has(event.id));
}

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
  ['DOCX', '검토 요약', '사람이 바로 읽는 거래 요약과 확인 현황'],
  ['CSV', '거래 목록', '은행 내부 시스템에 옮기기 쉬운 표준 행 데이터'],
  ['JSON', '검증 자료', '상대방 확인·정정 이력·거래 해시'],
  ['SHA-256', '파일 목록', '묶음 내 각 파일의 크기와 무결성 해시'],
] as const;

export function FinancePanel({ companyId, isAdmin }: { companyId: string; isAdmin: boolean }) {
  const [state, setState] = useState<WorkspaceState | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState<{ tone: 'ok' | 'danger'; text: string } | null>(null);
  const [pending, start] = useTransition();
  const [referenceTime] = useState(() => Date.now());
  const today = todayInKorea(referenceTime);

  useEffect(() => {
    let mounted = true;
    workspaceRequest<WorkspaceState>('state')
      .then((value) => { if (mounted) setState(value); })
      .catch(() => {
        if (mounted) setNotice({ tone: 'danger', text: '제출 자료 준비 상태를 불러오지 못했습니다.' });
      });
    return () => { mounted = false; };
  }, []);

  const events = useMemo(() => currentEvents(state?.events ?? []), [state]);
  const decisions = useMemo(
    () => new Map((state?.decisions ?? []).map((decision) => [decision.event_id, decision])),
    [state],
  );
  const supplierEvents = events.filter(
    (event) => event.supplier_id === companyId && event.reason_code !== 'cancellation',
  );
  const readinessByEvent = new Map(
    supplierEvents.map((event) => [event.id, receivableReadiness(event, decisions.get(event.id), today)]),
  );
  const ready = supplierEvents.filter((event) => readinessByEvent.get(event.id)?.ready);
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
        const packets: SubmissionPacket[] = selectedReady.map((event) => ({
          event,
          confirmation: decisions.get(event.id)!,
          lineage: collectLineage(event, state?.events ?? []),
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

  if (!state) {
    return <>{notice ? <Alert tone="danger">{notice.text}</Alert> : <p role="status">매출채권 준비 상태를 확인하는 중…</p>}</>;
  }

  return (
    <div className="space-y-5">
      {notice ? <Alert tone={notice.tone}>{notice.text}</Alert> : null}
      {state.truncated ? <Alert tone="warn">최근 1,000건만 표시합니다. 합계는 전체 장부 합계가 아니며, 이전 정정 이력이 없는 거래는 제출 묶음을 만들 수 없습니다.</Alert> : null}

      <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]" aria-labelledby="submission-title">
        <div className="grid gap-5 px-5 py-5 sm:px-7 sm:py-6 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
          <div>
            <div className="mb-3 flex flex-wrap gap-2">
              <Badge tone="ok">자동 점검</Badge>
              <Badge tone="neutral">외부 API 미사용</Badge>
            </div>
            <h2 id="submission-title" className="text-[22px] font-bold tracking-[-0.025em] sm:text-[26px]">
              확인된 거래만 하나의 제출 묶음으로
            </h2>
            <p className="mt-2 max-w-2xl text-[14px] leading-6 text-muted">
              플랫폼이 납품일·상대방 확인·원본 해시·만기를 점검합니다. 생성된 파일은 기업이 내려받아 원하는 금융기관에 직접 제출합니다.
            </p>
          </div>
          <div className="rounded-xl border border-line bg-background px-4 py-3 text-[12px] leading-5 text-muted lg:max-w-[260px]">
            <p className="font-bold text-foreground">자동 전송 없음</p>
            <p className="mt-1">은행 계정·API 키·수신 담당자 정보를 받지 않습니다.</p>
          </div>
        </div>
        <div className="grid border-t border-line sm:grid-cols-3">
          <Stat label="현재 매출채권" value={formatRecordAmount(sumRecordAmounts(supplierEvents.map((event) => event.amount)))} hint={`${supplierEvents.length}건 · 지급 여부는 별도 확인`} />
          <Stat label="상대방 확인 완료" value={formatRecordAmount(sumRecordAmounts(confirmed.map((event) => event.amount)))} hint={`${confirmed.length}건`} />
          <Stat label="제출 준비 완료" value={formatRecordAmount(sumRecordAmounts(ready.map((event) => event.amount)))} hint={`${ready.length}건 · 금융 승인 의미 아님`} tone="ok" />
        </div>
      </section>

      <Card title="1. 제출할 거래 고르기" description="점검을 통과한 현재 매출채권만 선택할 수 있습니다.">
        {Object.keys(blockerCounts).length ? (
          <div className="mb-4 flex flex-wrap gap-2" aria-label="보완 필요 요약">
            {Object.entries(blockerCounts).map(([code, row]) => (
              <Badge key={code} tone={code === 'disputed' ? 'danger' : 'warn'}>{row.label} {row.count}건</Badge>
            ))}
          </div>
        ) : <Alert tone="ok">모든 현재 거래가 제출 자료 요건을 충족했습니다.</Alert>}
        <div className="mb-4 mt-3 flex flex-wrap gap-2">
          <Button type="button" variant="secondary" size="sm" disabled={!isAdmin || pending || ready.length === 0} onClick={() => setSelected(new Set(ready.slice(0, 20).map((event) => event.id)))}>제출 가능 거래 모두 선택</Button>
          <Button type="button" variant="ghost" size="sm" disabled={pending || selected.size === 0} onClick={() => setSelected(new Set())}>선택 해제</Button>
        </div>
        <Table head={<><th>선택</th><th>거래·상대방</th><th>금액·만기</th><th>자료 상태</th></>}>
          {supplierEvents.map((event) => {
            const readiness = readinessByEvent.get(event.id)!;
            return (
              <tr key={event.id}>
                <td><input type="checkbox" aria-label={`${event.id} 제출 선택`} checked={selected.has(event.id)} disabled={!readiness.ready || pending || !isAdmin} onChange={(change) => choose(event.id, change.target.checked)} /></td>
                <td>{event.delivered_on}<p>{event.supplier_number} → {event.buyer_number}</p><p className="text-xs text-muted">원본 해시 {event.evidence_hashes.length}개</p></td>
                <td>{formatRecordAmount(event.amount)}<p className="text-xs">{event.due_on}</p></td>
                <td><Badge tone={readiness.ready ? 'ok' : readiness.code === 'disputed' ? 'danger' : 'warn'}>{readiness.label}</Badge><p className="mt-1 max-w-sm text-xs text-muted">{readiness.detail}</p></td>
              </tr>
            );
          })}
        </Table>
      </Card>

      <Card title="2. 제출 묶음 만들기" description="선택한 거래의 요약·표준 목록·검증 이력을 ZIP 파일 하나로 만듭니다.">
        <div className="grid gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-2 lg:grid-cols-4">
          {packageFiles.map(([format, title, description]) => (
            <div key={format} className="bg-surface px-4 py-4">
              <p className="text-[11px] font-bold text-accent">{format}</p>
              <p className="mt-1 font-bold">{title}</p>
              <p className="mt-1 text-[12px] leading-5 text-muted">{description}</p>
            </div>
          ))}
        </div>
        <div className="mt-5 flex flex-col gap-4 border-t border-line pt-5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-[14px] font-bold">선택 {selectedReady.length}건 · 합계 {formatRecordAmount(sumRecordAmounts(selectedReady.map((event) => event.amount)))}</p>
            <p className="mt-1 text-[12px] leading-5 text-muted">생성된 묶음은 이 기기에만 저장됩니다. 제출처·보유기간·추가 서류는 해당 금융기관에 직접 확인해 주세요.</p>
          </div>
          <Button disabled={pending || !isAdmin || selectedReady.length === 0} onClick={downloadSelected}>
            {pending ? '자료 묶는 중…' : '제출 ZIP 내려받기'}
          </Button>
        </div>
      </Card>

      {!isAdmin ? <Alert tone="info" title="제출 파일 생성은 관리자 권한입니다">거래 준비 상태는 확인할 수 있고, 내려받기는 기업 관리자에게 요청해 주세요.</Alert> : null}
    </div>
  );
}
