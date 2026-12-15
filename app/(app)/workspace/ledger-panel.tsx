'use client';

import { useEffect, useState, useTransition } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { CopyButton } from '@/components/copy-button';
import { BULK_CONFIRM_LIMIT, bulkConfirmable, companyEvents, confirmationOf, deliveryFilter, inPeriod, seoulDay } from '@/lib/security/analytics';
import { sumRecordAmounts } from '@/lib/security/finance';
import { Alert, Box, Button, EmptyState, Row, RowDetail, Rows, formatBusinessNumber, formatDateTime } from '@/components/ui';
import { workspaceRequest } from '@/lib/security/api';
import { useWorkspaceState } from '@/components/use-workspace-state';
import { WorkspaceSyncStatus } from '@/components/workspace-sync-status';
import { useAppPath } from '@/components/app-path';
import { formatRecordAmount, type Decision, type LedgerEvent, type SecurityEvent, type WorkspaceState } from '@/lib/security/workspace';
import { downloadFile } from '@/lib/local/download';
import { confirmationRequestText, deliveryListCsv } from '@/lib/security/delivery-export';
import { CONFIRMATION_LABEL, CONFIRMATION_TONE, DECISION_REASONS, DECISION_REASON_LABEL, shortDate, type ConfirmationKey } from '@/lib/labels';

/** 이용 기록 한 번 조회 건수 (DB secure_workspace 의 audit 작업 limit 200 과 같은 값) */
const AUDIT_PAGE_SIZE = 200;

/** 서버 감사 기록의 행위 코드를 사람이 읽는 말로. 모르는 코드는 그대로 보여 준다. */
const AUDIT_ACTION_LABEL: Record<string, string> = {
  'audit.read': '이용 기록 보기',
  'workspace.read': '거래 현황 보기',
  'client.reported': '이 기기에서 장부 사용(열기·백업 등)',
  'company.business_verified': '사업자 확인',
  'company.lookup': '거래처 사업자 조회',
  'company.registered': '회사 등록',
  'ledger.decided': '거래 확인 결과 보내기',
  'ledger.recorded': '거래 기록',
  'ledger.replayed': '거래 기록(같은 요청 다시 보냄)',
  'member.access_changed': '구성원 권한 변경',
};

const FILTERS: { key: ConfirmationKey | 'all'; label: string }[] = [
  { key: 'all', label: '전체' },
  { key: 'pending', label: CONFIRMATION_LABEL.pending },
  { key: 'confirmed', label: CONFIRMATION_LABEL.confirmed },
  { key: 'disputed', label: CONFIRMATION_LABEL.disputed },
];

/** 구매기업의 확인. '맞아요' 한 번, 또는 '문제가 있어요'를 누르고 이유 하나를 고른다. */
function DecisionControl({ disabled, onDecide }: { disabled: boolean; onDecide: (reason: string) => void }) {
  const [problem, setProblem] = useState(false);
  if (!problem) return <div className="decision">
    <p className="decision-question">받은 내용과 맞나요?</p>
    <div className="row-actions mt-2">
      <Button disabled={disabled} onClick={() => onDecide('accepted')}>맞아요</Button>
      <Button variant="secondary" disabled={disabled} onClick={() => setProblem(true)}>문제가 있어요</Button>
    </div>
  </div>;
  return <form className="decision" onSubmit={event => { event.preventDefault(); onDecide(String(new FormData(event.currentTarget).get('reason') ?? '')); }}>
    <fieldset>
      <legend className="decision-question">어떤 문제인가요?</legend>
      <div className="mt-2 grid gap-2">
        {DECISION_REASONS.filter(reason => reason.value !== 'accepted').map((reason, index) => <label key={reason.value} className="decision-reason">
          <input type="radio" name="reason" value={reason.value} defaultChecked={index === 0} required className="size-5 accent-accent" />{reason.label}
        </label>)}
      </div>
    </fieldset>
    <div className="row-actions">
      <Button variant="danger" disabled={disabled}>문제 알리기</Button>
      <Button type="button" variant="soft" disabled={disabled} onClick={() => setProblem(false)}>돌아가기</Button>
    </div>
  </form>;
}

