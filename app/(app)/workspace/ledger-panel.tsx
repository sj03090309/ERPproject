'use client';

import { useEffect, useState, useTransition } from 'react';
import { Alert, Button, Card, Select, Table, formatDateTime } from '@/components/ui';
import { workspaceRequest } from '@/lib/security/api';
import type { SecurityEvent, WorkspaceState } from '@/lib/security/workspace';
import { formatRecordAmount } from '@/lib/security/workspace';

export function LedgerPanel({ companyId, view }: { companyId: string; view: string }) {
  const [state, setState] = useState<WorkspaceState | null>(null);
  const [logs, setLogs] = useState<SecurityEvent[]>([]);
  const [notice, setNotice] = useState('');
  const [pending, start] = useTransition();

  async function refresh() {
    setState(await workspaceRequest<WorkspaceState>('state'));
  }

  useEffect(() => {
    let active = true;
    const request = view === 'audit'
      ? workspaceRequest<SecurityEvent[]>('audit')
      : workspaceRequest<WorkspaceState>('state');
    request
      .then((result) => {
        if (!active) return;
        if (view === 'audit') setLogs(result as SecurityEvent[]);
        else setState(result as WorkspaceState);
      })
      .catch(() => {
        if (active) setNotice('자료를 불러오지 못했습니다. 추가 인증과 보안 게이트웨이 상태를 확인해 주세요.');
      });
    return () => { active = false; };
  }, [view]);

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
          <Table head={<><th>시각</th><th>행위</th><th>행위자</th><th>기록 해시</th></>}>
            {logs.map((log) => (
              <tr key={log.id}>
                <td>{formatDateTime(log.occurred_at)}</td>
                <td>{log.action}</td>
                <td className="break-all text-xs">{log.actor_id}</td>
                <td className="max-w-60 break-all text-xs">{log.event_hash}</td>
              </tr>
            ))}
          </Table>
          {logs.length >= 200 ? (
            <Button className="mt-3" disabled={pending} onClick={() => run(async () => {
              const rows = await workspaceRequest<SecurityEvent[]>('audit', { beforeId: String(logs.at(-1)!.id) });
              setLogs([...logs, ...rows]);
            })}>이전 이력 더 보기</Button>
          ) : null}
        </Card>
      </div>
    );
  }

  const events = state?.events ?? [];
  const superseded = new Set(events.flatMap((event) => event.previous_id ? [event.previous_id] : []));
  const current = events.filter((event) => !superseded.has(event.id) && event.buyer_id === companyId);

  return (
    <div className="space-y-5">
      {notice ? <Alert tone="danger">{notice}</Alert> : null}
      {!state ? <p role="status">거래 확인 기록을 불러오는 중…</p> : null}
      {state?.truncated ? <Alert tone="warn">최근 1,000건 기준입니다. 이전 거래는 이 화면에 포함되지 않습니다.</Alert> : null}
      {state ? (
        <Card title="상대방 거래 확인" description="품목·수량·단가·원본 파일은 포함하지 않습니다. 금액과 날짜가 다르면 확인 대신 이의를 기록해 주세요.">
          <Table head={<><th>거래일·당사자</th><th>금액·만기</th><th>확인</th><th>작업</th></>}>
            {current.map((event) => {
              const decision = state.decisions.find((row) => row.event_id === event.id);
              return (
                <tr key={event.id}>
                  <td>{event.delivered_on}<p className="text-xs">{event.supplier_number} → {event.buyer_number}</p>{event.previous_id ? <p className="text-xs text-muted">이전 기록의 {event.reason_code === 'cancellation' ? '취소' : '정정'}</p> : null}</td>
                  <td>{formatRecordAmount(event.amount)}<p className="text-xs">{event.due_on}</p></td>
                  <td>{decision?.decision === 'confirmed' ? '확인 완료' : decision?.decision === 'disputed' ? '이의 제기' : '확인 대기'}</td>
                  <td>{!decision ? (
                    <form onSubmit={(submitEvent) => {
                      submitEvent.preventDefault();
                      const form = new FormData(submitEvent.currentTarget);
                      const value = String(form.get('decision'));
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
          </Table>
        </Card>
      ) : null}
    </div>
  );
}
