'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import {
  createPartner,
  lookupCompanyByBusinessNumber,
  type CompanyLookupResult,
} from '@/app/actions/partners';
import {
  Alert,
  Button,
  Card,
  COMPANY_TYPE_LABEL,
  Field,
  Input,
  PARTNER_TYPE_OPTIONS,
  PAYMENT_METHOD_OPTIONS,
  Select,
} from '@/components/ui';
import type { PartnerType, PaymentMethod } from '@/types/erp';

/** 처음 등록하는 사람에게는 구분의 의미를 덧붙여 주는 편이 낫다 */
const PARTNER_TYPE_HINT: Record<string, string> = {
  customer: ' (납품 대상)',
  vendor: ' (자재 공급)',
};

export function PartnerCreateForm() {
  const router = useRouter();
  const [businessNumber, setBusinessNumber] = useState('');
  const [lookup, setLookup] = useState<CompanyLookupResult | null>(null);
  const [lookupState, setLookupState] = useState<'idle' | 'searching' | 'found' | 'missing'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [pending, startTransition] = useTransition();

  function lookupCompany() {
    setError(null);
    setLookupState('searching');

    startTransition(async () => {
      const result = await lookupCompanyByBusinessNumber(businessNumber);
      if (!result.ok) {
        setLookupState('idle');
        setError(result.error.message);
        return;
      }
      setLookup(result.data);
      setLookupState(result.data ? 'found' : 'missing');
    });
  }

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setFieldErrors({});

    const form = new FormData(event.currentTarget);

    startTransition(async () => {
      const result = await createPartner({
        name: String(form.get('name') ?? ''),
        partnerType: String(form.get('partnerType') ?? 'customer') as PartnerType,
        partnerCompanyId: lookup?.id ?? null,
        businessRegistrationNumber: businessNumber || null,
        representativeName: String(form.get('representativeName') ?? ''),
        industry: '',
        address: '',
        contactName: String(form.get('contactName') ?? ''),
        contactPhone: String(form.get('contactPhone') ?? ''),
        contactEmail: String(form.get('contactEmail') ?? ''),
        paymentMethod: String(form.get('paymentMethod') ?? 'cash') as PaymentMethod,
        paymentTermDays: Number(form.get('paymentTermDays') ?? 60),
      });

      if (!result.ok) {
        setError(result.error.message);
        setFieldErrors(result.error.fieldErrors ?? {});
        return;
      }

      event.currentTarget?.reset?.();
      setBusinessNumber('');
      setLookup(null);
      setLookupState('idle');
      router.refresh();
    });
  }

  return (
    <Card title="거래처 등록" description="사업자등록번호로 플랫폼 가입 여부를 먼저 확인합니다.">
      <form className="space-y-3" onSubmit={submit}>
        <Field
          label="사업자등록번호"
          hint="10자리 · 검증번호까지 확인합니다"
          error={fieldErrors.businessRegistrationNumber?.[0]}
        >
          <div className="flex gap-2">
            <Input
              value={businessNumber}
              inputMode="numeric"
              placeholder="000-00-00000"
              onChange={(event) => {
                setBusinessNumber(event.target.value);
                setLookupState('idle');
                setLookup(null);
              }}
            />
            <Button
              type="button"
              variant="secondary"
              onClick={lookupCompany}
              disabled={pending || businessNumber.length < 10}
            >
              조회
            </Button>
          </div>
        </Field>

        {lookupState === 'found' && lookup ? (
          <Alert tone="ok" title={`${lookup.name} (가입 기업)`}>
            {COMPANY_TYPE_LABEL[lookup.companyType]}
            {lookup.tier ? ` · ${lookup.tier}차` : ''} — 연결하면 거래관계 확인과 납품 확인을 요청할
            수 있습니다.
          </Alert>
        ) : null}

        {lookupState === 'missing' ? (
          <Alert tone="info" title="플랫폼 미가입 거래처">
            거래처로 등록은 되지만 상대방 확인을 받을 수 없어 자가 입력 기록으로 남습니다.
          </Alert>
        ) : null}

        <Field label="거래처명" error={fieldErrors.name?.[0]} required>
          <Input name="name" required defaultValue={lookup?.name ?? ''} key={lookup?.id ?? 'empty'} />
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label="구분" required>
            <Select name="partnerType" defaultValue="customer">
              {PARTNER_TYPE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                  {PARTNER_TYPE_HINT[option.value] ?? ''}
                </option>
              ))}
            </Select>
          </Field>

          <Field label="대표자명">
            <Input name="representativeName" />
          </Field>

          <Field label="결제수단">
            <Select name="paymentMethod" defaultValue="promissory_note">
              {PAYMENT_METHOD_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </Field>

          <Field label="결제 기일(일)" hint="법정 60일 이내">
            <Input name="paymentTermDays" type="number" min={0} max={365} defaultValue={60} />
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="담당자">
            <Input name="contactName" />
          </Field>
          <Field label="연락처">
            <Input name="contactPhone" placeholder="02-000-0000" />
          </Field>
        </div>

        <Field label="담당자 이메일" error={fieldErrors.contactEmail?.[0]}>
          <Input name="contactEmail" type="email" />
        </Field>

        {error ? <Alert tone="danger">{error}</Alert> : null}

        <Button type="submit" className="w-full" disabled={pending}>
          {pending ? '처리 중…' : '거래처 등록'}
        </Button>
      </form>
    </Card>
  );
}
