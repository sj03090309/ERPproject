'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { requestPasswordReset, signIn, signUp } from '@/app/actions/auth';
import { PASSWORD_MIN_LENGTH } from '@/lib/validation';
import { Alert, Button, Card, Field, Input } from '@/components/ui';

type Mode = 'signin' | 'signup' | 'reset';

const LINK_ERROR_MESSAGE: Record<string, string> = {
  link_invalid: '재설정 링크가 올바르지 않습니다. 메일을 다시 요청해 주세요.',
  link_expired: '재설정 링크가 만료되었거나 이미 사용되었습니다. 다시 요청해 주세요.',
  session_expired: '보안을 위해 로그인 시간이 만료되었습니다. 다시 로그인해 주세요.',
  session_start_failed: '로그인 보안 세션을 시작하지 못했습니다. 다시 로그인해 주세요.',
};

export function LoginForm({ linkError }: { linkError?: string }) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState<{ tone: 'danger' | 'ok'; text: string } | null>(
    linkError ? { tone: 'danger', text: LINK_ERROR_MESSAGE[linkError] ?? '링크가 올바르지 않습니다.' } : null,
  );
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [pending, startTransition] = useTransition();

  function submit(event: React.FormEvent) {
    event.preventDefault();
    setMessage(null);
    setFieldErrors({});

    startTransition(async () => {
      if (mode === 'reset') {
        const result = await requestPasswordReset({ email });
        if (!result.ok) {
          setMessage({ tone: 'danger', text: result.error.message });
          setFieldErrors(result.error.fieldErrors ?? {});
          return;
        }

        // 등록되지 않은 주소여도 같은 문구를 보여준다 — 가입 여부를 알려 주지 않는다
        setMessage({
          tone: 'ok',
          text: '해당 주소로 계정이 있으면 재설정 링크를 보냈습니다. 메일함을 확인해 주세요.',
        });
        return;
      }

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

  const TITLE: Record<Mode, string> = {
    signin: '로그인',
    signup: '계정 만들기',
    reset: '비밀번호 재설정',
  };

  const DESCRIPTION: Record<Mode, string> = {
    signin: '기업 계정으로 로그인합니다.',
    signup: '계정을 만든 뒤 기업 정보를 등록합니다.',
    reset: '가입한 이메일 주소를 입력하면 재설정 링크를 보냅니다.',
  };

  function switchMode(next: Mode) {
    setMode(next);
    setMessage(null);
    setFieldErrors({});
  }

  return (
    <div key={mode} className="content-swap">
      <Card
        title={TITLE[mode]}
        description={DESCRIPTION[mode]}
        footer={
        mode === 'reset' ? (
          <button
            type="button"
            className="text-[13px] font-medium text-accent hover:underline"
            onClick={() => switchMode('signin')}
          >
            로그인 화면으로 돌아가기
          </button>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              className="text-[13px] font-medium text-accent hover:underline"
              onClick={() => switchMode(mode === 'signin' ? 'signup' : 'signin')}
            >
              {mode === 'signin' ? '계정이 없으신가요? 계정 만들기' : '이미 계정이 있으신가요? 로그인'}
            </button>
            {mode === 'signin' ? (
              <button
                type="button"
                className="text-[13px] text-muted hover:underline"
                onClick={() => switchMode('reset')}
              >
                비밀번호를 잊으셨나요?
              </button>
            ) : null}
          </div>
        )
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

        {mode === 'reset' ? null : (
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
        )}

        {message ? <Alert tone={message.tone}>{message.text}</Alert> : null}

        <Button type="submit" className="w-full" disabled={pending}>
          {pending
            ? '처리 중…'
            : mode === 'signin'
              ? '로그인'
              : mode === 'signup'
                ? '계정 만들기'
                : '재설정 링크 받기'}
        </Button>
        </form>
      </Card>
    </div>
  );
}
