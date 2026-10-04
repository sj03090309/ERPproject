'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { DataTable } from '@/components/data-table';
import { readPreference, writePreference } from '@/lib/browser-preferences';
import { safeReturnPath } from '@/lib/security/return-path';
import { CopyButton } from '@/components/copy-button';
import { useRouter, useSearchParams } from 'next/navigation';
import { ConfirmationChart } from '@/components/transaction-charts';
import { companyEvents, confirmationOf, deliveryFilter, inPeriod, seoulDay } from '@/lib/security/analytics';
import { Alert, Button, Card, Select, Table, formatBusinessNumber, formatDateTime } from '@/components/ui';
import { workspaceRequest } from '@/lib/security/api';
import { useWorkspaceState } from '@/components/use-workspace-state';
import { WorkspaceSyncStatus } from '@/components/workspace-sync-status';
import type { SecurityEvent } from '@/lib/security/workspace';
import { formatRecordAmount } from '@/lib/security/workspace';
import { downloadFile } from '@/lib/local/download';
import { deliveryListCsv } from '@/lib/security/delivery-export';

/** 이용 기록 한 번 조회 건수 (DB secure_workspace 의 audit 작업 limit 200 과 같은 값) */
const AUDIT_PAGE_SIZE = 200;
const DECISION_LABEL: Record<string, string> = { accepted: '거래 사실 확인', amount: '금액 이의', date: '날짜 이의', not_received: '미수령', other: '기타 이의' };

/** 서버 감사 기록의 행위 코드를 사람이 읽는 말로. 모르는 코드는 그대로 보여 준다. */
const AUDIT_ACTION_LABEL: Record<string, string> = {
  'audit.read': '이용 기록 조회',
  'workspace.read': '업무 현황 조회',
  'client.reported': '기기 활동 보고(보관함 열기·백업 등)',
  'company.business_verified': '사업자 진위 확인',
  'company.lookup': '거래처 사업자 조회',
  'company.registered': '기업 등록',
  'ledger.decided': '거래 확인·이의 기록',
  'ledger.recorded': '거래 등록',
  'ledger.replayed': '거래 등록(같은 요청 재전송)',
  'member.access_changed': '구성원 권한 변경',
};

