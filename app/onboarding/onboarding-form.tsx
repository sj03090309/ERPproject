'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { bootstrapCompany } from '@/app/actions/auth';
import { Alert, Button, Card, Choice, Field, Input, Select } from '@/components/ui';
import type { CompanyType } from '@/types/erp';

/** 개업일자 입력 상한. 서버(zod)·DB 와 같은 기준(UTC 오늘)을 쓴다. */
const todayIso = new Date().toISOString().slice(0, 10);

export function OnboardingForm() {
  const router = useRouter();
  const [companyType, setCompanyType] = useState<Extract<CompanyType, 'supplier' | 'buyer'>>('supplier');
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [pending, startTransition] = useTransition();

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setFieldErrors({});

    const form = new FormData(event.currentTarget);
    const tierValue = String(form.get('tier') ?? '');

    startTransition(async () => {
      const result = await bootstrapCompany({
        businessRegistrationNumber: String(form.get('businessRegistrationNumber') ?? ''),
        name: String(form.get('name') ?? ''),
        representativeName: String(form.get('representativeName') ?? ''),
        businessStartDate: String(form.get('businessStartDate') ?? ''),
        companyType,
        userName: String(form.get('userName') ?? ''),
        tier: tierValue ? Number(tierValue) : null,
        industry: String(form.get('industry') ?? ''),
        address: String(form.get('address') ?? ''),
      });

      if (!result.ok) {
        setError(result.error.message);
        setFieldErrors(result.error.fieldErrors ?? {});
        return;
      }

      router.replace('/dashboard');
      router.refresh();
    });
  }

  return (
    <Card>
      <form className="space-y-5" onSubmit={submit}>
        <Choice legend="어떤 회사인가요?" name="companyType" value={companyType}
          onChange={(value) => setCompanyType(value as Extract<CompanyType, 'supplier' | 'buyer'>)}
          options={[{ value: 'supplier', label: '납품하는 회사', hint: '협력사' }, { value: 'buyer', label: '물건을 받는 회사', hint: '구매기업' }]} />

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="사업자등록번호" hint="숫자 10자리예요." error={fieldErrors.businessRegistrationNumber?.[0]} required>
            <Input name="businessRegistrationNumber" required inputMode="numeric" placeholder="000-00-00000" />
          </Field>
          <Field label="회사 이름" error={fieldErrors.name?.[0]} required>
            <Input name="name" required placeholder="예: 한빛정밀" />
          </Field>
          <Field label="대표자 이름" hint="사업자등록증에 적힌 그대로" error={fieldErrors.representativeName?.[0]} required>
            <Input name="representativeName" required />
          </Field>
          <Field label="개업일" hint="사업자등록증의 개업연월일" error={fieldErrors.businessStartDate?.[0]} required>
            <Input name="businessStartDate" type="date" required max={todayIso} />
          </Field>
          <Field label="내 이름" hint="이 계정을 쓰는 사람" error={fieldErrors.userName?.[0]} required>
            <Input name="userName" required />
          </Field>
        </div>

        <details className="more">
          <summary>더 적기 <span className="text-muted">(선택)</span></summary>
          <div className="more-body">
            <Field label="몇 차 협력사인가요?">
              <Select name="tier" defaultValue="">
                <option value="">선택 안 함</option>
                <option value="1">1차</option>
                <option value="2">2차</option>
                <option value="3">3차</option>
                <option value="4">4차</option>
                <option value="5">5차</option>
              </Select>
            </Field>
            <Field label="업종"><Input name="industry" placeholder="예: 자동차부품 제조" /></Field>
            <Field label="주소"><Input name="address" /></Field>
          </div>
        </details>

        <p className="text-[15px] leading-6 text-muted">사업자등록번호 · 개업일 · 대표자 이름은 국세청 정보와 맞는지 확인해요. 맞을 때만 회사가 등록돼요.</p>

        {error ? <Alert tone="danger">{error}</Alert> : null}

        <Button type="submit" size="lg" className="w-full" disabled={pending}>
          {pending ? '국세청에서 확인하는 중…' : '확인하고 회사 등록하기'}
        </Button>
      </form>
    </Card>
  );
}
