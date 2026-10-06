'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { setPlatformLockdown, type PlatformLockdown } from '@/app/actions/platform-admin';
import { Alert, Button, Field, Input, Select, formatDateTime } from '@/components/ui';
import { RESTORATION_REASONS, SUSPENSION_REASONS } from './incident-controls';

const CONFIRM_PHRASE = '전체 중지';
const DEFAULT_NOTICE = '보안 점검으로 지금은 서비스를 쓸 수 없습니다. 확인되는 대로 다시 열고 이 자리에 알려 드리겠습니다.';
const REASON_LABEL: Record<string, string> = Object.fromEntries([...SUSPENSION_REASONS, ...RESTORATION_REASONS]);

/**
 * 플랫폼 전체 긴급 중지. 여러 회사에 걸친 침해·취약점 악용이 의심될 때 모든 고객의 업무 접근을 한 번에 막는다.
 * 운영자 화면은 계속 열리고, 고객에게는 함께 올린 안내가 로그인·업무 화면 위에 보인다. 회사별 중지는 따로 유지된다.
 */
export function LockdownControls({ lockdown }: { lockdown: PlatformLockdown | null }) {
  const router = useRouter();
  const [phrase, setPhrase] = useState('');
  const [result, setResult] = useState<{ tone: 'ok' | 'danger'; text: string } | null>(null);
  const [pending, start] = useTransition();

  function submit(form: HTMLFormElement, active: boolean) {
    const data = new FormData(form);
    const incidentReference = String(data.get('incidentReference') ?? '').trim().toUpperCase();
    setResult(null);
    if (data.get('confirmed') !== 'on' || (active && phrase.trim() !== CONFIRM_PHRASE)) {
      setResult({ tone: 'danger', text: active ? `확인 항목을 선택하고 '${CONFIRM_PHRASE}'를 그대로 입력해 주세요.` : '확인 항목을 선택해 주세요.' });
      return;
    }
    start(async () => {
      const outcome = active
        ? await setPlatformLockdown({
          active: true,
          reasonCode: String(data.get('reasonCode')) as (typeof SUSPENSION_REASONS)[number][0],
          incidentReference,
          notice: String(data.get('notice') ?? ''),
          revokeSessions: data.get('revokeSessions') === 'on',
          confirmed: true,
        })
        : await setPlatformLockdown({
          active: false,
          reasonCode: String(data.get('reasonCode')) as (typeof RESTORATION_REASONS)[number][0],
          incidentReference,
          confirmed: true,
        });
      if (!outcome.ok) { setResult({ tone: 'danger', text: outcome.error.message }); return; }
      setPhrase('');
      setResult({
        tone: 'ok',
        text: active
          ? `모든 고객의 업무 접근을 멈췄습니다${outcome.data.sessionsRevoked ? ' · 기존 로그인도 끊었습니다' : ''}. 고객 화면에 안내가 보입니다.`
          : '전체 중지를 풀었습니다. 회사별 중지는 그대로 남아 있습니다.',
      });
      router.refresh();
    });
  }

  return (
    <section id="lockdown" className="admin-card admin-lockdown mt-6" data-active={lockdown ? true : undefined} aria-labelledby="lockdown-title">
      <div className="admin-card-head">
        <div>
          <h3 id="lockdown-title">플랫폼 전체 긴급 중지</h3>
          <p>여러 회사에 걸친 침해·취약점 악용이 의심될 때 모든 고객의 업무 접근을 한 번에 막습니다. 운영자 화면은 계속 쓸 수 있습니다.</p>
        </div>
        <span className="admin-chip" data-tone={lockdown ? 'danger' : 'ok'}>{lockdown ? '전체 중지 중' : '정상 운영'}</span>
      </div>

      {lockdown ? (
        <>
          <dl className="admin-facts">
            <div><dt>시작</dt><dd>{formatDateTime(lockdown.since)}</dd></div>
            <div><dt>사건번호</dt><dd className="mono">{lockdown.incidentReference}</dd></div>
            <div><dt>사유</dt><dd>{REASON_LABEL[lockdown.reasonCode]}</dd></div>
            <div><dt>처리자</dt><dd>{lockdown.actorName}</dd></div>
            <div><dt>기존 로그인</dt><dd>{lockdown.sessionsRevoked ? '모두 끊음' : '유지(업무 접근만 막음)'}</dd></div>
          </dl>
          <form className="mt-4 grid gap-3 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); submit(event.currentTarget, false); }}>
            <Field label="해제 사유" required>
              <Select name="reasonCode" defaultValue="threat_contained">
                {RESTORATION_REASONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </Select>
            </Field>
            <Field label="해제 사건번호" required>
              <Input name="incidentReference" defaultValue={lockdown.incidentReference} required minLength={3} maxLength={64} pattern="[A-Za-z0-9][A-Za-z0-9._/-]{2,63}" autoComplete="off" spellCheck={false} className="font-mono uppercase" />
            </Field>
            <label className="flex items-start gap-2 text-[13px] leading-5 text-muted sm:col-span-2">
              <input type="checkbox" name="confirmed" className="mt-1" />
              <span>원인을 막았고, 다시 열어도 되는지 확인했습니다. 회사별 중지는 따로 풀어야 합니다.</span>
            </label>
            <div className="sm:col-span-2"><Button disabled={pending} variant="secondary">{pending ? '처리 중…' : '전체 중지 풀기'}</Button></div>
          </form>
        </>
      ) : (
        <details className="admin-lockdown-form">
          <summary className="cursor-pointer text-[14px] font-semibold text-danger">전체 중지 준비하기</summary>
          <form className="mt-4 grid gap-3 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); submit(event.currentTarget, true); }}>
            <Field label="중지 사유" required>
              <Select name="reasonCode" defaultValue="suspected_data_exposure">
                {SUSPENSION_REASONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </Select>
            </Field>
            <Field label="전체 중지 사건번호" required>
              <Input name="incidentReference" required minLength={3} maxLength={64} pattern="[A-Za-z0-9][A-Za-z0-9._/-]{2,63}" autoComplete="off" spellCheck={false} className="font-mono uppercase" />
            </Field>
            <div className="sm:col-span-2">
              <Field label="고객에게 보일 안내" hint="로그인·업무 화면 맨 위에 그대로 보입니다. 5~200자 한 줄, 개인정보·회사 이름은 넣지 마세요." required>
                <textarea name="notice" required minLength={5} maxLength={200} rows={2} defaultValue={DEFAULT_NOTICE} className="ui-control w-full rounded-[10px] border border-line-strong bg-surface px-3 py-2 text-[15px] focus:border-accent focus:outline-none focus:ring-3 focus:ring-accent/15" />
              </Field>
            </div>
            <label className="flex items-start gap-2 text-[13px] leading-5 text-muted sm:col-span-2">
              <input type="checkbox" name="revokeSessions" className="mt-1" />
              <span>기존 로그인도 모두 끊기 — 토큰·비밀번호 유출이 의심될 때 선택합니다. 해제 뒤 모든 고객이 다시 로그인해야 합니다.</span>
            </label>
            <label className="flex items-start gap-2 text-[13px] leading-5 text-muted sm:col-span-2">
              <input type="checkbox" name="confirmed" className="mt-1" />
              <span>모든 고객 회사의 업무가 즉시 멈추고, 이 조치가 감사 기록에 남는다는 것을 확인했습니다.</span>
            </label>
            <div className="sm:col-span-2">
              <Field label={`확인을 위해 '${CONFIRM_PHRASE}'를 입력하세요`} required>
                <Input name="phrase" value={phrase} onChange={(event) => setPhrase(event.target.value)} autoComplete="off" />
              </Field>
            </div>
            <div className="sm:col-span-2"><Button disabled={pending || phrase.trim() !== CONFIRM_PHRASE} variant="danger">{pending ? '처리 중…' : '플랫폼 전체 중지'}</Button></div>
          </form>
        </details>
      )}
      {result ? <div className="mt-3" aria-live="polite"><Alert tone={result.tone}>{result.text}</Alert></div> : null}
    </section>
  );
}
