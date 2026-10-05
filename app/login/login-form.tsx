'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { requestPasswordReset, signIn, signUp } from '@/app/actions/auth';
import { PASSWORD_MIN_LENGTH } from '@/lib/validation';
import { Alert, Button, Card, Field, Input } from '@/components/ui';

import { usePreference } from '@/components/use-preference';
import { PasswordInput } from '@/components/password-input';
import { focusFirstError } from '@/lib/form-feedback';
import { writePreference } from '@/lib/browser-preferences';
import { TestAccountsPanel, type TestAccountOption } from './test-accounts-panel';

const EMAIL_KEY = 'moarc:remembered-email:v1';

type Mode = 'signin' | 'signup' | 'reset';

const LINK_ERROR_MESSAGE: Record<string, string> = {
  link_invalid: '재설정 링크가 올바르지 않아요. 메일을 다시 받아 주세요.',
  link_expired: '재설정 링크가 만료됐거나 이미 쓴 링크예요. 다시 받아 주세요.',
  session_expired: '안전을 위해 로그인 시간이 끝났어요. 다시 로그인해 주세요.',
  session_start_failed: '로그인을 마치지 못했어요. 다시 로그인해 주세요.',
};

export function LoginForm({
  linkError,
  returnTo,
  testAccounts = [],
}: {
  linkError?: string;
  returnTo?: string | null;
  /** 로컬 테스트 서버에서만 서버가 채워 준다. 그 밖에서는 항상 비어 있다. */
  testAccounts?: TestAccountOption[];
}) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>('signin');
  const remembered = usePreference(EMAIL_KEY, '', (value): value is string => typeof value === 'string' && value.length <= 254 && /^[^\s@]+@[^\s@]+$/.test(value));
  const [emailInput, setEmail] = useState<string | null>(null);
  const email = emailInput ?? remembered;
  const [rememberChoice, setRememberEmail] = useState<boolean | null>(null);
  const rememberEmail = rememberChoice ?? Boolean(remembered);
  const [rememberLogin, setRememberLogin] = useState(false);
  const [acceptTerms, setAcceptTerms] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState<{ tone: 'danger' | 'ok'; text: string } | null>(
    linkError ? { tone: 'danger', text: LINK_ERROR_MESSAGE[linkError] ?? '링크가 올바르지 않아요.' } : null,
  );
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [pending, startTransition] = useTransition();
  useEffect(() => { if (Object.keys(fieldErrors).length) focusFirstError(formRef.current); }, [fieldErrors]);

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
          text: '이 주소로 가입한 계정이 있으면 재설정 링크를 보냈어요. 메일함을 확인해 주세요.',
        });
        return;
      }

      if (mode === 'signup') {
        const result = await signUp({ email, password, acceptTerms });
        if (!result.ok) {
          setMessage({ tone: 'danger', text: result.error.message });
          setFieldErrors(result.error.fieldErrors ?? {});
          return;
        }

        // 이메일 확인이 필요한 프로젝트 설정에서는 세션이 발급되지 않는다
        if (result.data.needsEmailConfirmation) {
          setMessage({
            tone: 'ok',
            text: '확인 메일을 보냈어요. 메일에서 인증 버튼을 누른 뒤 로그인해 주세요.',
          });
          setMode('signin');
          return;
        }
      } else {
        const result = await signIn({ email, password }, rememberLogin);
        if (!result.ok) {
          setMessage({ tone: 'danger', text: result.error.message });
          setFieldErrors(result.error.fieldErrors ?? {});
          return;
        }
      }

      if (mode === 'signin') writePreference(EMAIL_KEY, rememberEmail ? email.trim() : null);
      router.replace(mode === 'signin' && returnTo ? returnTo : '/');
      router.refresh();
    });
  }

  const TITLE: Record<Mode, string> = {
    signin: '로그인',
    signup: '계정 만들기',
    reset: '비밀번호 재설정',
  };

  const DESCRIPTION: Record<Mode, string> = {
    signin: '',
    signup: '계정을 만든 다음 회사 정보를 등록해요.',
    reset: '가입한 이메일을 입력하면 비밀번호를 바꿀 수 있는 링크를 보내 드려요.',
  };

  function switchMode(next: Mode) {
    setMode(next);
    setMessage(null);
    setFieldErrors({});
  }

  /** 테스트 계정을 고르면 로그인 칸을 채우고, 바로 Enter 로 로그인할 수 있게 버튼에 포커스를 옮긴다 */
  function fillTestAccount(account: TestAccountOption) {
    setMode('signin');
    setMessage(null);
    setFieldErrors({});
    setEmail(account.email);
    setPassword(account.password);
    requestAnimationFrame(() => {
      formRef.current?.querySelector<HTMLButtonElement>('button[type="submit"]')?.focus();
    });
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
            className="text-[14px] font-medium text-accent hover:underline"
            onClick={() => switchMode('signin')}
          >
            로그인 화면으로 돌아가기
          </button>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              className="text-[14px] font-medium text-accent hover:underline"
              onClick={() => switchMode(mode === 'signin' ? 'signup' : 'signin')}
            >
              {mode === 'signin' ? '계정이 없으신가요? 계정 만들기' : '이미 계정이 있으신가요? 로그인'}
            </button>
            {mode === 'signin' ? (
              <button
                type="button"
                className="text-[14px] text-muted hover:underline"
                onClick={() => switchMode('reset')}
              >
                비밀번호를 잊으셨나요?
              </button>
            ) : null}
          </div>
        )
        }
      >
        <form ref={formRef} method="dialog" className="space-y-3" onSubmit={submit}>
        <Field label="이메일" error={fieldErrors.email?.[0]} required>
          <Input
            type="email"
            name="email"
            autoComplete={mode === 'signin' ? 'username' : 'email'}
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
          <PasswordInput
            name="password"
            autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
            value={password}
            required
            minLength={mode === 'signup' ? PASSWORD_MIN_LENGTH : undefined}
            onChange={(event) => setPassword(event.target.value)}
          />
        </Field>
        )}

        {mode === 'signin' ? <div className="space-y-1"><label className="flex min-h-11 items-center gap-2.5 text-[15px]"><input type="checkbox" checked={rememberEmail} onChange={event => { setEmail(email); setRememberEmail(event.target.checked); if (!event.target.checked) writePreference(EMAIL_KEY, null); }} className="size-5 accent-accent" />이메일 기억하기</label><label className="flex min-h-11 items-center gap-2.5 text-[15px]"><input type="checkbox" checked={rememberLogin} onChange={event => setRememberLogin(event.target.checked)} className="size-5 accent-accent" />로그인 상태 유지</label>{rememberLogin ? <p className="text-[13px] leading-5 text-muted">여러 사람이 쓰는 컴퓨터라면 선택을 풀어 주세요.</p> : null}</div> : null}

        {mode === 'signup' ? (
          <div className="space-y-1">
            <label className="flex min-h-11 items-center gap-2.5 text-[15px]">
              <input type="checkbox" name="acceptTerms" required checked={acceptTerms} onChange={event => setAcceptTerms(event.target.checked)}
                aria-invalid={fieldErrors.acceptTerms ? true : undefined} className="size-5 accent-accent" />
              이용약관에 동의해요 (필수)
            </label>
            {fieldErrors.acceptTerms?.[0] ? <p className="text-[13px] font-semibold text-danger">{fieldErrors.acceptTerms[0]}</p> : null}
            <p className="text-[13px] leading-5 text-muted">
              <Link href="/terms" target="_blank" className="font-semibold text-accent hover:underline">이용약관</Link>과{' '}
              <Link href="/privacy" target="_blank" className="font-semibold text-accent hover:underline">개인정보 처리방침</Link>(수집 정보와 보관 기간)을 확인해 주세요.
            </p>
          </div>
        ) : null}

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

      {mode === 'signin' ? (
        <TestAccountsPanel accounts={testAccounts} onPick={fillTestAccount} />
      ) : null}
    </div>
  );
}
