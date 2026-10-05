'use client';

import { useState } from 'react';
import { CopyButton } from '@/components/copy-button';
import { Button, EmptyState, Field, Input, RowDetail, Rows, formatBusinessNumber, type Tone } from '@/components/ui';
import { lockedReason, masterUsage, type MasterKind } from '@/lib/local/masters';
import { shortDate } from '@/lib/labels';
import { formatRecordAmount, multiplyMoney } from '@/lib/security/workspace';
import type { Attachment, LocalTransaction, VaultData } from '@/lib/local/vault';

const PAGE = 20;

/** 많을 때만 검색 칸과 '더 보기'를 보여 준다. 적으면 목록만. */
function useVisible<T>(rows: T[], text: (row: T) => string) {
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const needle = query.trim().toLocaleLowerCase();
  const matched = needle ? rows.filter(row => text(row).toLocaleLowerCase().includes(needle)) : rows;
  const search = rows.length > 8
    ? <Input type="search" aria-label="목록에서 찾기" placeholder="찾을 이름을 입력해 주세요" value={query} onChange={event => { setQuery(event.target.value); setLimit(PAGE); }} className="mb-2" />
    : null;
  const more = matched.length > limit
    ? <Button type="button" variant="soft" className="mt-3 w-full" onClick={() => setLimit(limit + PAGE)}>더 보기 ({matched.length - limit}개 남음)</Button>
    : null;
  return { visible: matched.slice(0, limit), search, more, empty: needle && !matched.length ? <p className="py-6 text-center text-[15px] text-muted">‘{query.trim()}’와 맞는 항목이 없어요.</p> : null };
}

function amountOf(transaction: LocalTransaction) {
  if (transaction.reasonCode === 'cancellation') return '0원';
  try { return formatRecordAmount(multiplyMoney(transaction.quantity, transaction.unitPrice)); } catch { return '-'; }
}

function statusOf(transaction: LocalTransaction, superseded: boolean): { note: string; tone: Tone } {
  if (superseded) return { note: '고친 기록', tone: 'muted' };
  if (transaction.reasonCode === 'cancellation') return { note: '취소함', tone: 'muted' };
  if (transaction.kind !== 'outbound') return { note: '저장됨', tone: 'muted' };
  return transaction.published ? { note: '보냄', tone: 'ok' } : { note: '보내지 못함', tone: 'danger' };
}

const KIND_LABEL: Record<LocalTransaction['kind'], string> = { outbound: '납품', inbound: '입고', adjustment: '재고 조정' };

export function TransactionList({ data, pending, onWrite, onRetry, onDownload }: {
  data: VaultData; pending: boolean;
  onWrite: (mode: 'fix' | 'cancel' | 'copy', id: string) => void;
  onRetry: (transaction: LocalTransaction) => void; onDownload: (file: Attachment) => void;
}) {
  const superseded = new Set(data.transactions.flatMap(transaction => transaction.previousId ? [transaction.previousId] : []));
  const item = (id: string) => data.items.find(row => row.id === id)?.name ?? '품목 없음';
  const partner = (id: string | null) => data.partners.find(row => row.id === id)?.name ?? '거래처 없음';
  const rows = data.transactions.toReversed();
  const { visible, search, more, empty } = useVisible(rows, row => `${item(row.itemId)} ${partner(row.partnerId)} ${row.memo} ${row.date}`);
  if (!rows.length) return null;
  return <>
    {search}
    <Rows label="거래 목록">
      {visible.map(transaction => {
        const old = superseded.has(transaction.id);
        const status = statusOf(transaction, old);
        return <RowDetail key={transaction.id} title={item(transaction.itemId)}
          sub={`${KIND_LABEL[transaction.kind]} · ${partner(transaction.partnerId)} · ${shortDate(transaction.date)}`}
          value={amountOf(transaction)} note={status.note} tone={status.tone}>
          <dl>
            <dt>수량 × 단가</dt><dd className="tnum">{transaction.quantity} × {transaction.unitPrice}원</dd>
            <dt>거래일</dt><dd>{shortDate(transaction.date)}</dd>
            <dt>결제일</dt><dd>{shortDate(transaction.dueDate)}</dd>
            {transaction.memo ? <><dt>메모</dt><dd>{transaction.memo}</dd></> : null}
            {transaction.reason ? <><dt>{transaction.reasonCode === 'cancellation' ? '취소 이유' : '고친 이유'}</dt><dd>{transaction.reason}</dd></> : null}
          </dl>
          {transaction.attachments.length ? <div className="mt-3 flex flex-wrap gap-2">{transaction.attachments.map(file => <Button key={file.id} size="sm" variant="secondary" disabled={pending} onClick={() => onDownload(file)}>{file.name} 받기</Button>)}</div> : null}
          {status.note === '보내지 못함' ? <p className="mt-3 text-[15px] text-danger">상대 회사에 아직 보내지 못했어요. 인터넷 연결을 확인하고 다시 보내 주세요.</p> : null}
          <div className="row-actions">
            {!transaction.published && transaction.kind === 'outbound' && !old ? <Button size="sm" disabled={pending} onClick={() => onRetry(transaction)}>다시 보내기</Button> : null}
            {!old && transaction.reasonCode !== 'cancellation' ? <>
              <Button size="sm" variant="secondary" onClick={() => onWrite('fix', transaction.id)}>고치기</Button>
              <Button size="sm" variant="secondary" onClick={() => onWrite('cancel', transaction.id)}>취소하기</Button>
            </> : null}
            {transaction.kind !== 'adjustment' && transaction.reasonCode !== 'cancellation' ? <Button size="sm" variant="soft" onClick={() => onWrite('copy', transaction.id)}>복사해서 새로 쓰기</Button> : null}
          </div>
        </RowDetail>;
      })}
    </Rows>
    {empty}{more}
  </>;
}

