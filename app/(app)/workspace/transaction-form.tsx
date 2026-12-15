'use client';

import Link from 'next/link';
import type { FormEvent } from 'react';
import { DraftForm } from '@/components/draft-form';
import { FilePicker } from '@/components/file-picker';
import { Alert, Button, Choice, Field, Input, Select } from '@/components/ui';
import { AmountPreview, DueDateShortcuts } from '@/components/transaction-form-helpers';
import { DOCUMENT_ACCEPT, DOCUMENT_HELP } from '@/lib/local/documents';
import { daysBetween, shiftDay } from '@/lib/security/analytics';
import type { LocalTransaction, VaultData } from '@/lib/local/vault';
import { useAppPath } from '@/components/app-path';

export type WriteMode = { kind: 'new' } | { kind: 'copy'; source: LocalTransaction } | { kind: 'fix' | 'cancel'; source: LocalTransaction };

/**
 * 거래 기록 화면. 꼭 필요한 칸(거래 종류·거래처·품목·수량·단가·날짜)만 먼저 보이고,
 * 메모와 서류는 '메모·서류 추가'를 눌렀을 때 나온다. 저장 버튼은 하나다.
 */
export function TransactionForm({ data, mode, today, scope, encryptionKey, pending, onSubmit, onDirtyChange, onStartBlank }: {
  data: VaultData; mode: WriteMode; today: string; scope: string; encryptionKey: CryptoKey; pending: boolean;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void; onDirtyChange: (dirty: boolean) => void; onStartBlank: () => void;
}) {
  const path = useAppPath();
  const source = mode.kind === 'new' ? undefined : mode.source;
  const fixing = mode.kind === 'fix' || mode.kind === 'cancel';
  // 고칠 때는 원래 값을 그대로 불러온다(거래일이 오늘로 바뀌는 사고 방지). 새 거래의 결제일은 30일 뒤,
  // '복사해서 새로 쓰기'는 원래 거래의 결제 기간을 그대로 쓴다.
  const defaultDate = fixing ? source!.date : today;
  const defaultDue = fixing ? source!.dueDate : shiftDay(today, source ? Math.max(0, daysBetween(source.date, source.dueDate) ?? 30) : 30);
  const recentItemIds = [...new Set(data.transactions.toReversed().map(transaction => transaction.itemId))].slice(0, 5);
  const recentPartnerIds = [...new Set(data.transactions.toReversed().map(transaction => transaction.partnerId).filter(Boolean))].slice(0, 5);
  const numbered = data.partners.filter(partner => /^\d{10}$/.test(partner.businessNumber));
  const title = mode.kind === 'fix' ? '거래 고치기' : mode.kind === 'cancel' ? '거래 취소하기' : mode.kind === 'copy' ? '복사해서 새로 쓰기' : '거래 기록하기';
  const itemName = (id: string) => data.items.find(item => item.id === id)?.name ?? '품목 없음';
  const partnerName = (id: string | null) => data.partners.find(partner => partner.id === id)?.name ?? '거래처 없음';

  return <div className="write">
    <Link href={path('/inventory')} prefetch={false} className="text-link" scroll={false}>← 거래 목록</Link>
    <h2 className="page-title mt-1">{title}</h2>
    {fixing ? <p className="page-lead">{itemName(source!.itemId)} · {partnerName(source!.partnerId)} · 원래 기록은 그대로 남고, 고친 내용이 새 기록으로 더해져요. 납품이라면 상대 회사가 다시 확인해요.</p> : null}
    <div className="box mt-5">
      <DraftForm key={`${mode.kind}:${source?.id ?? ''}`} busy={pending} initialDirty={mode.kind === 'copy'} onDirtyChange={onDirtyChange} scope={scope} encryptionKey={encryptionKey} onSubmit={onSubmit}>
        {fixing ? <>
          <Choice legend="무엇을 할까요?" name="reasonCode" defaultValue={mode.kind === 'cancel' ? 'cancellation' : 'correction'}
            options={[{ value: 'correction', label: '내용 고치기' }, { value: 'cancellation', label: '거래 취소하기', hint: '금액이 0원이 돼요' }]} />
          <Field label="이유"><Input name="reason" required maxLength={1000} placeholder="예: 수량을 잘못 적었어요" /></Field>
        </> : <>
          {mode.kind === 'copy' ? <Alert>거래처·품목·수량·단가를 그대로 가져왔어요. 날짜와 금액을 확인하고, 서류가 있다면 다시 붙여 주세요.</Alert> : null}
          <Choice legend="어떤 거래인가요?" name="kind" defaultValue={source?.kind === 'inbound' ? 'inbound' : 'outbound'}
            options={[{ value: 'outbound', label: '납품', hint: '물건을 보냈어요' }, { value: 'inbound', label: '입고', hint: '물건을 받았어요' }]} />
          <Field label="거래처">
            <Select name="partnerId" defaultValue={source?.partnerId ?? (numbered.length === 1 ? numbered[0].id : '')} required>
              <option value="">거래처를 골라 주세요</option>
              {recentPartnerIds.length ? <optgroup label="최근 거래">{recentPartnerIds.map(id => data.partners.find(partner => partner.id === id)).filter(Boolean).map(partner => <option key={partner!.id} value={partner!.id}>{partner!.name}</option>)}</optgroup> : null}
              <optgroup label="전체 거래처">{data.partners.filter(partner => !recentPartnerIds.includes(partner.id)).map(partner => <option key={partner.id} value={partner.id}>{partner.businessNumber ? partner.name : `${partner.name} (번호 없음 · 입고만)`}</option>)}</optgroup>
            </Select>
          </Field>
          <Field label="품목">
            <Select name="itemId" defaultValue={source?.itemId ?? (data.items.length === 1 ? data.items[0].id : '')} required>
              <option value="">품목을 골라 주세요</option>
              {recentItemIds.length ? <optgroup label="최근 거래">{recentItemIds.map(id => data.items.find(item => item.id === id)).filter(Boolean).map(item => <option key={item!.id} value={item!.id}>{item!.name}</option>)}</optgroup> : null}
              <optgroup label="전체 품목">{data.items.filter(item => !recentItemIds.includes(item.id)).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</optgroup>
            </Select>
          </Field>
        </>}
        <div className="grid grid-cols-2 gap-3">
          <Field label="수량"><Input name="quantity" defaultValue={source?.quantity} inputMode="decimal" pattern="[0-9]+(\.[0-9]{1,4})?" placeholder="0" required /></Field>
          <Field label="단가 (1개 값)"><Input name="unitPrice" defaultValue={source?.unitPrice} inputMode="decimal" pattern="[0-9]+(\.[0-9]{1,4})?" placeholder="원" required /></Field>
        </div>
        <AmountPreview />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="거래일"><Input name="date" type="date" defaultValue={defaultDate} required /></Field>
          <Field label="결제일" hint="대금을 주고받기로 한 날이에요."><Input name="dueDate" type="date" defaultValue={defaultDue} required /></Field>
        </div>
        <DueDateShortcuts disabled={pending} />
        <details className="more" open={fixing || undefined}>
          <summary>메모 · 서류 붙이기 <span className="text-muted">(선택)</span></summary>
          <div className="more-body">
            <Field label="메모"><Input name="memo" defaultValue={source?.memo} maxLength={1000} placeholder="예: 거래명세서 번호" /></Field>
            <Field label="서류 붙이기" hint={DOCUMENT_HELP}><FilePicker name="file" multiple accept={DOCUMENT_ACCEPT} /></Field>
            {data.documents.length ? <fieldset>
              <legend className="mb-2 text-[15px] font-semibold">저장해 둔 서류에서 고르기</legend>
              <div className="max-h-48 space-y-1 overflow-y-auto">{data.documents.map(file => <label key={file.id} className="flex min-h-11 items-start gap-3 break-all text-[15px]"><input name="documentId" type="checkbox" value={file.id} className="mt-1 size-5 shrink-0 accent-accent" />{file.name}</label>)}</div>
            </fieldset> : null}
            {fixing && source!.attachments.length ? <p className="text-[14px] text-muted">원래 기록에 붙은 서류 {source!.attachments.length}개도 함께 이어져요.</p> : null}
          </div>
        </details>
        {mode.kind === 'copy' ? <>
          <label className="flex min-h-11 items-start gap-3 text-[15px]"><input name="copyReviewed" type="checkbox" required className="mt-1 size-5 accent-accent" />날짜와 금액을 다시 확인했어요.</label>
          <button type="button" className="text-link" onClick={onStartBlank}>빈 칸으로 새로 쓰기</button>
        </> : null}
        <Button size="lg" className="w-full" disabled={pending}>{pending ? '저장하는 중…' : '저장하기'}</Button>
        <p className="text-[14px] leading-6 text-muted">납품은 저장하면 상대 회사에 금액과 날짜만 보내요. 품목·단가·메모·서류는 이 기기에만 남아요.</p>
      </DraftForm>
    </div>
  </div>;
}
