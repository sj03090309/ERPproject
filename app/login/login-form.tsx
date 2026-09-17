'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { signIn, signUp } from '@/app/actions/auth';
import { PASSWORD_MIN_LENGTH } from '@/lib/validation';
import { Alert, Button, Card, Field, Input } from '@/components/ui';

type Mode = 'signin' | 'signup';

export function LoginForm() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState<{ tone: 'danger' | 'ok'; text: string } | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [pending, startTransition] = useTransition();

  function submit(event: React.FormEvent) {
    event.preventDefault();
    setMessage(null);
    setFieldErrors({});

    startTransition(async () => {
      if (mode === 'signup') {
        const result = await signUp({ email, password });
        if (!result.ok) {
          setMessage({ tone: 'danger', text: result.error.message });
          setFieldErrors(result.error.fieldErrors ?? {});
          return;
        }

        // 이메일 확인이 필요한 프로젝트 설정에서는 세션이 발급되지 않는다
        if (result.data.needsEmailConfirmation) {
          setMessage({
            tone: 'ok',
            text: '확인 메일을 보냈습니다. 메일에서 인증을 완료한 뒤 로그인해 주세요.',
          });
          setMode('signin');
          return;
        }
      } else {
        const result = await signIn({ email, password });
        if (!result.ok) {
          setMessage({ tone: 'danger', text: result.error.message });
          setFieldErrors(result.error.fieldErrors ?? {});
          return;
        }
      }

      router.replace('/');
      router.refresh();
    });
  }

  return (
    <Card
      title={mode === 'signin' ? '로그인' : '계정 만들기'}
      description={
        mode === 'signin'
          ? '기업 계정으로 로그인합니다.'
          : '계정을 만든 뒤 기업 정보를 등록합니다.'
      }
      footer={
        <button
          type="button"
          className="text-[13px] font-medium text-accent hover:underline"
          onClick={() => {
            setMode(mode === 'signin' ? 'signup' : 'signin');
            setMessage(null);
          }}
        >
          {mode === 'signin' ? '계정이 없으신가요? 계정 만들기' : '이미 계정이 있으신가요? 로그인'}
        </button>
      }
    >
      <form className="space-y-3" onSubmit={submit}>
        <Field label="이메일" error={fieldErrors.email?.[0]} required>
          <Input
            type="email"
            autoComplete="email"
            value={email}
            required
            onChange={(event) => setEmail(event.target.value)}
            placeholder="name@company.co.kr"
          />
        </Field>

        <Field
          label="비밀번호"
          error={fieldErrors.password?.[0]}
          hint={
            mode === 'signup'
              ? `${PASSWORD_MIN_LENGTH}자 이상 · 대문자·소문자·숫자·기호를 모두 포함`
              : undefined
          }
          required
        >
          <Input
            type="password"
            autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
            value={password}
            required
            minLength={mode === 'signup' ? PASSWORD_MIN_LENGTH : undefined}
            onChange={(event) => setPassword(event.target.value)}
          />
        </Field>

        {message ? <Alert tone={message.tone}>{message.text}</Alert> : null}

        <Button type="submit" className="w-full" disabled={pending}>
          {pending ? '처리 중…' : mode === 'signin' ? '로그인' : '계정 만들기'}
        </Button>
      </form>
    </Card>
  );
}