export function LedgerPanel({ companyId, companyName, userId, view, companySide }: { companyId: string; companyName: string; userId: string; view: string; companySide: 'supplier' | 'buyer' }) {
  const params = useSearchParams();
  const path = useAppPath();
  const { state, readAt, phase, error, refresh } = useWorkspaceState(companyId, view !== 'audit');
  const [logs, setLogs] = useState<SecurityEvent[] | null>(null);
  const [moreLogs, setMoreLogs] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'danger'; text: string } | null>(null);
  const [pending, start] = useTransition();
  // 최근 1,000건보다 오래된 거래(0064 history). anchor 는 처음 더 불러올 때 첫 화면의 가장 오래된 거래다.
  const [older, setOlder] = useState<{ anchorId: string; events: LedgerEvent[]; decisions: Decision[]; done: boolean } | null>(null);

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
        if (active) setNotice({ tone: 'danger', text: '이용 기록을 불러오지 못했어요. 잠시 뒤 다시 열어 주세요.' });
      });
    return () => { active = false; };
  }, [view, companyId]);

  function run(work: () => Promise<void>) {
    start(async () => {
      setNotice(null);
      try {
        await work();
      } catch (error) {
        setNotice({ tone: 'danger', text: error instanceof Error ? error.message : '보내지 못했어요. 다시 시도해 주세요.' });
      }
    });
  }

  if (view === 'audit') {
    return (
      <div className="stack">
        {notice ? <Alert tone={notice.tone}>{notice.text}</Alert> : null}
        <Box title="누가 언제 무엇을 했는지">
          <p className="mb-2 text-[15px] text-muted">서버가 확인한 일과, 기기가 알려 온 일(장부 열기 등)이 함께 있어요.</p>
          {logs === null && !notice ? <p role="status" className="py-6 text-center text-[15px] text-muted">이용 기록을 불러오는 중…</p> : null}
          {logs?.length === 0 ? <EmptyState title="아직 기록이 없어요" /> : null}
          {logs?.length ? <Rows label="이용 기록">
            {logs.map((log) => <Row key={log.id} title={AUDIT_ACTION_LABEL[log.action] ?? log.action}
              sub={`${formatDateTime(log.occurred_at)} · ${log.actor_id === userId ? '나' : `다른 구성원(${log.actor_id.slice(0, 8)})`}`} />)}
          </Rows> : null}
          {logs?.length && moreLogs ? (
            <Button className="mt-3 w-full" variant="soft" disabled={pending} onClick={() => run(async () => {
              const rows = await workspaceRequest<SecurityEvent[]>('audit', { beforeId: String(logs.at(-1)!.id) });
              // 마지막 쪽이면 더 보기 버튼을 거둔다. 같은 기록이 겹쳐 오더라도 한 번만 보여 준다.
              const seen = new Set(logs.map((log) => log.id));
              setLogs([...logs, ...rows.filter((row) => !seen.has(row.id))]);
              setMoreLogs(rows.length >= AUDIT_PAGE_SIZE);
            })}>이전 기록 더 보기</Button>
          ) : null}
        </Box>
      </div>
    );
  }

  const isBuyer = companySide === 'buyer';
  const stateOldest = state?.events.at(-1);
  // 더 불러온 뒤 새 거래가 들어와 첫 화면의 가장 오래된 거래가 바뀌면, 그 사이 거래가 빠질 수 있다. 처음부터 다시 보게 한다.
  const olderStale = Boolean(older && stateOldest && older.anchorId !== stateOldest.id);
  const merged = older && !olderStale ? [...(state?.events ?? []), ...older.events.filter(event => !state?.events.some(row => row.id === event.id))] : state?.events ?? [];
  const current = companyEvents(merged, companyId, companySide)
    .toSorted((left, right) => right.delivered_on.localeCompare(left.delivered_on) || right.created_at.localeCompare(left.created_at));
  const decisions = new Map([...(older && !olderStale ? older.decisions : []), ...(state?.decisions ?? [])].map(decision => [decision.event_id, decision]));
  const filter = deliveryFilter(params);
  const dated = current.filter(event => inPeriod(event.delivered_on, { key: 'filter', label: '', ...filter }));
  const visible = dated.filter(event => !filter.confirmation || confirmationOf(decisions.get(event.id)) === filter.confirmation);
  const count = (key: ConfirmationKey | 'all') => key === 'all' ? dated.length : dated.filter(event => confirmationOf(decisions.get(event.id)) === key).length;
  const thisYear = seoulDay().slice(0, 4);
  const dateQuery = new URLSearchParams({ ...(filter.from ? { from: filter.from } : {}), ...(filter.to ? { to: filter.to } : {}) });
  const hrefFor = (key: ConfirmationKey | 'all') => {
    const query = new URLSearchParams(dateQuery);
    if (key !== 'all') query.set('confirmation', key);
    return path(query.size ? `/deliveries?${query}` : '/deliveries');
  };

  function decide(event: LedgerEvent, reason: string) {
    const accepted = reason === 'accepted';
    // 확인 결과는 고칠 수 없는 기록이다(웹·iOS 같은 확인 절차). 금액과 날짜를 한 번 더 보여 주고 확인받는다.
    const question = accepted ? '이 거래가 맞다고 확인할까요?' : `‘${DECISION_REASON_LABEL[reason] ?? '문제가 있어요'}’라고 알릴까요?`;
    if (!window.confirm(`${question}\n\n${formatRecordAmount(event.amount)} · ${event.delivered_on} 납품\n공급 회사 ${formatBusinessNumber(event.supplier_number)}\n\n보낸 뒤에는 바꿀 수 없어요.`)) return;
    run(async () => {
      await workspaceRequest('decide', { eventId: event.id, decision: accepted ? 'confirmed' : 'disputed', reasonCode: reason });
      setNotice({ tone: 'ok', text: accepted ? '확인했어요. 공급 회사에 알려 드렸어요.' : '문제가 있다고 알렸어요. 공급 회사가 거래를 고쳐 다시 보내요.' });
      await refresh();
    });
  }

  /** 화면에 있는 가장 오래된 거래 앞의 거래를 500건씩 더 불러온다. */
  function loadOlder() {
    const anchor = state?.events.at(-1);
    if (!anchor) return;
    const fresh = !older || olderStale;
    const cursor = !fresh && older.events.length ? older.events[older.events.length - 1] : anchor;
    run(async () => {
      const page = await workspaceRequest<WorkspaceState>('history', { beforeAt: cursor.created_at, beforeId: cursor.id });
      setOlder(previous => {
        const base = fresh || !previous ? { anchorId: anchor.id, events: [], decisions: [], done: false } : previous;
        return { anchorId: base.anchorId, events: [...base.events, ...page.events], decisions: [...base.decisions, ...page.decisions], done: !page.truncated };
      });
    });
  }

  /**
   * 받은 거래 여러 건을 한 번에 '맞아요'로 확인한다. 고칠 수 없는 기록이므로 건수·합계·공급 회사 수·납품 기간을
   * 다시 보여 주고 확인받는다. 하나씩 보내고, 중간에 실패하면 몇 건까지 확인했는지 알려 준다.
   */
  function confirmAll(targets: LedgerEvent[]) {
    const days = targets.map(event => event.delivered_on).toSorted();
    const suppliers = new Set(targets.map(event => event.supplier_number)).size;
    const total = formatRecordAmount(sumRecordAmounts(targets.map(event => event.amount)));
    if (!window.confirm(`확인 전 거래 ${targets.length}건이 모두 받은 내용과 맞나요?\n\n합계 ${total} · 공급 회사 ${suppliers}곳\n납품일 ${days[0]} ~ ${days[days.length - 1]}\n\n보낸 뒤에는 바꿀 수 없어요. 하나라도 다르면 취소하고 그 거래만 ‘문제가 있어요’를 눌러 주세요.`)) return;
    run(async () => {
      let done = 0;
      try {
        for (const event of targets) {
          await workspaceRequest('decide', { eventId: event.id, decision: 'confirmed', reasonCode: 'accepted' });
          done += 1;
        }
        setNotice({ tone: 'ok', text: `${done}건을 확인했어요. 공급 회사에 알려 드렸어요.` });
      } catch (error) {
        setNotice({ tone: 'danger', text: `${targets.length}건 중 ${done}건을 확인했어요. 나머지는 확인하지 못했어요. ${error instanceof Error ? error.message : ''}`.trim() });
      } finally {
        await refresh();
      }
    });
  }
  const bulk = isBuyer ? bulkConfirmable(visible, decisions, companyId) : [];

  return (
    <div className="stack">
      <WorkspaceSyncStatus readAt={readAt} phase={phase} refresh={refresh} />
      {error ? <Alert tone="danger">{error}{state ? ' 마지막으로 불러온 내용을 보여 드려요.' : ''}</Alert> : null}
      {notice ? <Alert tone={notice.tone} onDismiss={() => setNotice(null)}>{notice.text}</Alert> : null}
      {state?.truncated ? <Alert tone="warn">최근 거래 1,000건만 먼저 보여 드려요. 목록 아래 ‘이전 거래 더 보기’로 더 볼 수 있어요.</Alert> : null}
      <nav className="chips" aria-label="확인 상태로 보기">
        {FILTERS.map(item => {
          const active = (filter.confirmation ?? 'all') === item.key;
          return <Link key={item.key} href={hrefFor(item.key)} prefetch={false} scroll={false} className="chip" aria-current={active ? 'true' : undefined}>
            {item.label}<span className="chip-count">{state ? count(item.key) : ''}</span>
          </Link>;
        })}
      </nav>
      {filter.from || filter.to ? <p className="period-filter" role="status">
        <span>{filter.from === filter.to && filter.from ? `${shortDate(filter.from, thisYear)} 납품만 보는 중` : `${filter.from ? shortDate(filter.from, thisYear) : '처음'} ~ ${filter.to ? shortDate(filter.to, thisYear) : '오늘'} 납품만 보는 중`}</span>
        <Link href={path(filter.confirmation ? `/deliveries?confirmation=${filter.confirmation}` : '/deliveries')} prefetch={false} scroll={false}>모든 날짜 보기</Link>
      </p> : null}
      {bulk.length >= 2 ? <div className="bulk-confirm box" role="group" aria-label="한 번에 확인">
        <p className="text-[15px] leading-6"><strong>확인 전 {bulk.length}건</strong> · 합계 <strong className="tnum">{formatRecordAmount(sumRecordAmounts(bulk.map(event => event.amount)))}</strong>
          {bulk.length === BULK_CONFIRM_LIMIT ? <span className="text-muted"> (한 번에 {BULK_CONFIRM_LIMIT}건까지)</span> : null}</p>
        <p className="mt-1 text-[14px] leading-6 text-muted">지금 보이는 확인 전 거래가 모두 맞으면 한 번에 확인할 수 있어요. 기간을 골라 나눠 확인해도 돼요.</p>
        <Button className="mt-3 w-full" disabled={pending} onClick={() => confirmAll(bulk)}>{bulk.length}건 모두 맞아요</Button>
      </div> : null}
      <Box>
        {!state ? <p role="status" className="py-8 text-center text-[16px] text-muted">거래를 불러오는 중…</p>
          : !visible.length ? <EmptyState title={filter.confirmation || filter.from || filter.to ? '여기에 맞는 거래가 없어요' : isBuyer ? '아직 받은 거래가 없어요' : '아직 보낸 거래가 없어요'}
            body={isBuyer ? '거래하는 회사가 납품을 기록하면 여기에 보여요.' : '장부에서 납품을 기록하면 상대 회사가 여기서 확인해요.'} />
          : <Rows label="거래 목록">
            {visible.map(event => {
              const decision = decisions.get(event.id);
              const status = confirmationOf(decision);
              const canDecide = !decision && event.buyer_id === companyId;
              return <RowDetail key={event.id} open={canDecide && visible.length <= 3}
                title={formatBusinessNumber(isBuyer ? event.supplier_number : event.buyer_number)}
                sub={`${shortDate(event.delivered_on, thisYear)} 납품 · 결제일 ${shortDate(event.due_on, thisYear)}${event.previous_id ? ` · ${event.reason_code === 'cancellation' ? '취소된' : '고친'} 거래` : ''}`}
                value={formatRecordAmount(event.amount)} note={canDecide ? '확인해 주세요' : CONFIRMATION_LABEL[status]} tone={canDecide ? 'accent' : CONFIRMATION_TONE[status]}>
                <dl>
                  <dt>금액</dt><dd className="tnum">{formatRecordAmount(event.amount)}</dd>
                  <dt>납품일</dt><dd>{shortDate(event.delivered_on, thisYear)}</dd>
                  <dt>결제일</dt><dd>{shortDate(event.due_on, thisYear)}</dd>
                  <dt>공급 회사</dt><dd className="tnum">{formatBusinessNumber(event.supplier_number)}</dd>
                  <dt>받은 회사</dt><dd className="tnum">{formatBusinessNumber(event.buyer_number)}</dd>
                  <dt>붙인 서류</dt><dd>{event.evidence_hashes.length ? `${event.evidence_hashes.length}개` : '없음'}</dd>
                  {decision ? <><dt>확인 결과</dt><dd>{DECISION_REASON_LABEL[decision.reason_code] ?? decision.reason_code} · {formatDateTime(decision.decided_at)}</dd></> : null}
                  <dt>거래 번호</dt><dd className="flex items-center justify-end gap-1"><span className="truncate font-mono text-[13px]">{event.id.slice(0, 8)}…</span><CopyButton value={event.id} label="거래 번호" compact /></dd>
                </dl>
                {canDecide ? <DecisionControl disabled={pending} onDecide={reason => decide(event, reason)} /> : null}
                {!decision && !canDecide ? <div className="mt-3 space-y-1">
                  <p className="text-[15px] text-muted">상대 회사가 확인하면 여기에 결과가 보여요. 알림 메일은 보내지 않으니, 메신저로 알리려면 확인 요청 문구를 복사해 보내 주세요.</p>
                  {event.supplier_id === companyId && event.reason_code !== 'cancellation'
                    ? <CopyButton value={confirmationRequestText(event, companyName, typeof window === 'undefined' ? '' : window.location.origin)} label="확인 요청 문구" caption="확인 요청 문구 복사" />
                    : null}
                </div> : null}
                {decision?.decision === 'disputed' && !isBuyer ? <p className="mt-3 text-[15px] text-danger">장부에서 이 거래를 ‘고치기’ 해서 다시 보내 주세요.</p> : null}
              </RowDetail>;
            })}
          </Rows>}
        {visible.length ? <button type="button" className="text-link mt-2" disabled={pending} onClick={() => run(async () => {
          // 내려받기도 이용 기록에 남긴다(0064). 기록하지 못하면 내려받지 않는다(원본 내려받기와 같은 순서).
          await workspaceRequest('client_event', { action: 'deliveries.exported' });
          downloadFile(new Blob([deliveryListCsv(visible, decisions, companyId)], { type: 'text/csv;charset=utf-8' }), `거래목록-${seoulDay()}.csv`);
        })}>엑셀용 목록 내려받기</button> : null}
        {state?.truncated ? <div className="mt-4 border-t border-line pt-4">
          {olderStale ? <p className="mb-2 text-[14px] leading-6 text-warn">새 거래가 들어와 목록이 밀렸어요. 이전 거래를 처음부터 다시 불러와 주세요.</p> : null}
          {older && !olderStale && older.done ? <p className="text-[14px] leading-6 text-muted">가장 오래된 거래까지 모두 불러왔어요.</p>
            : <Button variant="soft" className="w-full" disabled={pending} onClick={loadOlder}>{olderStale ? '이전 거래 처음부터 다시 보기' : '이전 거래 500건 더 보기'}</Button>}
          {older && !olderStale ? <p className="mt-2 text-[13px] leading-5 text-muted">이전 거래 {older.events.length.toLocaleString('ko-KR')}건을 더 불러왔어요. 위 목록·건수·엑셀 내려받기에 함께 들어가요.</p> : null}
        </div> : null}
      </Box>
    </div>
  );
}
