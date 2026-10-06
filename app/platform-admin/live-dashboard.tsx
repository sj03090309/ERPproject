'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { getPlatformAdminLive, type PlatformAdminLive } from '@/app/actions/platform-admin';
import { Alert, formatDateTime } from '@/components/ui';
import { INCIDENT_TARGET_EVENT, type IncidentTargetHandoff } from './incident-controls';
import { NoticeControls } from './notice-controls';
import {
  AdminActionFeed,
  ArrowLink,
  SecurityTimeline,
  StatCard,
  UsageSection,
  VerificationGauge,
  WeeklyVisitors,
  compare,
  sum,
} from './usage-dashboard';

/** 0066 전에는 security·lockdown 이 없다(0065 대시보드로 그린다). */
export type LiveView = Omit<PlatformAdminLive, 'security' | 'lockdown'> & {
  security: PlatformAdminLive['security'] | null;
  lockdown: PlatformAdminLive['lockdown'];
};

const POLL_MS = 20_000;
const RETRY_MS = 60_000;
const number = (value: number) => value.toLocaleString('ko-KR');

function SinceLabel({ at }: { at: number }) {
  const [now, setNow] = useState(at);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  return <>{seconds < 5 ? '방금' : seconds < 60 ? `${seconds}초 전` : `${Math.floor(seconds / 60)}분 전`}</>;
}

/**
 * 개요·사용 현황을 화면이 보이는 동안 20초마다 다시 받는다. 탭이 가려지면 멈추고, 돌아오면 바로 받는다.
 * 실패하면 1분 뒤 다시 하고, 로그인이 끝나면(운영자 15분 무활동) 멈춘다. 받는 것은 건수와 회사 키뿐이다.
 * 전체 중지·회사 중지 수가 바뀌면 서버 부분(할 일·조치 목록)도 다시 그린다.
 */
