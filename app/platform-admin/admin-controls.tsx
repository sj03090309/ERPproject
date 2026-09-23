'use client';

import { useState, useTransition } from 'react';
import {
  setPlatformAdministratorActive,
  type PlatformAdministrator,
} from '@/app/actions/platform-admin';
import { Alert, Button } from '@/components/ui';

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
    <details className="min-w-0 rounded-xl border border-line bg-background/60 px-3 py-2 open:bg-surface sm:min-w-[210px]">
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
