'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { updatePassword } from '@/app/actions/auth';
import { Alert, Button, Card, Field, Input } from '@/components/ui';
import { PASSWORD_MIN_LENGTH } from '@/lib/validation';

export function ResetPasswordForm() {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, startTransition] = useTransition();

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (password !== confirm) {
      setError('두 번 입력한 비밀번호가 다릅니다.');
      return;
    }

    startTransition(async () => {
      const result = await updatePassword({ password });

      if (!result.ok) {
        setError(result.error.message);
        return;
      }

      setDone(true);
      router.refresh();
    });
  }

  if (done) {
    return (
      <Card title="비밀번호를 변경했습니다">
        <Alert tone="ok">
          새 비밀번호로 로그인되어 있습니다. 다른 기기에서 쓰던 세션은 그대로 유지되므로,
          계정이 노출되었다고 판단되면 각 기기에서 로그아웃해 주세요.
        </Alert>
        <Button className="mt-4" onClick={() => router.replace('/dashboard')}>
          대시보드로 이동
        </Button>
      </Card>
    );
  }

  return (
    <Card title="새 비밀번호 설정">
      <form className="space-y-4" onSubmit={submit}>
        <Field
          label="새 비밀번호"
          hint={`${PASSWORD_MIN_LENGTH}자 이상 · 대문자·소문자·숫자·기호를 모두 포함`}
          required
        >
          <Input
            type="password"
            autoComplete="new-password"
            value={password}
            required
            minLength={PASSWORD_MIN_LENGTH}
            onChange={(event) => setPassword(event.target.value)}
          />
        </Field>

        <Field label="새 비밀번호 확인" required>
          <Input
            type="password"
            autoComplete="new-password"
            value={confirm}
            required
            onChange={(event) => setConfirm(event.target.value)}
          />
        </Field>

        {error ? <Alert tone="danger">{error}</Alert> : null}

        <Button type="submit" className="w-full" disabled={pending}>
          {pending ? '변경 중…' : '비밀번호 변경'}
        </Button>
      </form>
    </Card>
  );
}