export function LiveDashboard({ initial, liveReady, usageError, attention, guide, chainHealthy, fallbackSecurity }: {
  initial: LiveView | null;
  liveReady: boolean;
  usageError: string | null;
  attention: ReactNode;
  guide: ReactNode;
  chainHealthy: boolean;
  fallbackSecurity: { events24h: number; denied24h: number; rateLimited24h: number; activeHolds: number };
}) {
  const router = useRouter();
  const [data, setData] = useState(initial);
  const [seenInitial, setSeenInitial] = useState(initial);
  const [updatedAt, setUpdatedAt] = useState(() => Date.now());
  const [state, setState] = useState<'live' | 'paused' | 'retrying' | 'stopped'>('live');
  const [stopReason, setStopReason] = useState('');
  const lastFetch = useRef(0);
  const inFlight = useRef(false);
  const lastShape = useRef({ lockdown: Boolean(initial?.lockdown), holds: initial?.security?.activeHolds ?? fallbackSecurity.activeHolds });

  // router.refresh() 가 새 서버 값을 주면, 더 최신일 때만 받아들인다.
  if (initial !== seenInitial) {
    setSeenInitial(initial);
    if (initial && (!data || Date.parse(initial.generatedAt) >= Date.parse(data.generatedAt))) setData(initial);
  }

  useEffect(() => {
    if (!liveReady || state === 'paused' || state === 'stopped') return;
    let timer = 0;
    let cancelled = false;
    lastFetch.current = Date.now();

    async function tick() {
      if (cancelled || inFlight.current) return;
      if (document.visibilityState !== 'visible') return;
      inFlight.current = true;
      const result = await getPlatformAdminLive().catch(() => null);
      inFlight.current = false;
      if (cancelled) return;
      lastFetch.current = Date.now();
      if (result?.ok && result.data) {
        const next = result.data;
        setData(next);
        setUpdatedAt(Date.now());
        setState('live');
        const shape = { lockdown: Boolean(next.lockdown), holds: next.security.activeHolds };
        if (shape.lockdown !== lastShape.current.lockdown || shape.holds !== lastShape.current.holds) router.refresh();
        lastShape.current = shape;
        timer = window.setTimeout(tick, POLL_MS);
        return;
      }
      if (result && !result.ok && (result.error.code === 'UNAUTHENTICATED' || result.error.code === 'FORBIDDEN')) {
        setStopReason('로그인이 끝나 실시간 갱신을 멈췄습니다. 다시 로그인해 주세요.');
        setState('stopped');
        return;
      }
      // 상태가 이미 'retrying' 이면 effect 가 다시 돌지 않으므로 여기서 다음 시도를 잡는다.
      setState('retrying');
      timer = window.setTimeout(tick, RETRY_MS);
    }

    function onVisibility() {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastFetch.current >= POLL_MS) { window.clearTimeout(timer); void tick(); }
    }
    timer = window.setTimeout(tick, state === 'retrying' ? RETRY_MS : POLL_MS);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [liveReady, state, router]);

  const security = data?.security ?? null;
  const counts = security ?? fallbackSecurity;
  const today = data?.daily.at(-1);
  const yesterday = data?.daily.at(-2);
  const week = data?.daily.slice(-7) ?? [];
  const recentFailures = security ? security.recent.reduce((total, bucket) => total + bucket.denied + bucket.rateLimited, 0) : 0;
  const sources = security?.sources ?? [];

  function openSource(companyKey: string, index: number) {
    const handoff: IncidentTargetHandoff = { kind: 'company', value: companyKey, label: `이상 징후 대상 ${index + 1}` };
    document.getElementById('incident-response')?.scrollIntoView();
    window.history.replaceState(null, '', '#incident-response');
    window.dispatchEvent(new CustomEvent(INCIDENT_TARGET_EVENT, { detail: handoff }));
  }

  return (
    <>
      <section id="overview" aria-labelledby="overview-title">
        <h2 id="overview-title" className="sr-only">개요</h2>
        {data?.lockdown ? (
          <div className="admin-lockdown-banner" role="alert">
            <strong>플랫폼 전체 긴급 중지 중</strong>
            <span>{formatDateTime(data.lockdown.since)}부터 · {data.lockdown.incidentReference} · {data.lockdown.actorName} — 모든 고객의 업무 접근이 막혀 있습니다.</span>
            <a href="#lockdown">해제하러 가기</a>
          </div>
        ) : null}

        <div className="admin-live-bar">
          <span className="admin-live-dot" data-state={liveReady ? state : 'off'} aria-hidden="true" />
          <span className="font-semibold">
            {!liveReady ? '실시간 갱신은 0066 DB 업데이트 뒤 켜집니다'
              : state === 'paused' ? '실시간 갱신 일시정지'
                : state === 'retrying' ? '갱신이 늦어지고 있어요 · 1분 뒤 다시 받습니다'
                  : state === 'stopped' ? stopReason
                    : '실시간 갱신 중 · 20초마다'}
          </span>
          {liveReady ? <span className="text-muted">· 마지막 갱신 <SinceLabel key={updatedAt} at={updatedAt} /></span> : null}
          {liveReady && state !== 'stopped' ? (
            <button type="button" onClick={() => setState((current) => current === 'paused' ? 'live' : 'paused')}>
              {state === 'paused' ? '다시 켜기' : '일시정지'}
            </button>
          ) : null}
        </div>

        {data && today && yesterday ? (
          <div className="admin-stats">
            <StatCard featured label="오늘 방문자" value={today.visitors} unit="명" href="#usage" detail={`${compare(today.visitors, yesterday.visitors, '명')} · 웹 기준`} />
            <StatCard label="7일 로그인 사용자" value={data.activity.last7Days} unit="명" href="#usage" detail={`웹·앱 · 오늘 ${number(data.activity.today)} · 협력사 ${number(data.activity.supplierLast7Days)} · 구매기업 ${number(data.activity.buyerLast7Days)}`} />
            <StatCard label="가입 회사" value={data.totals.companies} unit="곳" href="#usage" detail={`이번 주 신규 ${number(sum(week, 'newCompanies'))}곳 · 인증 ${number(data.totals.verifiedCompanies)}곳`} />
            <StatCard label="7일 거래 기록" value={sum(week, 'transactions')} unit="건" href="#usage" detail={`오늘 ${number(today.transactions)} · 누적 ${number(data.totals.transactions)}건 · 금액은 보지 않음`} />
          </div>
        ) : null}

        <div className="admin-bento">
          {data ? <WeeklyVisitors days={data.daily} /> : null}
          {attention}
          {data ? <NoticeControls notice={data.notice} /> : null}
          {data ? <AdminActionFeed actions={data.recentAdminActions} className="xl:col-span-5" /> : null}
          {data ? <VerificationGauge verified={data.totals.verifiedCompanies} total={data.totals.companies} attempts={data.businessVerification7d} /> : null}

          <section className={`admin-card admin-card--ink ${data ? 'xl:col-span-3' : 'xl:col-span-5'}`} aria-labelledby="security-summary-title">
            <div className="admin-card-head">
              <div>
                <h3 id="security-summary-title">24시간 보안 기록</h3>
                <p>읽기·변경·거부를 모두 기록</p>
              </div>
              <ArrowLink href="#security-health" label="기록 무결성으로 이동" inverse />
            </div>
            <p className="admin-ink-value tnum">{number(counts.events24h)}<span>건</span></p>
            <dl className="admin-ink-facts">
              <div><dt>접근 거부</dt><dd>{number(counts.denied24h)}</dd></div>
              <div><dt>요청 제한</dt><dd>{number(counts.rateLimited24h)}</dd></div>
              <div><dt>접근 중지 회사</dt><dd>{number(counts.activeHolds)}</dd></div>
            </dl>
            <p className="admin-ink-status" data-ok={chainHealthy || undefined}>
              <span aria-hidden="true" />{chainHealthy ? '감사 체인 정상' : '감사 체인 확인 필요'}
            </p>
          </section>

          {security ? (
            <section className="admin-card xl:col-span-7" aria-labelledby="live-security-title">
              <div className="admin-card-head">
                <div>
                  <h3 id="live-security-title">실시간 보안 이벤트</h3>
                  <p>고객 업무 요청 중 거부·요청 제한된 것만 셉니다</p>
                </div>
                {recentFailures >= 10 ? <span className="admin-chip" data-tone="danger">1시간 {number(recentFailures)}건</span> : null}
              </div>
              {recentFailures >= 10 ? (
                <div className="mb-3"><Alert tone="warn">최근 1시간 거부·제한이 {number(recentFailures)}건입니다. 오른쪽 이상 징후 대상을 사건번호와 함께 열어 확인하세요.</Alert></div>
              ) : null}
              <SecurityTimeline recent={security.recent} />
            </section>
          ) : null}

          {security ? (
            <section className="admin-card xl:col-span-5" aria-labelledby="sources-title">
              <div className="admin-card-head">
                <div>
                  <h3 id="sources-title">이상 징후 대상</h3>
                  <p>최근 24시간 거부·제한이 몰린 곳 · 회사 이름은 사건번호로 열어야 보입니다</p>
                </div>
              </div>
              {sources.length ? (
                <ol className="admin-sources">
                  {sources.map((source, index) => (
                    <li key={source.companyKey ?? `unknown-${index}`}>
                      <span className="admin-avatar" aria-hidden="true">{index + 1}</span>
                      <div className="min-w-0 flex-1">
                        <p className="text-[14px] font-semibold">{source.companyKey ? `이상 징후 대상 ${index + 1}` : '회사 확인 불가'}</p>
                        <p className="text-[12px] text-muted">거부 {number(source.denied)} · 제한 {number(source.rateLimited)} · 마지막 {formatDateTime(source.lastAt)}</p>
                      </div>
                      {source.companyKey ? (
                        <button type="button" className="admin-button admin-button--ghost admin-button--sm" onClick={() => openSource(source.companyKey!, index)}>사고로 열기</button>
                      ) : <span className="text-[12px] text-muted">로그인 전 요청</span>}
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="admin-empty">최근 24시간 거부·제한된 요청이 없습니다.</p>
              )}
            </section>
          ) : null}
        </div>
        {guide}
      </section>

      {data ? <UsageSection dashboard={data} /> : (
        <section id="usage" className="mt-10" aria-labelledby="usage-title">
          <div className="admin-section-head"><div><h2 id="usage-title">사용 현황</h2></div></div>
          <Alert tone="warn" title={usageError ? '사용 현황을 불러오지 못했습니다' : '사용 현황 DB 업데이트가 필요합니다'}>
            {usageError ?? '0065 마이그레이션을 적용하면 방문 수, 로그인 사용자, 가입·거래 건수와 서비스 공지를 쓸 수 있습니다.'}
          </Alert>
        </section>
      )}
    </>
  );
}
