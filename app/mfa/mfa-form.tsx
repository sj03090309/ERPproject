'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import { Alert, Button, Card, Field, Input } from '@/components/ui';
import { signOut } from '@/app/actions/auth';

export function MfaForm() {
  const router = useRouter();
  const [factor, setFactor] = useState('');
  const [secret, setSecret] = useState('');
  const [notice, setNotice] = useState('');
  const [pending, start] = useTransition();
  function prepare() {
    start(async () => {
      setNotice('');
      const client = createSupabaseBrowserClient();
      const { data, error } = await client.auth.mfa.listFactors();
      if (error) { setNotice('인증 수단을 확인하지 못했습니다. 다시 시도해 주세요.'); return; }
      const verified = data.totp.find(f => f.status === 'verified');
      if (verified) { setFactor(verified.id); return; }
      // Remove only this session's unfinished enrollments, never a verified factor.
      for (const f of data.all.filter(f => f.status === 'unverified' && f.factor_type === 'totp')) {
        const removed = await client.auth.mfa.unenroll({ factorId: f.id });
        if (removed.error) { setNotice('미완료 인증 등록을 정리하지 못했습니다.'); return; }
      }
      const enrolled = await client.auth.mfa.enroll({ factorType: 'totp', friendlyName: '납품장부 인증 앱' });
      if (enrolled.error) { setNotice('인증 앱을 등록하지 못했습니다. 다시 시도해 주세요.'); return; }
      setFactor(enrolled.data.id);
      setSecret(enrolled.data.totp.secret);
    });
  }
  function verify(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = String(new FormData(event.currentTarget).get('code') ?? '');
    if (!/^\d{6}$/.test(code)) { setNotice('6자리 인증번호를 입력해 주세요.'); return; }
    start(async () => {
      const { error } = await createSupabaseBrowserClient().auth.mfa.challengeAndVerify({ factorId: factor, code });
      if (error) { setNotice('인증번호가 올바르지 않거나 만료되었습니다.'); return; }
      setSecret(''); router.replace('/'); router.refresh();
    });
  }
  return <Card title="추가 인증" description="모든 계정은 인증 앱의 일회용 번호로 본인 확인을 완료해야 합니다.">
    <div className="space-y-4">
      {!factor ? <Button onClick={prepare} disabled={pending}>인증 시작</Button> : <form onSubmit={verify} className="space-y-4">
        {secret ? <div><p>인증 앱에서 계정을 추가하고 아래 설정 키를 입력해 주세요. 이 키를 안전하게 보관하세요.</p><code className="mt-2 block break-all rounded border border-line p-3 select-all">{secret}</code></div> : null}
        <Field label="6자리 인증번호"><Input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required /></Field>
        <Button type="submit" disabled={pending}>{pending ? '확인 중…' : '확인'}</Button>
      </form>}
      {notice ? <Alert tone="danger">{notice}</Alert> : null}
      <p className="text-sm text-muted">인증 수단을 잃어버렸다면 운영자에게 계정 복구를 요청하세요. 기존 인증을 우회하는 자동 복구는 제공하지 않습니다.</p>
      <form action={signOut}><Button variant="secondary">로그아웃</Button></form>
    </div>
  </Card>;
}
