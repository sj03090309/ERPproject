'use client';

import { useState } from 'react';
import { FilePicker } from '@/components/file-picker';
import { Alert, Box, Button, Field, Input, Row, Rows } from '@/components/ui';
import { shortDate } from '@/lib/labels';
import { formatRecordAmount, type PublicRecord } from '@/lib/security/workspace';
import { prepareTaxInvoices, TAX_INVOICE_LIMIT, type TaxInvoiceDraft, type TaxInvoiceFailure } from '@/lib/local/tax-invoice';
import type { VaultData } from '@/lib/local/vault';

/** 전자세금계산서 XML 을 읽어 거래번호·사업자번호·날짜·금액을 자동으로 채운다. 보내기는 아래 목록에서 한다. */
export function TaxInvoicePanel({ data, supplierNumber, existing, save }: {
  data: VaultData; supplierNumber: string; existing: () => Promise<PublicRecord[]>; save: (drafts: TaxInvoiceDraft[]) => Promise<void>;
}) {
  const [files, setFiles] = useState<File[]>([]);
  const [days, setDays] = useState('30');
  const [preview, setPreview] = useState<{ drafts: TaxInvoiceDraft[]; failures: TaxInvoiceFailure[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [round, setRound] = useState(0);
  async function run(work: () => Promise<void>) {
    setBusy(true); setNotice('');
    try { await work(); } catch (error) { setNotice(error instanceof Error ? error.message : '읽지 못했어요.'); } finally { setBusy(false); }
  }
  const usable = preview?.drafts.filter(draft => draft.batch.rows[0].status !== 'blocked') ?? [];
  return <Box title="세금계산서로 등록" id="tax-invoice-import">
    <div className="space-y-3">
      <Field label="전자세금계산서 XML" hint={`홈택스나 메일로 받은 XML · 한 번에 ${TAX_INVOICE_LIMIT}개 · 이 기기에서만 읽어요.`}>
        <FilePicker key={round} multiple accept=".xml" disabled={busy} onChange={event => { setFiles(Array.from(event.target.files ?? [])); setPreview(null); }} />
      </Field>
      <Field label="결제일 (작성일에서 며칠 뒤)"><Input inputMode="numeric" value={days} disabled={busy} onChange={event => { setDays(event.target.value.replace(/\D/g, '').slice(0, 3)); setPreview(null); }} /></Field>
      <Button disabled={busy || !files.length} onClick={() => void run(async () => setPreview(await prepareTaxInvoices(files, { data, supplierNumber, paymentDays: days ? Number(days) : -1, existing: await existing() })))}>읽어 보기</Button>
      {notice ? <Alert>{notice}</Alert> : null}
      {preview?.failures.length ? <Alert tone="warn">{preview.failures.map(failure => <p key={failure.name} className="break-all">{failure.name}: {failure.message}</p>)}</Alert> : null}
      {preview?.drafts.length ? <>
        <Rows label="읽은 세금계산서">
          {preview.drafts.map(draft => {
            const row = draft.batch.rows[0];
            return <Row key={draft.batch.id} title={draft.invoice.buyerName || draft.invoice.buyerNumber}
              sub={`${shortDate(draft.invoice.issuedOn)} 작성 · ${draft.invoice.items}`} value={formatRecordAmount(draft.invoice.total)}
              note={row.status === 'blocked' ? row.issues.join(' ') : draft.duplicateOfDelivery ? '이미 적은 납품과 겹쳐 대조용으로만 저장' : draft.warning || '보낼 수 있어요'}
              tone={row.status === 'blocked' ? 'danger' : draft.duplicateOfDelivery || draft.warning ? 'warn' : 'ok'} />;
          })}
        </Rows>
        <Button className="w-full" disabled={busy || !usable.length} onClick={() => void run(async () => {
          await save(usable);
          setPreview(null); setFiles([]); setRound(value => value + 1);
          setNotice(`${usable.length}건을 이 기기에 저장했어요. 아래에서 ‘상대 회사에 보내기’를 눌러 주세요.`);
        })}>{usable.length}건 저장하기</Button>
      </> : null}
    </div>
  </Box>;
}
