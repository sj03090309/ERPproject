'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { clearPlatformNotice, publishPlatformNotice, type PlatformNotice } from '@/app/actions/platform-admin';
import { Alert, Button, Field, Select, formatDateTime } from '@/components/ui';

/** 서비스 공지: 고객 업무 화면과 로그인 화면 위에 한 줄로 보인다. 한 번에 하나만 열리고, 올림·내림은 감사 기록에 남는다. */
export function NoticeControls({ notice }: { notice: PlatformNotice | null }) {
  const router = useRouter();
  const [message, setMessage] = useState('');
  const [result, setResult] = useState<{ tone: 'ok' | 'danger'; text: string } | null>(null);
  const [pending, start] = useTransition();
  const [shownNoticeId, setShownNoticeId] = useState(notice?.id ?? null);
  // 공지가 바뀌면(다른 운영자·전체 중지·자동 내림) 지난 결과 문구를 지운다.
  if ((notice?.id ?? null) !== shownNoticeId) {
    setShownNoticeId(notice?.id ?? null);
    setResult(null);
  }

  return (
    <section className="admin-card lg:col-span-3" aria-labelledby="notice-title">
      <div className="admin-card-head">
        <div>
          <h3 id="notice-title">서비스 공지</h3>
          <p>로그인·업무 화면 맨 위 한 줄</p>
        </div>
      </div>
      {notice ? (
        <div className="admin-notice-current" data-tone={notice.tone}>
          <p className="text-[12px] font-bold">{notice.tone === 'warning' ? '점검·장애 안내' : '서비스 공지'} · 게시 중</p>
          <p className="mt-1 text-[14px] leading-5">{notice.message}</p>
          <p className="mt-1 text-[12px] text-muted">{notice.endsAt ? `${formatDateTime(notice.endsAt)}에 자동으로 내려갑니다` : '직접 내릴 때까지 보입니다'}</p>
          <form
            className="mt-3 flex flex-wrap items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (!new FormData(event.currentTarget).get('confirmed')) { setResult({ tone: 'danger', text: '확인 항목을 선택해 주세요.' }); return; }
              setResult(null);
              start(async () => {
                const outcome = await clearPlatformNotice({ confirmed: true });
                setResult(outcome.ok ? { tone: 'ok', text: '공지를 내렸습니다.' } : { tone: 'danger', text: outcome.error.message });
                if (outcome.ok) router.refresh();
              });
            }}
          >
            <label className="flex items-center gap-2 text-[13px] text-muted"><input type="checkbox" name="confirmed" />지금 내림</label>
            <Button size="sm" variant="secondary" disabled={pending}>{pending ? '처리 중…' : '공지 내리기'}</Button>
          </form>
        </div>
      ) : (
        <p className="admin-empty">지금 게시 중인 공지가 없습니다.</p>
      )}
      <details className="admin-notice-form mt-3">
        <summary className="cursor-pointer text-[14px] font-semibold text-accent">{notice ? '새 공지로 바꾸기' : '공지 올리기'}</summary>
        <form
          className="mt-3 space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            if (data.get('confirmed') !== 'on') { setResult({ tone: 'danger', text: '확인 항목을 선택해 주세요.' }); return; }
            setResult(null);
            start(async () => {
              const outcome = await publishPlatformNotice({
                message: String(data.get('message') ?? ''),
                tone: data.get('tone') === 'warning' ? 'warning' : 'info',
                duration: String(data.get('duration') ?? 'none') as 'none',
                confirmed: true,
              });
              if (!outcome.ok) { setResult({ tone: 'danger', text: outcome.error.message }); return; }
              setMessage('');
              setResult({ tone: 'ok', text: '공지를 올렸습니다. 고객 화면에는 다음에 화면을 열 때 보입니다.' });
              router.refresh();
            });
          }}
        >
          <Field label="공지 내용" hint={`한 줄 · 5~200자 · 개인정보나 회사 이름은 넣지 마세요 (${message.length}/200)`} required>
            <textarea
              name="message"
              required
              minLength={5}
              maxLength={200}
              rows={3}
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              className="ui-control w-full rounded-[10px] border border-line-strong bg-surface px-3 py-2 text-[15px] focus:border-accent focus:outline-none focus:ring-3 focus:ring-accent/15"
            />
          </Field>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1">
            <Field label="종류">
              <Select name="tone" defaultValue="info">
                <option value="info">서비스 공지</option>
                <option value="warning">점검·장애 안내</option>
              </Select>
            </Field>
            <Field label="자동으로 내림">
              <Select name="duration" defaultValue="24h">
                <option value="1h">1시간 뒤</option>
                <option value="4h">4시간 뒤</option>
                <option value="24h">하루 뒤</option>
                <option value="72h">3일 뒤</option>
                <option value="7d">7일 뒤</option>
                <option value="none">직접 내릴 때까지</option>
              </Select>
            </Field>
          </div>
          <label className="flex items-start gap-2 text-[13px] leading-5 text-muted">
            <input type="checkbox" name="confirmed" className="mt-1" />
            <span>모든 고객과 로그인 화면에 보이는 문구임을 확인했습니다.</span>
          </label>
          <Button size="sm" disabled={pending}>{pending ? '올리는 중…' : '공지 올리기'}</Button>
        </form>
      </details>
      {result ? <div className="mt-3" aria-live="polite"><Alert tone={result.tone}>{result.text}</Alert></div> : null}
    </section>
  );
}
