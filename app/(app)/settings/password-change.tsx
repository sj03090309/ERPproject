'use client';

import { useState, useTransition } from 'react';
import { requestPasswordReset } from '@/app/actions/auth';
import { Alert, Box, Button } from '@/components/ui';

/**
 * 로그인 비밀번호 바꾸기. 지금 비밀번호로 다시 로그인시키면 추가 인증까지 마친 세션이 그보다 낮은 세션으로 바뀌므로,
 * 이메일 소유를 확인하는 재설정 메일 흐름(/auth/confirm → /reset-password)을 그대로 쓴다.
 */
export function PasswordChange({ email }: { email: string }) {
  const [notice, setNotice] = useState<{ tone: 'ok' | 'danger'; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <Box title="로그인 비밀번호" id="password">
      <p className="text-[15px] leading-6 text-muted">{email}로 비밀번호를 바꾸는 링크를 보내 드려요. 메일의 버튼을 누르면 새 비밀번호를 정할 수 있어요.</p>
      {notice ? <div className="mt-3"><Alert tone={notice.tone}>{notice.text}</Alert></div> : null}
      <Button variant="soft" className="mt-3 w-full" disabled={pending} onClick={() => start(async () => {
        const result = await requestPasswordReset({ email });
        setNotice(result.ok ? { tone: 'ok', text: '메일을 보냈어요. 메일함을 확인해 주세요. 링크는 한 번만 쓸 수 있어요.' } : { tone: 'danger', text: result.error.message });
      })}>{pending ? '보내는 중…' : '비밀번호 바꾸기 메일 받기'}</Button>
    </Box>
  );
}
