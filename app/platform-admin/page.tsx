import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getSessionProfile, signOut } from '@/app/actions/auth';
import {
  getPlatformAdminConsole,
  getPlatformAdminDashboard,
  getPlatformAdminLive,
  getPlatformActiveIncidents,
  type PlatformServiceHealth,
} from '@/app/actions/platform-admin';
import {
  Alert,
  Badge,
  formatDateTime,
} from '@/components/ui';
import { AppearanceSetting } from '@/components/appearance-setting';
import { BrandMark } from '@/components/brand';
import { AdministratorAccessControl } from './admin-controls';
import { PlatformIncidentControls } from './incident-controls';
import { LiveDashboard, type LiveView } from './live-dashboard';
import { LockdownControls } from './lockdown-controls';
import { MemberDirectory } from './member-directory';
import { AdminSectionNav } from './section-nav';
import { RefreshButton } from './refresh-button';
import { SessionGuard } from '@/components/session-guard';
import { BRAND } from '@/lib/brand';

type ServiceState = PlatformServiceHealth['database'];

const serviceLabel: Record<ServiceState, string> = {
  ok: '정상',
  configured: '설정됨',
  not_configured: '설정 필요',
  unavailable: '확인 필요',
};

function ServiceStatus({ state }: { state: ServiceState }) {
  return (
    <Badge tone={state === 'ok' ? 'ok' : state === 'configured' ? 'neutral' : state === 'not_configured' ? 'warn' : 'danger'}>
      {serviceLabel[state]}
    </Badge>
  );
}

function TaskRow({
  title,
  detail,
  href,
  tone = 'warn',
}: {
  title: string;
  detail: string;
  href: string;
  tone?: 'warn' | 'danger';
}) {
  return (
    <li className="admin-task">
      <span className="admin-task-dot" data-tone={tone} aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-[14px] font-bold leading-5">{title}</p>
        <p className="mt-1 text-[13px] leading-5 text-muted">{detail}</p>
        <a href={href} className="mt-1 inline-flex min-h-9 items-center text-[13px] font-semibold text-accent hover:underline">
          확인하기
        </a>
      </div>
    </li>
  );
}

const todayLabel = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', weekday: 'long' });

