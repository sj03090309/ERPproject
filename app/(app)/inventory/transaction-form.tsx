'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import { recordInboundTransaction, recordOutboundTransaction } from '@/app/actions/inventory';
import { Alert, Button, Card, Field, Input, Select } from '@/components/ui';
import type { PartnerType, VerificationStatus } from '@/types/erp';

interface ItemOption {
  id: string;
  item_code: string;
  name: string;
  unit: string;
}

interface PartnerOption {
  id: string;
  name: string;
  partnerType: PartnerType;
  verificationStatus: VerificationStatus;
}

type Mode = 'outbound' | 'inbound';

function todayInSeoul(): string {
  return new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });
}

export function TransactionForm({
  items,
  partners,
}: {
  items: ItemOption[];
  partners: PartnerOption[];
}) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>('outbound');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [pending, startTransition] = useTransition();

  const eligiblePartners = useMemo(
    () =>
      partners.filter((partner) =>
        mode === 'outbound'
          ? partner.partnerType === 'customer' || partner.partnerType === 'both'
          : partner.partnerType === 'vendor' || partner.partnerType === 'both',
      ),
    [partners, mode],
  );

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSuccess(null);
    setFieldErrors({});

    const formElement = event.currentTarget;
    const form = new FormData(formElement);

    const payload = {
      itemId: String(form.get('itemId') ?? ''),
      partnerId: String(form.get('partnerId') ?? ''),
      quantity: Number(form.get('quantity') ?? 0),
      unitPrice: Number(form.get('unitPrice') ?? 0),
      transactionDate: String(form.get('transactionDate') ?? ''),
      lotNumber: String(form.get('lotNumber') ?? ''),
      warehouse: String(form.get('warehouse') ?? ''),
      statementNo: String(form.get('statementNo') ?? ''),
      purchaseOrderNo: String(form.get('purchaseOrderNo') ?? ''),
      taxInvoiceNo: String(form.get('taxInvoiceNo') ?? ''),
    };

    startTransition(async () => {
      const result =
        mode === 'outbound'
          ? await recordOutboundTransaction(payload)
          : await recordInboundTransaction(payload);

      if (!result.ok) {
        setError(result.error.message);
        setFieldErrors(result.error.fieldErrors ?? {});
        return;
      }

      setSuccess(
        mode === 'outbound'
          ? '납품 기록을 남겼습니다. 거래처가 플랫폼 가입 기업이면 확인 요청이 함께 생성됩니다.'
          : '입고 기록을 남겼습니다.',
      );
      formElement.reset();
      router.refresh();
    });
  }

  const noOptions = items.length === 0 || eligiblePartners.length === 0;

  return (
    <Card
      title="입출고 기록"
      description={
        mode === 'outbound'
          ? '재고가 부족하면 기록되지 않습니다. 기록과 확인 요청은 하나의 트랜잭션으로 처리됩니다.'
          : '자재 입고를 기록합니다.'
      }
    >
      <div className="mb-4 grid grid-cols-2 gap-1 rounded-md border border-line-strong p-1">
        {(['outbound', 'inbound'] as Mode[]).map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => {
              setMode(value);
              setError(null);
              setSuccess(null);
            }}
            className={
              mode === value
                ? 'rounded bg-accent px-3 py-1.5 text-[13px] font-semibold text-white'
                : 'rounded px-3 py-1.5 text-[13px] font-medium text-muted hover:bg-accent-soft'
            }
          >
            {value === 'outbound' ? '출고 (납품)' : '입고'}
          </button>
        ))}
      </div>

      {noOptions ? (
        <Alert tone="info">
          {items.length === 0 ? '품목을 먼저 등록해 주세요. ' : ''}
          {eligiblePartners.length === 0
            ? mode === 'outbound'
              ? '매출처로 등록된 거래처가 필요합니다.'
              : '매입처로 등록된 거래처가 필요합니다.'
            : ''}
        </Alert>
      ) : (
        <form className="space-y-3" onSubmit={submit}>
          <Field label="품목" required>
            <Select name="itemId" required>
              {items.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.item_code} · {item.name}
                </option>
              ))}
            </Select>
          </Field>

          <Field
            label={mode === 'outbound' ? '매출처' : '매입처'}
            hint={mode === 'outbound' ? '거래관계가 확인된 거래처일수록 증빙이 강해집니다' : undefined}
            required
          >
            <Select name="partnerId" required>
              {eligiblePartners.map((partner) => (
                <option key={partner.id} value={partner.id}>
                  {partner.name}
                  {partner.verificationStatus === 'verified' ? ' (확인됨)' : ''}
                </option>
              ))}
            </Select>
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label="수량" error={fieldErrors.quantity?.[0]} required>
              <Input name="quantity" type="number" step="0.0001" min="0.0001" required />
            </Field>

            <Field label="단가" error={fieldErrors.unitPrice?.[0]} required>
              <Input name="unitPrice" type="number" step="0.0001" min="0" required />
            </Field>
          </div>

          <Field label="거래일자" error={fieldErrors.transactionDate?.[0]} required>
            <Input name="transactionDate" type="date" required defaultValue={todayInSeoul()} max={todayInSeoul()} />
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label="거래명세서 번호">
              <Input name="statementNo" placeholder="ST-2026-001" />
            </Field>
            <Field label="발주서 번호">
              <Input name="purchaseOrderNo" placeholder="PO-2026-001" />
            </Field>
          </div>

          <Field
            label="전자세금계산서 번호"
            hint="입력하면 세금계산서 연동으로 표시되어 교차 대조에 쓰입니다"
          >
            <Input name="taxInvoiceNo" />
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label="LOT 번호">
              <Input name="lotNumber" />
            </Field>
            <Field label="창고">
              <Input name="warehouse" />
            </Field>
          </div>

          {error ? <Alert tone="danger">{error}</Alert> : null}
          {success ? <Alert tone="ok">{success}</Alert> : null}

          <Button type="submit" className="w-full" disabled={pending}>
            {pending ? '기록 중…' : mode === 'outbound' ? '납품 기록하기' : '입고 기록하기'}
          </Button>
        </form>
      )}
    </Card>
  );
}
