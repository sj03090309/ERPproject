'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { requestDataAccess } from '@/app/actions/evidence';
import { lookupCompanyByBusinessNumber, type CompanyLookupResult } from '@/app/actions/partners';
import { Alert, Button, Card, Field, Input, Select, COMPANY_TYPE_LABEL } from '@/components/ui';

const UUID_PATTERN = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

export function AccessRequestForm() {
  const router = useRouter();
  const [businessNumber, setBusinessNumber] = useState('');
  const [target, setTarget] = useState<CompanyLookupResult | null>(null);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'danger' | 'info'; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  function lookup() {
    setNotice(null);
    startTransition(async () => {
      const result = await lookupCompanyByBusinessNumber(businessNumber);
      if (!result.ok) {
        setNotice({ tone: 'danger', text: result.error.message });
        return;
      }
      if (!result.data) {
        setTarget(null);
        setNotice({ tone: 'info', text: '해당 사업자등록번호로 가입한 기업이 없습니다.' });
        return;
      }
      if (result.data.companyType === 'financial_institution') {
        setTarget(null);
        setNotice({ tone: 'danger', text: '금융기관을 열람 대상으로 지정할 수 없습니다.' });
        return;
      }
      setTarget(result.data);
    });
  }

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);

    if (!target) {
      setNotice({ tone: 'danger', text: '열람 대상 기업을 먼저 조회해 주세요.' });
      return;
    }

    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const rawIds = String(form.get('transactionIds') ?? '');
    const transactionIds = rawIds
      .split(/[\s,]+/)
      .map((value) => value.trim())
      .filter((value) => value.length > 0);

    const invalid = transactionIds.filter((id) => !UUID_PATTERN.test(id));
    if (transactionIds.length === 0) {
      setNotice({ tone: 'danger', text: '거래 식별자를 1건 이상 입력해 주세요.' });
      return;
    }
    if (invalid.length > 0) {
      setNotice({ tone: 'danger', text: `식별자 형식이 올바르지 않습니다: ${invalid[0]}` });
      return;
    }

    startTransition(async () => {
      const result = await requestDataAccess({
        targetCompanyId: target.id,
        transactionIds,
        purpose: String(form.get('purpose') ?? ''),
      });

      if (!result.ok) {
        setNotice({
          tone: 'danger',
          text:
            result.error.code === 'FORBIDDEN'
              ? `${result.error.message} (대상 기업의 납품 기록이 아닌 식별자가 포함되었을 수 있습니다)`
              : result.error.message,
        });
        return;
      }

      setNotice({
        tone: 'ok',
        text: `열람 요청을 보냈습니다. ${transactionIds.length}건의 거래에 대해 협력사의 승인을 기다립니다.`,
      });
      formElement.reset();
      router.refresh();
    });
  }

  return (
    <Card
      title="열람 요청 생성"
      description="협력사가 전달한 거래 식별자를 그대로 붙여 넣으세요. 대상 기업의 납품 기록이 아닌 항목이 섞여 있으면 요청 자체가 거부됩니다."
    >
      <form className="grid gap-3 md:grid-cols-2" onSubmit={submit}>
        <Field label="열람 대상 기업" hint="사업자등록번호 완전 일치 조회" required>
          <div className="flex gap-2">
            <Input
              value={businessNumber}
              inputMode="numeric"
              placeholder="000-00-00000"
              onChange={(event) => {
                setBusinessNumber(event.target.value);
                setTarget(null);
              }}
            />
            <Button
              type="button"
              variant="secondary"
              onClick={lookup}
              disabled={pending || businessNumber.length < 10}
            >
              조회
            </Button>
          </div>
        </Field>

        <Field label="심사 목적" required>
          <Input name="purpose" required placeholder="매출채권 담보대출 심사" />
        </Field>

        {target ? (
          <div className="md:col-span-2">
            <Alert tone="ok" title={target.name}>
              {COMPANY_TYPE_LABEL[target.companyType]}
              {target.tier ? ` · ${target.tier}차` : ''}
            </Alert>
          </div>
        ) : null}

        <div className="md:col-span-2">
          <Field
            label="거래 식별자"
            hint="줄바꿈 또는 쉼표로 구분 · 최대 500건"
            required
          >
            <textarea
              name="transactionIds"
              required
              rows={4}
              className="mono w-full rounded-md border border-line-strong bg-surface px-2.5 py-1.5 text-[13px] placeholder:text-subtle"
              placeholder={'00000000-0000-0000-0000-000000000000\n00000000-0000-0000-0000-000000000001'}
            />
          </Field>
        </div>

        {notice ? (
          <div className="md:col-span-2">
            <Alert tone={notice.tone}>{notice.text}</Alert>
          </div>
        ) : null}

        <div className="md:col-span-2">
          <Button type="submit" disabled={pending || !target}>
            {pending ? '요청 중…' : '열람 요청 보내기'}
          </Button>
        </div>
      </form>
    </Card>
  );
}