export default async function PlatformAdminPage() {
  // Do not invoke the privileged, audited console RPC for anonymous users or
  // customer accounts that will be redirected away from this route.
  const session = await getSessionProfile();
  if (!session.authenticated) redirect('/login');
  if (session.requiresReauthentication) redirect('/session-recovery');
  if (session.requiresMfa) redirect('/mfa');
  if (!session.platformAdmin) redirect('/');
  const platformAdmin = session.platformAdmin;
  const [consoleResult, incidentsResult, liveResult] = await Promise.all([
    getPlatformAdminConsole(), getPlatformActiveIncidents(), getPlatformAdminLive(),
  ]);
  // 0066 전 DB 에서는 0065 대시보드로 같은 화면을 그리고 실시간 갱신만 끈다.
  const liveReady = liveResult.ok && liveResult.data !== null;
  const dashboardResult = liveResult.ok && liveResult.data === null ? await getPlatformAdminDashboard() : null;

  const consoleData = consoleResult.ok ? consoleResult.data : null;
  const activeIncidentsResult = consoleData?.migrationReady
    ? incidentsResult
    : null;
  const overview = consoleData?.overview;
  const view: LiveView | null = liveResult.ok && liveResult.data
    ? liveResult.data
    : dashboardResult?.ok && dashboardResult.data ? { ...dashboardResult.data, security: null, lockdown: null } : null;
  const usageError = !liveResult.ok ? liveResult.error.message : dashboardResult && !dashboardResult.ok ? dashboardResult.error.message : null;
  const recentFailures = view?.security?.recent.reduce((total, bucket) => total + bucket.denied + bucket.rateLimited, 0) ?? 0;
  const migrationDetail = consoleData?.incidentResponseReady
    ? '0056 마이그레이션을 적용하면 속도 제한이 포함된 사고 대응 권한과 감사기록을 사용할 수 있습니다.'
    : '0055와 0056 마이그레이션을 적용하면 사고 대응 권한, 속도 제한, 감사기록을 사용할 수 있습니다.';

  const tasks = overview && consoleData ? [
    view?.lockdown ? {
      title: '플랫폼 전체 긴급 중지 중입니다',
      detail: `${formatDateTime(view.lockdown.since)}부터 모든 고객의 업무 접근이 막혀 있습니다. 원인을 막은 뒤 사고 대응의 ‘플랫폼 전체 긴급 중지’에서 풀어 주세요.`,
      href: '#lockdown', tone: 'danger' as const,
    } : null,
    !consoleData.migrationReady ? {
      title: '보안 콘솔 DB 업데이트가 필요합니다',
      detail: migrationDetail,
      href: '#service-health', tone: 'danger' as const,
    } : null,
    overview.activeCompanyHoldCount > 0 ? {
      title: `현재 ${overview.activeCompanyHoldCount.toLocaleString('ko-KR')}개 회사의 접근이 중지되어 있습니다`,
      detail: '복구 근거가 확인된 건은 사고 대응 화면에서 접근을 다시 허용하세요.',
      href: '#incident-response', tone: 'danger' as const,
    } : null,
    activeIncidentsResult && !activeIncidentsResult.ok ? {
      title: '진행 중인 사건 목록을 불러오지 못했습니다',
      detail: 'DB 적용 상태와 요청 제한을 확인하세요. 신고된 회사는 사업자번호와 사건번호로 개별 조회할 수 있습니다.',
      href: '#incident-response', tone: 'danger' as const,
    } : null,
    overview.deniedSecurityEventCount24h > 0 ? {
      title: `최근 24시간 접근 거부 ${overview.deniedSecurityEventCount24h.toLocaleString('ko-KR')}건`,
      detail: '거부 기록만으로 침해를 단정하지 않습니다. 신고나 로그로 회사를 확인한 뒤 사건번호를 남기고 대상별 접근을 제어하세요.',
      href: '#incident-response', tone: 'warn' as const,
    } : null,
    overview.rateLimitedSecurityEventCount24h > 0 ? {
      title: `최근 24시간 요청 제한 ${overview.rateLimitedSecurityEventCount24h.toLocaleString('ko-KR')}건`,
      detail: '반복 호출의 원인과 범위를 로그에서 확인하세요. 진행 중인 정상 작업이면 제한 창이 끝난 후 재시도합니다.',
      href: '#security-health', tone: 'warn' as const,
    } : null,
    !overview.securityChainRecentHealthy ? {
      title: '최근 감사 체인의 무결성을 확인할 수 없습니다',
      detail: `최근 ${overview.securityChainCheckedCount.toLocaleString('ko-KR')}건을 기준으로 점검했습니다.`,
      href: '#security-health', tone: 'danger' as const,
    } : null,
    consoleData.serviceHealth.gateway !== 'ok' ? {
      title: 'Go 보안 게이트웨이가 응답하지 않습니다',
      detail: '고객 업무 요청이 실패할 수 있습니다. 배포 로그와 DB 연결을 확인하고 배포 운영 절차에 따라 복구하세요.',
      href: '#service-health', tone: 'danger' as const,
    } : null,
    consoleData.serviceHealth.publicSiteOrigin !== 'ok' ? {
      title: '공개 서비스 주소 설정을 확인할 수 없습니다',
      detail: '인증 메일과 비밀번호 재설정 링크가 잘못될 수 있으므로 배포 환경의 주소를 확인하세요.',
      href: '#service-health', tone: 'danger' as const,
    } : null,
    !view && !usageError ? {
      title: '사용 현황 DB 업데이트(0065)가 필요합니다',
      detail: '방문 수·로그인 사용자·서비스 공지는 0065 마이그레이션을 적용한 뒤 표시됩니다. 보안 콘솔과 사고 대응은 그대로 쓸 수 있습니다.',
      href: '#usage', tone: 'warn' as const,
    } : null,
    usageError ? {
      title: '사용 현황을 불러오지 못했습니다',
      detail: usageError,
      href: '#usage', tone: 'warn' as const,
    } : null,
    view && !liveReady ? {
      title: '실시간 갱신·전체 긴급 중지 DB 업데이트(0066)가 필요합니다',
      detail: '0066을 적용하면 화면이 20초마다 갱신되고, 플랫폼 전체 긴급 중지와 이메일·이상 징후 대상 조회를 쓸 수 있습니다.',
      href: '#incident-response', tone: 'warn' as const,
    } : null,
    view?.security && recentFailures >= 10 ? {
      title: `최근 1시간 거부·요청 제한 ${recentFailures.toLocaleString('ko-KR')}건`,
      detail: '평소보다 많습니다. 이상 징후 대상을 사건번호와 함께 열어 회사와 계정을 확인하세요.',
      href: '#overview', tone: 'warn' as const,
    } : null,
    view && view.businessVerification7d.apiError > 0
      && view.businessVerification7d.apiError >= view.businessVerification7d.matched ? {
      title: `최근 7일 국세청 확인 응답 실패 ${view.businessVerification7d.apiError.toLocaleString('ko-KR')}건`,
      detail: '신규 가입이 사업자 확인 단계에서 막힐 수 있습니다. 공공데이터포털 인증키·사용량 한도와 서비스 상태를 확인하세요.',
      href: '#service-health', tone: 'warn' as const,
    } : null,
  ].filter((task): task is NonNullable<typeof task> => task !== null) : [];

  const initials = platformAdmin.displayName.slice(0, 1);

  return (
    <div className="admin-shell">
      <aside className="admin-sidebar" aria-label="운영 메뉴">
        <div className="admin-sidebar-brand">
          <BrandMark />
          <span><strong>{BRAND.name}</strong><small>플랫폼 관리</small></span>
        </div>
        <p className="admin-sidebar-label">메뉴</p>
        <AdminSectionNav variant="sidebar" />
        <p className="admin-sidebar-label">일반</p>
        <div className="admin-sidebar-links">
          <Link href="/trust">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6l-8-3Z" /></svg>
            신뢰센터
          </Link>
          <form action={signOut}>
            <button type="submit">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10" /></svg>
              로그아웃
            </button>
          </form>
        </div>
        <div className="admin-sidebar-card">
          <p className="admin-sidebar-card-value">0</p>
          <p className="admin-sidebar-card-title">열람 가능한 고객 업무자료</p>
          <p className="admin-sidebar-card-text">장부·금액·원본·복호화 키는 플랫폼에 없습니다. 모든 조회와 변경은 감사 체인에 남습니다.</p>
        </div>
      </aside>

      <main id="admin-content" className="platform-admin admin-main">
        <SessionGuard />
        <header className="admin-topbar">
          <div className="admin-topbar-brand" aria-label={`${BRAND.name} 플랫폼 관리`}>
            <BrandMark />
            <span><strong>{BRAND.name}</strong><small>플랫폼 관리</small></span>
          </div>
          <p className="admin-topbar-date">
            <span className="font-semibold text-foreground">{todayLabel.format(new Date())}</span>
            <span className="text-muted"> · 마지막 조회 {formatDateTime(consoleData?.serviceHealth.checkedAt ?? new Date().toISOString())}</span>
          </p>
          <div className="admin-topbar-tools">
            <Badge tone={session.mfaBypassedForTest ? 'warn' : 'ok'}>{session.mfaBypassedForTest ? '테스트 서버 · 추가 인증 생략' : 'MFA 확인됨'}</Badge>
            <div className="admin-profile">
              <span className="admin-avatar admin-avatar--lg" aria-hidden="true">{initials}</span>
              <span className="min-w-0">
                <span className="block truncate text-[14px] font-bold">{platformAdmin.displayName}</span>
                <span className="block truncate text-[12px] text-muted">{platformAdmin.email}</span>
              </span>
            </div>
          </div>
          <div className="admin-header-actions">
            <Link href="/trust" className="inline-flex min-h-11 items-center whitespace-nowrap rounded-lg px-3 text-[14px] font-semibold text-muted hover:bg-surface">
              신뢰센터
            </Link>
            <form action={signOut}>
              <button type="submit" className="min-h-11 whitespace-nowrap rounded-lg border border-line bg-surface px-3 text-[14px] font-semibold hover:bg-background">
                로그아웃
              </button>
            </form>
          </div>
        </header>

        <header className="admin-page-head">
          <div className="min-w-0">
            <h1 className="page-title">운영 대시보드</h1>
            <p className="page-lead">{platformAdmin.displayName}님, 오늘의 사용 현황과 보안 상태입니다. 고객 업무자료는 볼 수 없고 건수만 집계합니다.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <RefreshButton />
            <a href="#incident-response" className="admin-button admin-button--primary">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6l-8-3Z" /></svg>
              사고 대응
            </a>
          </div>
        </header>

        {consoleData && overview ? <AdminSectionNav variant="bar" /> : null}

        {!consoleResult.ok ? (
          <Alert tone="danger" title="운영 현황을 불러오지 못했습니다">{consoleResult.error.message}</Alert>
        ) : consoleData && overview ? (
          <>
            <LiveDashboard
              initial={view}
              liveReady={liveReady}
              usageError={usageError}
              chainHealthy={overview.securityChainRecentHealthy}
              fallbackSecurity={{
                events24h: overview.securityEventCount24h,
                denied24h: overview.deniedSecurityEventCount24h,
                rateLimited24h: overview.rateLimitedSecurityEventCount24h,
                activeHolds: overview.activeCompanyHoldCount,
              }}
              attention={(
                <section className={`admin-card ${view ? 'lg:col-span-4' : 'lg:col-span-7'}`} aria-labelledby="attention-title">
                  <div className="admin-card-head">
                    <div>
                      <h3 id="attention-title">{tasks.length ? `지금 확인할 일 ${tasks.length}개` : '이 화면에서 확인된 긴급 항목이 없습니다'}</h3>
                      <p>{tasks.length ? '위험도가 높은 순서로 확인하세요' : '게이트웨이와 최근 감사 체인이 정상입니다'}</p>
                    </div>
                  </div>
                  {tasks.length ? (
                    <ul className="admin-tasks">{tasks.map((task) => <TaskRow key={task.title} {...task} />)}</ul>
                  ) : (
                    <p className="admin-empty">이 화면은 마지막 조회 기준이며, 자동 경보나 전체 서비스·인증·알림 상태를 보증하지 않습니다.</p>
                  )}
                  <a href="#incident-response" className="admin-button admin-button--primary mt-4 w-full justify-center">사고 대응 열기</a>
                </section>
              )}
              guide={(
                <details className="admin-card mt-4">
                <summary className="cursor-pointer"><span role="heading" aria-level={2} id="response-guide-title" className="font-bold">문제가 생겼을 때 바로 할 일</span><span className="ml-3 text-[13px] text-muted">대응 절차 펼치기</span></summary>
                <ol className="mt-3 list-decimal space-y-2 pl-5 text-[14px] leading-6 text-muted">
                  <li>고객 신고·접근 거부: 내부 사건번호와 정확한 사업자번호를 확인하고 아래에서 회사 또는 해당 계정을 중지합니다. 복구는 본인 확인과 위협 차단 후 따로 진행합니다.</li>
                  <li>게이트웨이·DB 장애: 이 계정은 인프라 권한을 갖지 않습니다. 배포 운영자가 런타임 로그·DB 연결을 확인하고 검증된 배포로 복구해야 합니다. 고객에게는 위의 서비스 공지로 점검·장애를 알립니다.</li>
                  <li>감사 체인 이상: 변경을 서두르지 말고 독립 감사 사본을 보존한 뒤 운영 담당자와 원인·영향 범위를 확인합니다.</li>
                </ol>
                <p className="mt-3 text-[13px] leading-5 text-muted">수치는 화면을 연 시점의 조회 결과입니다. 자동 사고 탐지·알림과 기기에 이미 저장된 자료의 회수는 제공하지 않습니다.</p>
              </details>
              )}
            />

            <MemberDirectory totalUsers={view?.totals.users ?? null} />

            {consoleData.migrationReady ? (
              <PlatformIncidentControls
                activeIncidents={activeIncidentsResult?.ok ? activeIncidentsResult.data : null}
                activeIncidentCount={overview.activeCompanyHoldCount}
                sessionResponseReady={consoleData.sessionResponseReady}
              />
            ) : (
              <section id="incident-response" className="mt-10" aria-label="사고 대응">
                <Alert tone="warn" title="사고 대응 DB 업데이트가 필요합니다">
                  0055와 0056 마이그레이션을 모두 적용하기 전에는 고객 계정 조회·중지·복구를 열지 않습니다. 현재 보안 요약과 관리자 목록만 확인할 수 있습니다.
                </Alert>
              </section>
            )}

            {consoleData.migrationReady && liveReady ? <LockdownControls lockdown={view?.lockdown ?? null} /> : null}

            <section id="service-health" className="mt-10" aria-labelledby="service-health-title">
              <div className="admin-section-head">
                <div>
                  <h2 id="service-health-title">보안 경계 상태</h2>
                  <p>마지막 확인 {formatDateTime(consoleData.serviceHealth.checkedAt)} · 비밀값은 표시하지 않습니다</p>
                </div>
              </div>
              <div className="admin-health">
                {[
                  [
                    '데이터베이스 권한 경계',
                    consoleData.migrationReady ? consoleData.serviceHealth.database : 'unavailable',
                    consoleData.migrationReady
                      ? `사고 대응·호출 제한 적용됨 · ${liveReady ? '사용 현황·실시간·전체 중지 0066 적용됨' : view ? '실시간·전체 중지 0066 적용 필요' : '사용 현황 0065 적용 필요'}`
                      : consoleData.incidentResponseReady
                        ? '0055 적용됨 · 호출 제한과 응답 상한을 위해 0056 적용 필요'
                        : '사고 대응을 위해 0055와 0056 적용 필요',
                  ],
                  ['Go 보안 게이트웨이', consoleData.serviceHealth.gateway, '고객 업무 요청 검증 경로'],
                  ['국세청 사업자 진위확인', consoleData.serviceHealth.nationalTaxService, '인증키와 서명 비밀 설정 여부 · 실제 결과는 사업자 인증 카드에서 확인'],
                  ['공개 서비스 주소', consoleData.serviceHealth.publicSiteOrigin, '비밀번호 재설정·인증 링크 기준 주소'],
                ].map(([label, state, detail]) => (
                  <div key={label} className="admin-health-row">
                    <span className="admin-health-dot" data-state={state} aria-hidden="true" />
                    <div className="min-w-0 flex-1"><p className="font-semibold">{label}</p><p className="mt-0.5 text-[13px] text-muted">{detail}</p></div>
                    <ServiceStatus state={state as ServiceState} />
                  </div>
                ))}
              </div>
            </section>

            <section id="security-health" className="mt-10" aria-labelledby="security-health-title">
              <div className="admin-section-head"><div><h2 id="security-health-title">보안 상태</h2><p>감사 체인 점검 결과 · 운영자 조치는 개요의 &lsquo;최근 운영자 조치&rsquo;에서 봅니다</p></div></div>
              <div className="grid gap-4 lg:grid-cols-2">
                <div className="admin-card">
                  <div className="flex items-center justify-between gap-3">
                    <p className="font-bold">감사 체인</p>
                    <Badge tone={overview.securityChainRecentHealthy ? 'ok' : 'danger'}>
                      {overview.securityChainRecentHealthy ? '최근 기록 정상' : '확인 필요'}
                    </Badge>
                  </div>
                  <p className="mt-3 text-[14px] leading-6 text-muted">
                    최근 {overview.securityChainCheckedCount.toLocaleString('ko-KR')}건의 이전 해시 연결과 본문 해시를 다시 계산했습니다.
                  </p>
                </div>
                <div className="admin-card">
                  <div className="flex items-center justify-between gap-3">
                    <p className="font-bold">최근 기록 시각</p>
                    <Badge tone="neutral">읽기도 기록됨</Badge>
                  </div>
                  <p className="tnum mt-3 text-[18px] font-bold">
                    {overview.lastSecurityEventAt ? formatDateTime(overview.lastSecurityEventAt) : '아직 기록 없음'}
                  </p>
                </div>
              </div>
            </section>

            <section id="administrators" className="mt-10" aria-labelledby="administrators-title">
              <div className="admin-section-head">
                <div>
                  <h2 id="administrators-title">플랫폼 관리자</h2>
                  <p className="max-w-3xl">고객사 계정과 분리된 운영자만 표시합니다. 신규 관리자 초대는 서비스 역할 키를 브라우저에 두지 않기 위해 운영 CLI(<code className="mono">npm run admin:bootstrap</code>)에서만 진행합니다.</p>
                </div>
                <Badge tone="neutral">{`활성 ${overview.platformAdminCount.toLocaleString('ko-KR')}명`}</Badge>
              </div>
              <ul className="admin-card admin-people" aria-label="플랫폼 관리자 목록">
                {consoleData.administrators.length ? consoleData.administrators.map((administrator) => (
                  <li key={administrator.userId}>
                    <span className="admin-avatar admin-avatar--lg" aria-hidden="true">{administrator.displayName.slice(0, 1)}</span>
                    <div className="min-w-0"><p className="font-bold">{administrator.displayName}</p><p className="mt-0.5 break-all text-[13px] text-muted">{administrator.email}</p></div>
                    <div className="flex flex-wrap gap-2">
                      <Badge tone={administrator.emailConfirmed ? 'ok' : 'warn'}>{administrator.emailConfirmed ? '이메일 확인' : '초대 대기'}</Badge>
                      <Badge tone={administrator.active ? 'ok' : 'danger'}>{administrator.active ? '접근 허용' : '접근 중지'}</Badge>
                    </div>
                    <div className="min-w-0 admin-people-control">{consoleData.migrationReady ? <AdministratorAccessControl administrator={administrator} currentUserId={platformAdmin.userId} /> : <span className="text-[13px] text-muted">DB 업데이트 후 사용</span>}</div>
                  </li>
                )) : <li className="text-[15px] text-muted">운영 콘솔 DB 업데이트 후 관리자 목록이 표시됩니다.</li>}
              </ul>
            </section>

            <section className="admin-card mt-10">
              <h2 className="font-bold">관리자 접근 경계</h2>
              <div className="mt-4 grid gap-3 text-[14px] leading-6 text-muted sm:grid-cols-2">
                <p>회원 목록은 가린 값만 보이고, 원문은 사유와 문의·사건번호를 남긴 한 명씩만 열립니다(운영자당 24시간 50명). 장부·품목·단가는 조회하지 않습니다.</p>
                <p>사용 현황은 날짜별 건수만 집계하며 회사·사용자를 식별할 수 있는 값은 보내지 않습니다.</p>
                <p>사고 대응 시 정확히 지정한 한 회사의 식별정보와 계정 상태만 사건번호와 함께 조회합니다.</p>
                <p>원본 파일·암구문·복호화 키는 플랫폼에 존재하지 않습니다.</p>
                <p>금융기관 계정·수신함·API 연결은 제품 범위에서 제외되어 있습니다.</p>
                <p>조회·접근 중지·복구·공지 작업은 변경할 수 없는 감사 체인에 남습니다.</p>
              </div>
            </section>
          </>
        ) : null}
        <footer className="mt-10 border-t border-line pt-4"><AppearanceSetting /></footer>
      </main>
    </div>
  );
}
