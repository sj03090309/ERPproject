'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { bootstrapCompany } from '@/app/actions/auth';
import { Alert, Button, Card, Field, Input, Select } from '@/components/ui';
import type { CompanyType } from '@/types/erp';

export function OnboardingForm() {
  const router = useRouter();
  const [companyType, setCompanyType] = useState<CompanyType>('supplier');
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
      <form className="space-y-4" onSubmit={submit}>
        <Field label="기업 유형" required>
          <Select
            name="companyType"
            value={companyType}
            onChange={(event) => setCompanyType(event.target.value as CompanyType)}
          >
            <option value="supplier">협력사 (납품하는 기업)</option>
            <option value="buyer">구매기업 (발주하는 기업)</option>
            <option value="financial_institution">금융기관 (심사·자금 지급)</option>
          </Select>
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="사업자등록번호"
            hint="10자리 (검증번호까지 확인합니다)"
            error={fieldErrors.businessRegistrationNumber?.[0]}
            required
          >
            <Input
              name="businessRegistrationNumber"
              required
              inputMode="numeric"
              placeholder="000-00-00000"
            />
          </Field>

          <Field label="기업명" error={fieldErrors.name?.[0]} required>
            <Input name="name" required placeholder="○○정밀" />
          </Field>

          <Field label="대표자명" error={fieldErrors.representativeName?.[0]} required>
            <Input name="representativeName" required />
          </Field>

          <Field label="담당자명" hint="이 계정의 사용자 이름" error={fieldErrors.userName?.[0]} required>
            <Input name="userName" required />
          </Field>

          {companyType !== 'financial_institution' ? (
            <Field label="공급망 차수" hint="1차 · 2차 · 3차 협력사">
              <Select name="tier" defaultValue="">
                <option value="">선택 안 함</option>
                <option value="1">1차</option>
                <option value="2">2차</option>
                <option value="3">3차</option>
                <option value="4">4차</option>
                <option value="5">5차</option>
              </Select>
            </Field>
          ) : null}

          <Field label="업종">
            <Input name="industry" placeholder="자동차부품 제조" />
          </Field>
        </div>

        <Field label="주소">
          <Input name="address" />
        </Field>

        {error ? <Alert tone="danger">{error}</Alert> : null}

        <Button type="submit" disabled={pending}>
          {pending ? '등록 중…' : '기업 등록하고 시작하기'}
        </Button>
      </form>
    </Card>
  );
}
