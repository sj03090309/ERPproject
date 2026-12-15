'use client';

import { useState } from 'react';
import { Alert, Box, Button, EmptyState, Field, Input, RowDetail, Rows, Select } from '@/components/ui';
import { seoulDay } from '@/lib/security/analytics';
import { formatRecordAmount, multiplyMoney } from '@/lib/security/workspace';
import { shortDate } from '@/lib/labels';
import { addOrder, linkOrder, matchOrder, orderCandidates, removeOrder, supplyAmountOf } from '@/lib/local/orders';
import type { LocalOrder, VaultData } from '@/lib/local/vault';
import type { VaultChange } from './collections-panel';

const PAGE = 20;

function OrderRow({ data, order, pending, change }: { data: VaultData; order: LocalOrder; pending: boolean; change: VaultChange }) {
  const match = matchOrder(data, order);
  const candidates = orderCandidates(data, order);
  const partner = data.partners.find(row => row.id === order.partnerId)?.name ?? '거래처 없음';
  const item = data.items.find(row => row.id === order.itemId)?.name ?? '품목 없음';
  const linkedDeliveries = new Set(match.deliveries.map(entry => entry.transaction.id));
  const linkedInvoices = new Set(match.invoices.map(entry => entry.row.record.id));
  const tone = match.code === 'matched' ? 'ok' : match.code === 'no_delivery' ? 'muted' : 'warn';
  return <RowDetail title={`${order.number} · ${item}`} sub={`${partner} · ${shortDate(order.date)} 발주`} value={formatRecordAmount(match.orderedAmount)} note={match.label} tone={tone}>
    <p className={match.code === 'matched' ? 'text-ok' : 'text-muted'}>{match.detail}</p>
    <dl>
      <dt>발주</dt><dd className="tnum">{order.quantity}개 · {formatRecordAmount(match.orderedAmount)}</dd>
      <dt>납품</dt><dd className="tnum">{match.deliveredQuantity}개 · {formatRecordAmount(match.deliveredAmount)}</dd>
      <dt>세금계산서 공급가액</dt><dd className="tnum">{match.invoices.length ? formatRecordAmount(match.invoicedAmount) : '-'}</dd>
    </dl>
    <form method="dialog" className="mt-3 space-y-3" key={`${order.deliveryIds.join()}|${order.invoiceIds.join()}|${candidates.deliveries.length}|${candidates.invoices.length}`} onSubmit={event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      void change(current => linkOrder(current, order.id, form.getAll('delivery').map(String), form.getAll('invoice').map(String)), 'order.linked', order.id, '연결을 저장했어요.');
    }}>
      <fieldset>
        <legend className="text-[15px] font-semibold">납품 연결</legend>
        {candidates.deliveries.length ? candidates.deliveries.map(({ transaction }) => <label key={transaction.id} className="flex min-h-11 items-center gap-3 text-[15px]">
          <input type="checkbox" name="delivery" value={transaction.id} defaultChecked={linkedDeliveries.has(transaction.id)} className="size-5 shrink-0 accent-accent" />
          <span className="tnum">{shortDate(transaction.date)} · {transaction.quantity}개 · {formatRecordAmount(multiplyMoney(transaction.quantity, transaction.unitPrice))}</span>
        </label>) : <p className="text-[14px] text-muted">같은 거래처·품목의 납품이 없어요.</p>}
      </fieldset>
      <fieldset>
        <legend className="text-[15px] font-semibold">세금계산서 연결</legend>
        {candidates.invoices.length ? candidates.invoices.map(entry => <label key={entry.row.record.id} className="flex min-h-11 items-center gap-3 text-[15px]">
          <input type="checkbox" name="invoice" value={entry.row.record.id} defaultChecked={linkedInvoices.has(entry.row.record.id)} className="size-5 shrink-0 accent-accent" />
          <span className="tnum break-all">{shortDate(entry.row.record.deliveredOn)} · 공급가액 {formatRecordAmount(supplyAmountOf(entry) ?? '0')} · {entry.row.cells[entry.batch.mapping.invoice]}</span>
        </label>) : <p className="text-[14px] text-muted">장부의 ‘파일로 등록’에서 세금계산서 XML 을 올리면 여기에서 고를 수 있어요.</p>}
      </fieldset>
      <div className="row-actions">
        <Button size="sm" disabled={pending}>연결 저장</Button>
        <Button size="sm" type="button" variant="soft" disabled={pending} onClick={() => { if (window.confirm(`발주 ‘${order.number}’를 지울까요? 납품과 세금계산서는 남아요.`)) void change(current => removeOrder(current, order.id), 'order.removed', order.id, '발주를 지웠어요.'); }}>발주 지우기</Button>
      </div>
    </form>
  </RowDetail>;
}

