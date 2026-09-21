'use client';

import { useState, useTransition } from 'react';
import {
  reviewFinancialInstitution,
  setPlatformAdministratorActive,
  type InstitutionReviewItem,
  type PlatformAdministrator,
} from '@/app/actions/platform-admin';
import { Alert, Button, Input } from '@/components/ui';

export function InstitutionReviewControl({ institution }: { institution: InstitutionReviewItem }) {
  const [notice, setNotice] = useState<{ tone: 'ok' | 'danger'; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const decision = institution.approved ? 'revoke' : 'approve';

  return (
    <details className="min-w-[250px] rounded-xl border border-line bg-background/60 px-3 py-2 open:bg-surface">
      <summary className="cursor-pointer text-[13px] font-semibold text-accent">
        {institution.approved ? '승인 철회' : '심사 완료 처리'}
      </summary>
      <form
        className="mt-3 space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const data = new FormData(form);
          const confirmed = data.get('confirmed') === 'on';
          setNotice(null);
          if (!confirmed) {
            setNotice({ tone: 'danger', text: '확인 항목을 선택해 주세요.' });
            return;
          }
          startTransition(async () => {
            const result = await reviewFinancialInstitution({
              companyId: institution.companyId,
              decision,
              reviewReference: String(data.get('reviewReference') ?? ''),
              confirmed: true,
            });
            if (!result.ok) {
              setNotice({ tone: 'danger', text: result.error.message });
              return;
            }
            form.reset();
            setNotice({
              tone: 'ok',
              text: institution.approved ? '금융기관 승인을 철회했습니다.' : '금융기관을 승인했습니다.',
            });
          });
        }}
      >
        <label className="block text-[12px] font-semibold text-muted">
          {institution.approved ? '철회 근거번호' : '내부 심사번호'}
          <Input
            className="mt-1"
            name="reviewReference"
            defaultValue={institution.approved ? '' : institution.reviewReference ?? ''}
            placeholder={institution.approved ? '예: SEC-REV-2026-001' : '예: BANK-REVIEW-2026-001'}
            minLength={3}
            maxLength={120}
            required
          />
        </label>
        <label className="flex items-start gap-2 text-[12px] leading-5 text-muted">
          <input name="confirmed" type="checkbox" required className="mt-1" />
          <span>
            {institution.approved
              ? '신규 자료 열람이 즉시 차단됨을 확인했습니다.'
              : '법인 실체와 담당자 권한을 별도 자료로 확인했습니다.'}
          </span>
        </label>
        <Button
          size="sm"
          variant={institution.approved ? 'danger' : 'primary'}
          disabled={pending}
        >
          {pending ? '처리 중…' : institution.approved ? '승인 철회' : '금융기관 승인'}
        </Button>
        {notice ? <Alert tone={notice.tone}>{notice.text}</Alert> : null}
      </form>
    </details>
  );
}

export function AdministratorAccessControl({
  administrator,
  currentUserId,
}: {
  administrator: PlatformAdministrator;
  currentUserId: string;
}) {
  const [notice, setNotice] = useState<{ tone: 'ok' | 'danger'; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const isSelf = administrator.userId === currentUserId;

  if (isSelf) return <span className="text-[12px] font-semibold text-muted">현재 계정</span>;

  return (
    <details className="min-w-[210px] rounded-xl border border-line bg-background/60 px-3 py-2 open:bg-surface">
      <summary className="cursor-pointer text-[13px] font-semibold text-accent">접근권한 변경</summary>
      <form
        className="mt-3 space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const data = new FormData(form);
          const confirmed = data.get('confirmed') === 'on';
          setNotice(null);
          if (!confirmed) {
            setNotice({ tone: 'danger', text: '확인 항목을 선택해 주세요.' });
            return;
          }
          startTransition(async () => {
            const result = await setPlatformAdministratorActive({
              userId: administrator.userId,
              active: !administrator.active,
              confirmed: true,
            });
            if (!result.ok) {
              setNotice({ tone: 'danger', text: result.error.message });
              return;
            }
            setNotice({
              tone: 'ok',
              text: administrator.active ? '관리자 접근을 중지했습니다.' : '관리자 접근을 다시 허용했습니다.',
            });
          });
        }}
      >
        <label className="flex items-start gap-2 text-[12px] leading-5 text-muted">
          <input name="confirmed" type="checkbox" required className="mt-1" />
          <span>
            {administrator.active
              ? '이 계정의 다음 관리자 요청부터 차단됨을 확인했습니다.'
              : '이 계정의 이메일 인증과 역할을 다시 확인했습니다.'}
          </span>
        </label>
        <Button
          size="sm"
          variant={administrator.active ? 'danger' : 'secondary'}
          disabled={pending}
        >
          {pending ? '처리 중…' : administrator.active ? '접근 중지' : '접근 다시 허용'}
        </Button>
        {notice ? <Alert tone={notice.tone}>{notice.text}</Alert> : null}
      </form>
    </details>
  );
}