export function LedgerPanel({ companyId, userId, view, companySide }: { companyId: string; userId: string; view: string; companySide: 'supplier' | 'buyer' }) {
  const params = useSearchParams();
  const filterQuery = params.toString();
  const router = useRouter();
  const filterKey = `moarc:delivery-filter:v1:${companyId}:${userId}`;
  const restored = useRef(false);
  useEffect(() => {
    if (view !== 'deliveries') return;
    const query = filterQuery;
    if (!restored.current) {
      restored.current = true;
      if (!query) { const saved = readPreference(filterKey, '', (value): value is string => typeof value === 'string' && !!safeReturnPath(`/deliveries?${value}`)); if (saved) { router.replace(safeReturnPath(`/deliveries?${saved}`)!, {scroll:false}); return; } }
    }
    const safe = safeReturnPath(`/deliveries?${query}`)?.split('?')[1];
    writePreference(filterKey, safe ?? null);
  }, [filterQuery, filterKey, router, view]);
  const { state, readAt, phase, error, refresh } = useWorkspaceState(companyId, view !== 'audit');
  const [logs, setLogs] = useState<SecurityEvent[] | null>(null);
  const [moreLogs, setMoreLogs] = useState(false);
  const [notice, setNotice] = useState('');
  const [pending, start] = useTransition();

  useEffect(() => {
    if (view !== 'audit') return;
    let active = true;
    workspaceRequest<SecurityEvent[]>('audit')
      .then((result) => {
        if (!active) return;
        setLogs(result);
        setMoreLogs(result.length >= AUDIT_PAGE_SIZE);
      })
      .catch(() => {
        if (active) setNotice('자료를 불러오지 못했습니다. 추가 인증과 보안 게이트웨이 상태를 확인해 주세요.');
      });
    return () => { active = false; };
  }, [view, companyId]);

  function run(work: () => Promise<void>) {
    start(async () => {
      setNotice('');
      try {
        await work();
      } catch (error) {
        setNotice(error instanceof Error ? error.message : '요청을 완료하지 못했습니다.');
      }
    });
  }

  if (view === 'audit') {
    return (
      <div className="space-y-5">
        {notice ? <Alert tone="danger">{notice}</Alert> : null}
        <Card title="접근과 변경 이력" description="서버가 검증한 행위와 기기가 보고한 행위를 구분해 기록합니다. 로컬 파일 열람은 기기 보고이며 독립적으로 증명한 사실이 아닙니다.">
          <Table head={<><th>시각</th><th>한 일</th><th>누가</th><th>검증값</th></>}>
            {(logs ?? []).map((log) => (
              <tr key={log.id}>
                <td className="tnum whitespace-nowrap">{formatDateTime(log.occurred_at)}</td>
                <td>{AUDIT_ACTION_LABEL[log.action] ?? log.action}</td>
                <td className="text-[14px]" title={log.actor_id}>{log.actor_id === userId ? '나' : `구성원 ${log.actor_id.slice(0, 8)}`}</td>
                <td className="tnum text-[13px] text-muted" title={log.event_hash}>{log.event_hash.slice(0, 12)}…</td>
              </tr>
            ))}
          </Table>
          {logs === null && !notice ? <p role="status" className="py-6 text-center text-[14px] text-muted">이용 기록을 불러오는 중…</p> : null}
          {logs?.length === 0 ? <p className="py-6 text-center text-[14px] text-muted">아직 기록이 없습니다.</p> : null}
          {logs?.length && moreLogs ? (
            <Button className="mt-3" disabled={pending} onClick={() => run(async () => {
              const rows = await workspaceRequest<SecurityEvent[]>('audit', { beforeId: String(logs.at(-1)!.id) });
              // 마지막 쪽이면 더 보기 버튼을 거둔다. 같은 기록이 겹쳐 오더라도 한 번만 보여 준다.
              const seen = new Set(logs.map((log) => log.id));
              setLogs([...logs, ...rows.filter((row) => !seen.has(row.id))]);
              setMoreLogs(rows.length >= AUDIT_PAGE_SIZE);
            })}>이전 이력 더 보기</Button>
          ) : null}
        </Card>
      </div>
    );
  }

  const current = companyEvents(state?.events ?? [], companyId, companySide);
  const decisions = new Map((state?.decisions ?? []).map(decision => [decision.event_id, decision]));
  const filter = deliveryFilter(params);
  const dated = current.filter(event => inPeriod(event.delivered_on, { key: 'filter', label: '', ...filter }));
  const visible = dated.filter(event => !filter.confirmation || confirmationOf(decisions.get(event.id)) === filter.confirmation);
  const filtered = Boolean(filter.from || filter.to || filter.confirmation);
  const statusLabels = { pending: '확인 대기', confirmed: '확인 완료', disputed: '이의 제기' };

  return (
    <div className="space-y-5">
      <WorkspaceSyncStatus readAt={readAt} phase={phase} refresh={refresh} />
      {error ? <Alert tone="danger">{error}{state ? ' 이전 조회 결과를 표시하고 있습니다.' : ''}</Alert> : null}
      {notice ? <Alert tone="danger">{notice}</Alert> : null}
      {!state ? <p role="status">거래 확인 기록을 불러오는 중…</p> : null}
      {state?.truncated ? <Alert tone="warn">최근 1,000건 기준입니다. 이전 거래는 이 화면에 포함되지 않습니다.</Alert> : null}
      {state ? (
        <>
        <div className="ledger-summary"><ConfirmationChart events={dated} decisions={decisions} truncated={state.truncated} from={filter.from} to={filter.to} selected={filter.confirmation} /></div>
        <Card title="상대방 거래 확인" description="품목·수량·단가·원본 파일은 포함하지 않습니다. 금액과 날짜가 다르면 확인 대신 이의를 기록해 주세요.">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <p className="text-[14px] text-muted" role="status">{filter.from || filter.to ? `납품일 ${filter.from ?? '전체'} ~ ${filter.to ?? '전체'} · ` : ''}{filter.confirmation ? `${statusLabels[filter.confirmation]} · ` : ''}표시 {visible.length}건 / 조회 {current.length}건</p>
            <div className="flex flex-wrap items-center gap-3">
              {filtered ? <Link prefetch={false} className="inline-flex min-h-11 items-center text-[14px] text-accent" href="/deliveries" onClick={() => writePreference(filterKey, null)}>필터 해제</Link> : null}
              <Button type="button" size="sm" variant="secondary" disabled={!visible.length} onClick={() => downloadFile(
                new Blob([deliveryListCsv(visible, decisions, companyId)], { type: 'text/csv;charset=utf-8' }), `거래목록-${seoulDay()}.csv`,
              )}>엑셀용 목록 내려받기</Button>
            </div>
          </div>
          <DataTable storageKey={`moarc:table:v1:${companyId}:${userId}:deliveries`} head={<><th>거래일·당사자</th><th>금액·만기</th><th>확인</th><th>작업</th></>}>
            {visible.map((event) => {
              const decision = decisions.get(event.id);
              return (
                <tr key={event.id}>
                  <td>{event.delivered_on}<p className="tnum text-[13px]">{formatBusinessNumber(event.supplier_number)} → {formatBusinessNumber(event.buyer_number)}</p><CopyButton value={event.id} label="거래번호" />{event.previous_id ? <p className="text-[13px] text-muted">이전 기록의 {event.reason_code === 'cancellation' ? '취소' : '정정'}</p> : null}</td>
                  <td><span className="inline-flex items-center gap-1">{formatRecordAmount(event.amount)}<CopyButton value={event.amount} label="금액" compact /></span><p className="text-[13px]">{event.due_on}</p></td>
                  <td>{decision?.decision === 'confirmed' ? '확인 완료' : decision?.decision === 'disputed' ? '이의 제기' : '확인 대기'}</td>
                  <td>{!decision && event.buyer_id === companyId ? (
                    <form onSubmit={(submitEvent) => {
                      submitEvent.preventDefault();
                      const form = new FormData(submitEvent.currentTarget);
                      const value = String(form.get('decision'));
                      // 확인·이의는 고칠 수 없는 기록이다(웹·iOS 같은 확인 절차). 금액과 날짜를 한 번 더 보여 주고 확인받는다.
                      const accepted = value === 'accepted';
                      if (!window.confirm(`${accepted ? '거래 사실을 확인할까요?' : `'${DECISION_LABEL[value] ?? '이의'}'를 기록할까요?`}\n\n${formatRecordAmount(event.amount)} · 납품 ${event.delivered_on}\n공급기업 ${formatBusinessNumber(event.supplier_number)}\n\n기록 후에는 수정할 수 없습니다.`)) return;
                      run(async () => {
                        await workspaceRequest('decide', {
                          eventId: event.id,
                          decision: value === 'accepted' ? 'confirmed' : 'disputed',
                          reasonCode: value,
                        });
                        await refresh();
                      });
                    }} className="flex gap-2">
                      <Select name="decision" aria-label="거래 확인 결과">
                        <option value="accepted">거래 사실 확인</option>
                        <option value="amount">금액 이의</option>
                        <option value="date">날짜 이의</option>
                        <option value="not_received">미수령</option>
                        <option value="other">기타 이의</option>
                      </Select>
                      <Button size="sm" disabled={pending}>기록</Button>
                    </form>
                  ) : null}</td>
                </tr>
              );
            })}
          </DataTable>
          {!visible.length ? <p className="py-6 text-center text-[14px] text-muted">{filtered ? '조건에 맞는 거래가 없습니다. 필터를 해제하면 다른 거래를 볼 수 있습니다.' : '확인할 거래가 없습니다.'}</p> : null}
        </Card>
        </>
      ) : null}
    </div>
  );
}
