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
      if (error) { setNotice('인증 앱 정보를 확인하지 못했어요. 다시 시도해 주세요.'); return; }
      const verified = data.totp.find(f => f.status === 'verified');
      if (verified) { setFactor(verified.id); return; }
      // Remove only this session's unfinished enrollments, never a verified factor.
      for (const f of data.all.filter(f => f.status === 'unverified' && f.factor_type === 'totp')) {
        const removed = await client.auth.mfa.unenroll({ factorId: f.id });
        if (removed.error) { setNotice('끝내지 못한 인증 앱 등록을 정리하지 못했어요.'); return; }
      }
      const enrolled = await client.auth.mfa.enroll({ factorType: 'totp', friendlyName: `${BRAND.name} 인증 앱` });
      if (enrolled.error) { setNotice('인증 앱을 등록하지 못했어요. 다시 시도해 주세요.'); return; }
      setFactor(enrolled.data.id);
      setSecret(enrolled.data.totp.secret);
      const qr = enrolled.data.totp.qr_code;
      setQrCode(/^data:image\/svg\+xml[;,]/.test(qr) ? qr : '');
    });
  }
  function verify(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = normalizeOtp(code);
    if (!/^\d{6}$/.test(value)) { setNotice('인증 앱에 보이는 6자리 숫자를 입력해 주세요.'); return; }
    start(async () => {
      const { error } = await createSupabaseBrowserClient().auth.mfa.challengeAndVerify({ factorId: factor, code: value });
      if (error) { setNotice('인증번호가 맞지 않거나 시간이 지났어요. 앱에 보이는 새 번호를 입력해 주세요.'); return; }
      setSecret(''); setQrCode(''); setCode(''); router.replace(returnTo ?? '/'); router.refresh();
    });
  }
  return <Card title="추가 인증">
    <div className="space-y-4">
      <p className="text-[16px] leading-7">안전을 위해 휴대폰 인증 앱(Google Authenticator 등)에 보이는 6자리 숫자로 한 번 더 확인해요.</p>
      {!factor ? <Button onClick={prepare} disabled={pending || checking}>{checking ? '확인 중…' : '인증 시작'}</Button> : <form method="dialog" onSubmit={verify} className="space-y-4">
        {secret ? <div className="space-y-3"><p>휴대폰 인증 앱으로 아래 QR 코드를 찍거나, 설정 키를 복사해 넣어 주세요.</p>{qrCode ? <Image src={qrCode} unoptimized width={184} height={184} alt="인증 앱 등록용 QR 코드" className="rounded-xl bg-white p-2" /> : null}<div className="rounded-xl border border-line p-3"><p className="text-[13px] text-muted">인증 설정 키</p><code className="mt-2 block break-all select-all">{secret}</code><CopyButton value={secret} label="인증 설정 키" /></div></div> : null}
        <Field label="6자리 인증번호"><Input name="code" value={code} onChange={event => setCode(normalizeOtp(event.target.value))} onPaste={event => { event.preventDefault(); setCode(normalizeOtp(event.clipboardData.getData('text'))); }} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required placeholder="6자리 숫자" autoFocus /></Field>
        <Button type="submit" disabled={pending}>{pending ? '확인 중…' : '확인'}</Button>
      </form>}
      {notice ? <Alert tone="danger">{notice}</Alert> : null}
      <HelpNote label="휴대폰을 바꿨거나 잃어버렸나요?">운영자에게 계정 복구를 부탁해 주세요. 안전을 위해 자동으로 건너뛰는 방법은 없어요.</HelpNote>
      <form action={signOut}><Button variant="secondary">로그아웃</Button></form>
    </div>
  </Card>;
}