type ItemFields = { name: string; code: string; unit: string; spec: string };
type PartnerFields = { name: string; businessNumber: string; contact: string; terms: string };
const field = (form: FormData, name: string) => String(form.get(name) ?? '');

/** 고치기·지우기 버튼. 보낸 거래가 쓰는 항목은 증빙값을 지키려고 막고, 왜 막혔는지 알려 준다(lib/local/masters.ts). */
function MasterActions({ data, kind, id, name, pending, onEdit, onRemove }: {
  data: VaultData; kind: MasterKind; id: string; name: string; pending: boolean; onEdit: () => void; onRemove: (id: string) => void;
}) {
  const usage = masterUsage(data, kind, id);
  const reason = lockedReason(usage);
  return <>
    {reason ? <p className="mt-3 text-[14px] leading-6 text-muted">{reason}</p> : null}
    {usage.editable || usage.removable ? <div className="row-actions">
      {usage.editable ? <Button size="sm" variant="secondary" disabled={pending} onClick={onEdit}>고치기</Button> : null}
      {usage.removable ? <Button size="sm" variant="soft" disabled={pending} onClick={() => { if (window.confirm(`‘${name}’을(를) 지울까요? 이 기기 장부에서 지워져요.`)) onRemove(id); }}>지우기</Button> : null}
    </div> : null}
  </>;
}

