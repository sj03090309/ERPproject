'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { registerTaxInvoice } from '@/app/actions/tax-invoices';
import { Alert, Button, Card, Field, Input, Select } from '@/components/ui';
import type { TaxInvoiceRole } from '@/types/erp';

/** 승인번호 앞 8자리는 작성연월일이다. 입력하면 작성일자를 자동으로 채워 준다. */
function issueDateFromApprovalNumber(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 8) return null;

  const candidate = `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
  const parsed = new Date(`${candidate}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10) === candidate ? candidate : null;
}

export function TaxInvoiceForm({ ownBusinessNumber }: { ownBusinessNumber: string }) {
  const router = useRouter();
  const [role, setRole] = useState<TaxInvoiceRole>('supplier');
  const [issueDate, setIssueDate] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [pending, startTransition] = useTransition();

  const counterpartLabel = role === 'supplier' ? '공급받는자 사업자등록번호' : '공급자 사업자등록번호';

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setFieldErrors({});

    const form = new FormData(event.currentTarget);
    const counterpart = String(form.get('counterpartBusinessNumber') ?? '');

    startTransition(async () => {
      const result = await registerTaxInvoice({
        role,
        ntsApprovalNumber: String(form.get('ntsApprovalNumber') ?? ''),
        issueDate: String(form.get('issueDate') ?? ''),
        supplierBusinessNumber: role === 'supplier' ? ownBusinessNumber : counterpart,
        buyerBusinessNumber: role === 'supplier' ? counterpart : ownBusinessNumber,
        supplyAmount: Number(form.get('supplyAmount') ?? 0),
        taxAmount: Number(form.get('taxAmount') ?? 0),
      });

      if (!result.ok) {
        setError(result.error.message);
        setFieldErrors(result.error.fieldErrors ?? {});
        return;
      }

      const { matchedDeliveryCount, crossVerified } = result.data;

      if (crossVerified) {
        setNotice('상대가 등록한 매출세금계산서와 일치했습니다. 해당 납품이 확인 처리되었습니다.');
      } else if (matchedDeliveryCount === 1) {
        setNotice('자사 납품 1건과 연결했습니다. 구매기업이 매입세금계산서를 등록하면 확인이 성립합니다.');
      } else if (matchedDeliveryCount > 1) {
        setNotice(
          `월합계로 인식해 자사 납품 ${matchedDeliveryCount}건과 연결했습니다. ` +
            '구매기업이 매입세금계산서를 등록하면 그 ' +
            `${matchedDeliveryCount}건이 한꺼번에 확인됩니다.`,
        );
      } else {
        setNotice(
          '등록했습니다. 대응하는 납품을 찾지 못해 아직 대조되지 않았습니다. ' +
            '금액이 정확히 같은 납품 1건, 또는 작성월 전체 납품의 합계가 공급가액과 같아야 연결됩니다.',
        );
      }

      (event.target as HTMLFormElement).reset();
      setIssueDate('');
      router.refresh();
    });
  }

  return (
    <Card title="세금계산서 등록">
      <form className="space-y-4" onSubmit={submit}>
        <Field label="구분" required>
          <Select value={role} onChange={(event) => setRole(event.target.value as TaxInvoiceRole)}>
            <option value="supplier">매출세금계산서 (내가 발행)</option>
            <option value="buyer">매입세금계산서 (내가 수취)</option>
          </Select>
        </Field>

        <Field
          label="국세청 승인번호"
          hint="24자리. 앞 8자리는 작성일자입니다."
          error={fieldErrors.ntsApprovalNumber?.[0]}
          required
        >
          <Input
            name="ntsApprovalNumber"
            required
            inputMode="numeric"
            placeholder="20260910-12345678-00000001"
            onChange={(event) => {
              const derived = issueDateFromApprovalNumber(event.target.value);
              if (derived) setIssueDate(derived);
            }}
          />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="작성일자" error={fieldErrors.issueDate?.[0]} required>
            <Input
              name="issueDate"
              type="date"
              required
              value={issueDate}
              onChange={(event) => setIssueDate(event.target.value)}
            />
          </Field>

          <Field
            label={counterpartLabel}
            error={fieldErrors.buyerBusinessNumber?.[0] ?? fieldErrors.supplierBusinessNumber?.[0]}
            required
          >
            <Input
              name="counterpartBusinessNumber"
              required
              inputMode="numeric"
              placeholder="000-00-00000"
            />
          </Field>

          <Field label="공급가액" error={fieldErrors.supplyAmount?.[0]} required>
            <Input name="supplyAmount" type="number" step="0.0001" min="0" required />
          </Field>

          <Field label="세액" error={fieldErrors.taxAmount?.[0]}>
            <Input name="taxAmount" type="number" step="0.0001" min="0" defaultValue="0" />
          </Field>
        </div>

        {notice ? <Alert tone="ok">{notice}</Alert> : null}
        {error ? <Alert tone="danger">{error}</Alert> : null}

        <Button type="submit" disabled={pending}>
          {pending ? '대조 중…' : '등록하고 대조'}
        </Button>
      </form>
    </Card>
  );
}