/** 발주·납품·세금계산서가 서로 맞는지 확인한다. 모두 이 기기에만 남는다. */
export function OrdersPanel({ data, pending, change }: { data: VaultData; pending: boolean; change: VaultChange }) {
  const [adding, setAdding] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const orders = (data.orders ?? []).toReversed();
  const ready = data.items.length > 0 && data.partners.length > 0;
  if (!ready) return <Box><EmptyState title="품목과 거래처를 먼저 등록해 주세요" body="발주는 거래처와 품목을 골라 적어요." /></Box>;
  return <Box title={`발주 ${orders.length ? `${orders.length}건` : ''}`.trim()} id="orders">
    {adding || !orders.length ? <form method="dialog" className="mb-4 space-y-3 rounded-2xl bg-background p-4" onSubmit={event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const get = (key: string) => String(form.get(key) ?? '').trim();
      const input = { number: get('number'), partnerId: get('partnerId'), itemId: get('itemId'), quantity: get('quantity'), unitPrice: get('unitPrice'), date: get('date') };
      void change(current => addOrder(current, input), 'order.created', input.number, '발주를 저장했어요. 납품과 세금계산서를 연결해 주세요.').then(saved => { if (saved) setAdding(false); });
    }}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="발주 번호"><Input name="number" required maxLength={1000} placeholder="예: PO-2026-001" /></Field>
        <Field label="발주일"><Input name="date" type="date" defaultValue={seoulDay()} required /></Field>
      </div>
      <Field label="거래처"><Select name="partnerId" required defaultValue={data.partners.length === 1 ? data.partners[0].id : ''}><option value="">거래처를 골라 주세요</option>{data.partners.map(partner => <option key={partner.id} value={partner.id}>{partner.name}</option>)}</Select></Field>
      <Field label="품목"><Select name="itemId" required defaultValue={data.items.length === 1 ? data.items[0].id : ''}><option value="">품목을 골라 주세요</option>{data.items.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</Select></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="발주 수량"><Input name="quantity" inputMode="decimal" pattern="[0-9]+(\.[0-9]{1,4})?" required /></Field>
        <Field label="단가 (부가세 빼고)"><Input name="unitPrice" inputMode="decimal" pattern="[0-9]+(\.[0-9]{1,4})?" required /></Field>
      </div>
      <div className="flex gap-2"><Button size="lg" className="flex-1" disabled={pending}>발주 저장</Button>{orders.length ? <Button type="button" size="lg" variant="soft" onClick={() => setAdding(false)}>닫기</Button> : null}</div>
    </form> : <Button size="lg" variant="soft" className="mb-3 w-full" onClick={() => setAdding(true)}>+ 발주 적기</Button>}
    {orders.length ? <Rows label="발주 목록">{orders.slice(0, limit).map(order => <OrderRow key={order.id} data={data} order={order} pending={pending} change={change} />)}</Rows> : null}
    {orders.length > limit ? <Button type="button" variant="soft" className="mt-3 w-full" onClick={() => setLimit(limit + PAGE)}>더 보기 ({orders.length - limit}개 남음)</Button> : null}
    {(data.orders?.length ?? 0) >= 10000 ? <Alert tone="warn">발주는 10,000건까지 저장할 수 있어요.</Alert> : null}
  </Box>;
}