export function ItemList({ data, pending, onSave, onRemove }: {
  data: VaultData; pending: boolean; onSave: (id: string, fields: ItemFields) => Promise<boolean>; onRemove: (id: string) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const { visible, search, more, empty } = useVisible(data.items, row => `${row.name} ${row.code} ${row.spec}`);
  if (!data.items.length) return <EmptyState title="아직 등록한 품목이 없어요" body="거래할 물건을 먼저 등록해 주세요." />;
  return <>
    {search}
    <Rows label="품목 목록">
      {visible.map(row => <RowDetail key={row.id} title={row.name} sub={[row.code, row.unit, row.spec].filter(Boolean).join(' · ') || '추가 정보 없음'} open={editing === row.id || undefined}>
        {editing === row.id ? <form method="dialog" className="space-y-3" onSubmit={event => {
          event.preventDefault(); const form = new FormData(event.currentTarget);
          void onSave(row.id, { name: field(form, 'name'), code: field(form, 'code'), unit: field(form, 'unit'), spec: field(form, 'spec') }).then(saved => { if (saved) setEditing(null); });
        }}>
          <Field label="품목명"><Input name="name" defaultValue={row.name} required maxLength={1000} /></Field>
          <div className="grid grid-cols-2 gap-3"><Field label="품목 코드 (선택)"><Input name="code" defaultValue={row.code} maxLength={1000} /></Field><Field label="단위"><Input name="unit" defaultValue={row.unit} maxLength={1000} /></Field></div>
          <Field label="규격 (선택)"><Input name="spec" defaultValue={row.spec} maxLength={1000} /></Field>
          <div className="row-actions"><Button size="sm" disabled={pending}>{pending ? '저장하는 중…' : '고친 내용 저장'}</Button><Button size="sm" type="button" variant="soft" onClick={() => setEditing(null)}>닫기</Button></div>
        </form> : <>
          <dl>
            <dt>품목 코드</dt><dd>{row.code || '-'} {row.code ? <CopyButton value={row.code} label="품목 코드" compact /> : null}</dd>
            <dt>단위</dt><dd>{row.unit || '-'}</dd>
            <dt>규격</dt><dd>{row.spec || '-'}</dd>
          </dl>
          <MasterActions data={data} kind="item" id={row.id} name={row.name} pending={pending} onEdit={() => setEditing(row.id)} onRemove={onRemove} />
        </>}
      </RowDetail>)}
    </Rows>
    {empty}{more}
  </>;
}

export function PartnerList({ data, pending, onSave, onRemove }: {
  data: VaultData; pending: boolean; onSave: (id: string, fields: PartnerFields) => Promise<boolean>; onRemove: (id: string) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const { visible, search, more, empty } = useVisible(data.partners, row => `${row.name} ${row.businessNumber} ${row.contact}`);
  if (!data.partners.length) return <EmptyState title="아직 등록한 거래처가 없어요" body="물건을 주고받는 회사를 등록해 주세요." />;
  return <>
    {search}
    <Rows label="거래처 목록">
      {visible.map(row => <RowDetail key={row.id} title={row.name} open={editing === row.id || undefined}
        sub={row.businessNumber ? formatBusinessNumber(row.businessNumber) : '사업자등록번호 없음'}
        note={row.businessNumber ? undefined : '납품 기록 불가'} tone="warn">
        {editing === row.id ? <form method="dialog" className="space-y-3" onSubmit={event => {
          event.preventDefault(); const form = new FormData(event.currentTarget);
          void onSave(row.id, { name: field(form, 'name'), businessNumber: field(form, 'number'), contact: field(form, 'contact'), terms: field(form, 'terms') }).then(saved => { if (saved) setEditing(null); });
        }}>
          <Field label="거래처명"><Input name="name" defaultValue={row.name} required maxLength={1000} /></Field>
          <Field label="사업자등록번호" hint="숫자 10자리예요. 하이픈(-)은 넣어도 돼요."><Input name="number" defaultValue={row.businessNumber ? formatBusinessNumber(row.businessNumber) : ''} inputMode="numeric" pattern="[0-9]{3}-?[0-9]{2}-?[0-9]{5}" maxLength={12} placeholder="000-00-00000" title="사업자등록번호 10자리" /></Field>
          <Field label="연락처 (선택)"><Input name="contact" defaultValue={row.contact} maxLength={1000} /></Field>
          <Field label="결제 조건 (선택)"><Input name="terms" defaultValue={row.terms} maxLength={1000} /></Field>
          <div className="row-actions"><Button size="sm" disabled={pending}>{pending ? '저장하는 중…' : '고친 내용 저장'}</Button><Button size="sm" type="button" variant="soft" onClick={() => setEditing(null)}>닫기</Button></div>
        </form> : <>
          <dl>
            <dt>사업자등록번호</dt><dd className="tnum">{row.businessNumber ? <>{formatBusinessNumber(row.businessNumber)} <CopyButton value={row.businessNumber} label="사업자등록번호" compact /></> : '없음 · 납품을 기록하려면 번호가 필요해요'}</dd>
            <dt>연락처</dt><dd>{row.contact || '-'}</dd>
            <dt>결제 조건</dt><dd>{row.terms || '-'}</dd>
          </dl>
          <MasterActions data={data} kind="partner" id={row.id} name={row.name} pending={pending} onEdit={() => setEditing(row.id)} onRemove={onRemove} />
        </>}
      </RowDetail>)}
    </Rows>
    {empty}{more}
  </>;
}
