'use client';
import { useEffect, useState, useTransition } from 'react';
import Image from 'next/image';
import { CopyButton } from '@/components/copy-button';
import { normalizeOtp } from '@/lib/form-feedback';
import { useRouter } from 'next/navigation';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import { Alert, Button, Card, Field, Input } from '@/components/ui';
import { signOut } from '@/app/actions/auth';
import { BRAND } from '@/lib/brand';
import { HelpNote } from '@/components/help-text';

export function MfaForm({ returnTo }: { returnTo?: string | null }) {
  const router = useRouter();
  const [factor, setFactor] = useState('');
  const [secret, setSecret] = useState('');
  const [qrCode, setQrCode] = useState('');
  const [code, setCode] = useState('');
  const [notice, setNotice] = useState('');
  const [pending, start] = useTransition();
  const [checking, setChecking] = useState(true);
  // 이미 인증 앱을 등록한 계정은 '인증 시작'을 누르지 않고 바로 번호를 입력하게 한다.
  // 등록(enroll)은 하지 않고 조회만 하므로, 새 등록은 여전히 버튼을 눌렀을 때만 일어난다.
  useEffect(() => {
    let active = true;
    createSupabaseBrowserClient().auth.mfa.listFactors()
      .then(({ data }) => { const verified = data?.totp.find(f => f.status === 'verified'); if (active && verified) setFactor(verified.id); })
      .catch(() => { /* 버튼으로 다시 시도할 수 있다. */ })
      .finally(() => { if (active) setChecking(false); });
    return () => { active = false; };
  }, []);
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
      const enrolled = await client.auth.mfa.enroll({ factorType: 'totp', friendlyName: `${BRAND.name} 인증 앱` });
      if (enrolled.error) { setNotice('인증 앱을 등록하지 못했습니다. 다시 시도해 주세요.'); return; }
      setFactor(enrolled.data.id);
      setSecret(enrolled.data.totp.secret);
      const qr = enrolled.data.totp.qr_code;
      setQrCode(/^data:image\/svg\+xml[;,]/.test(qr) ? qr : '');
    });
  }
  function verify(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = normalizeOtp(code);
    if (!/^\d{6}$/.test(value)) { setNotice('6자리 인증번호를 입력해 주세요.'); return; }
    start(async () => {
      const { error } = await createSupabaseBrowserClient().auth.mfa.challengeAndVerify({ factorId: factor, code: value });
      if (error) { setNotice('인증번호가 올바르지 않거나 만료되었습니다.'); return; }
      setSecret(''); setQrCode(''); setCode(''); router.replace(returnTo ?? '/'); router.refresh();
    });
  }
  return <Card title="추가 인증">
    <div className="space-y-4">
      <p className="text-[15px] leading-6">모든 계정은 인증 앱의 일회용 번호로 본인 확인을 완료해야 합니다.</p>
      {!factor ? <Button onClick={prepare} disabled={pending || checking}>{checking ? '확인 중…' : '인증 시작'}</Button> : <form method="dialog" onSubmit={verify} className="space-y-4">
        {secret ? <div className="space-y-3"><p>인증 앱에서 QR 코드를 스캔하거나 설정 키를 복사해 계정을 추가하세요.</p>{qrCode ? <Image src={qrCode} unoptimized width={184} height={184} alt="인증 앱 등록용 QR 코드" className="rounded-xl bg-white p-2" /> : null}<div className="rounded-xl border border-line p-3"><p className="text-[13px] text-muted">인증 설정 키</p><code className="mt-2 block break-all select-all">{secret}</code><CopyButton value={secret} label="인증 설정 키" /></div></div> : null}
        <Field label="6자리 인증번호"><Input name="code" value={code} onChange={event => setCode(normalizeOtp(event.target.value))} onPaste={event => { event.preventDefault(); setCode(normalizeOtp(event.clipboardData.getData('text'))); }} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required placeholder="6자리 숫자" autoFocus /></Field>
        <Button type="submit" disabled={pending}>{pending ? '확인 중…' : '확인'}</Button>
      </form>}
      {notice ? <Alert tone="danger">{notice}</Alert> : null}
      <HelpNote label="인증 수단을 잃어버렸나요?">운영자에게 계정 복구를 요청하세요. 기존 인증을 우회하는 자동 복구는 제공하지 않습니다.</HelpNote>
      <form action={signOut}><Button variant="secondary">로그아웃</Button></form>
    </div>
  </Card>;
}
