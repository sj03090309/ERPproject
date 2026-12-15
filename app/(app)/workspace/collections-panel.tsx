'use client';

import { useMemo, useState } from 'react';
import { Box, Button, EmptyState, Field, Input, RowDetail, Rows, formatBusinessNumber } from '@/components/ui';
import { seoulDay } from '@/lib/security/analytics';
import { sumRecordAmounts } from '@/lib/security/finance';
import { formatRecordAmount } from '@/lib/security/workspace';
import { shortDate } from '@/lib/labels';
import { addPayment, agingBuckets, orphanPayments, receivables, removePayment, type Receivable } from '@/lib/local/receivables';
import type { VaultData } from '@/lib/local/vault';

const PAGE = 20;
export type VaultChange = (change: (data: VaultData) => VaultData, action: string, id: string, done: string) => Promise<boolean>;

/** 받을 돈과 결제일이 지난 금액. 모두 이 기기 장부에서 계산하며 상대 회사에 보이지 않는다. */
export function CollectionsPanel({ data, pending, change }: { data: VaultData; pending: boolean; change: VaultChange }) {
  const [limit, setLimit] = useState(PAGE);
  const [paidLimit, setPaidLimit] = useState(PAGE);
  const today = seoulDay();
  // 거래가 수천 건이면 계산이 0.2초쯤 걸려, 장부가 바뀔 때만 다시 센다.
  const rows = useMemo(() => receivables(data, today), [data, today]);
  const open = rows.filter(row => Number(row.outstanding) > 0);
  const lastPaid = (row: Receivable) => row.payments.reduce((last, payment) => payment.paidOn > last ? payment.paidOn : last, '');
  const paid = rows.filter(row => Number(row.outstanding) === 0 && row.payments.length).toSorted((a, b) => lastPaid(b).localeCompare(lastPaid(a)));
  const orphans = orphanPayments(data, rows);
  const late = open.filter(row => row.overdueDays > 0);
  const buckets = agingBuckets(rows).filter(bucket => bucket.count);
  // 결제일이 가장 오래 지난 것부터 본다.
  const sorted = open.toSorted((a, b) => b.overdueDays - a.overdueDays || a.dueDate.localeCompare(b.dueDate));

  if (!rows.length && !orphans.length) return <Box><EmptyState title="받을 돈이 아직 없어요" body="납품을 기록하면 결제일에 맞춰 여기에 보여요." /></Box>;
  const list = (items: Receivable[], label: string) => <Rows label={label}>
    {items.map(row => <RowDetail key={row.id} title={row.partnerName} sub={`${row.label} · 결제일 ${shortDate(row.dueDate, today.slice(0, 4))}`}
      value={formatRecordAmount(Number(row.outstanding) > 0 ? row.outstanding : row.amount)}
      note={Number(row.outstanding) === 0 ? '다 받음' : row.overdueDays ? `${row.overdueDays}일 지남` : '결제일 전'} tone={Number(row.outstanding) === 0 ? 'ok' : row.overdueDays ? 'danger' : 'muted'}>
      <dl>
        <dt>거래 금액</dt><dd className="tnum">{formatRecordAmount(row.amount)}</dd>
        <dt>받은 금액</dt><dd className="tnum">{formatRecordAmount(row.paid)}</dd>
        <dt>납품일</dt><dd>{shortDate(row.date)}</dd>
        {row.buyerNumber ? <><dt>사업자등록번호</dt><dd className="tnum">{formatBusinessNumber(row.buyerNumber)}</dd></> : null}
      </dl>
      {row.notice ? <p className="mt-2 text-[14px] leading-6 text-muted">{row.notice}</p> : null}
      {row.payments.length ? <ul className="mt-3 space-y-1 text-[15px]" aria-label="받은 내역">
        {row.payments.map(payment => <li key={payment.id} className="flex min-h-11 items-center justify-between gap-3">
          <span className="tnum">{shortDate(payment.paidOn)} · {formatRecordAmount(payment.amount)}</span>
          <Button type="button" size="sm" variant="soft" disabled={pending} onClick={() => { if (window.confirm('이 수금 기록을 지울까요?')) void change(current => removePayment(current, payment.id), 'payment.removed', row.id, '수금 기록을 지웠어요.'); }}>지우기</Button>
        </li>)}
      </ul> : null}
      {Number(row.outstanding) > 0 ? <form method="dialog" className="mt-3 space-y-3" key={row.outstanding} onSubmit={event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const input = { amount: String(form.get('amount') ?? ''), paidOn: String(form.get('paidOn') ?? '') };
        void change(current => addPayment(current, row.id, input, seoulDay()), 'payment.created', row.id, '받은 돈을 적었어요.');
      }}>
        <div className="grid grid-cols-2 gap-3">
          <Field label="받은 금액"><Input name="amount" inputMode="decimal" defaultValue={row.outstanding.replace(/\.?0+$/, '')} required /></Field>
          <Field label="받은 날짜"><Input name="paidOn" type="date" defaultValue={today} max={today} required /></Field>
        </div>
        <Button className="w-full" disabled={pending}>받았다고 적기</Button>
      </form> : null}
    </RowDetail>)}
  </Rows>;

  return <>
    <Box title="받을 돈" id="collections-summary">
      <p className="big-amount">{formatRecordAmount(sumRecordAmounts(open.map(row => row.outstanding)))}</p>
      <p className={`mt-1 text-[15px] ${late.length ? 'text-danger' : 'text-muted'}`}>{late.length ? `결제일 지남 ${late.length}건 · ${formatRecordAmount(sumRecordAmounts(late.map(row => row.outstanding)))}` : '결제일이 지난 돈은 없어요.'}</p>
      {buckets.length ? <dl className="aging" aria-label="지난 기간별 금액">
        {buckets.map(bucket => <div key={bucket.key}><dt>{bucket.label}</dt><dd className="tnum">{formatRecordAmount(bucket.amount)}</dd></div>)}
      </dl> : null}
    </Box>
    <Box title={`아직 못 받은 거래 ${open.length}건`} id="collections-open">
      {open.length ? list(sorted.slice(0, limit), '못 받은 거래') : <p className="py-4 text-center text-[15px] text-muted">모두 받았어요.</p>}
      {sorted.length > limit ? <Button type="button" variant="soft" className="mt-3 w-full" onClick={() => setLimit(limit + PAGE)}>더 보기 ({sorted.length - limit}개 남음)</Button> : null}
    </Box>
    {paid.length ? <details className="box text-[15px]"><summary className="cursor-pointer font-semibold">다 받은 거래 {paid.length}건</summary><div className="mt-3">{list(paid.slice(0, paidLimit), '다 받은 거래')}
      {paid.length > paidLimit ? <Button type="button" variant="soft" className="mt-3 w-full" onClick={() => setPaidLimit(paidLimit + PAGE)}>더 보기 ({paid.length - paidLimit}개 남음)</Button> : null}
    </div></details> : null}
    {orphans.length ? <Box title={`거래가 없어진 수금 ${orphans.length}건`} id="collections-orphans">
      <p className="text-[14px] leading-6 text-muted">취소한 거래에 적은 돈이에요. 새 거래에 다시 적고 여기서는 지워 주세요.</p>
      <ul className="mt-2 space-y-1 text-[15px]" aria-label="거래가 없어진 수금">
        {orphans.map(payment => <li key={payment.id} className="flex min-h-11 items-center justify-between gap-3">
          <span className="tnum">{shortDate(payment.paidOn)} · {formatRecordAmount(payment.amount)}</span>
          <Button type="button" size="sm" variant="soft" disabled={pending} onClick={() => { if (window.confirm('이 수금 기록을 지울까요?')) void change(current => removePayment(current, payment.id), 'payment.removed', payment.recordId, '수금 기록을 지웠어요.'); }}>지우기</Button>
        </li>)}
      </ul>
    </Box> : null}
  </>;
}
