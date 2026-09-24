import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getSessionProfile, signOut } from '@/app/actions/auth';
import {
  getPlatformAdminConsole,
  getPlatformActiveIncidents,
  type PlatformServiceHealth,
} from '@/app/actions/platform-admin';
import {
  Alert,
  Badge,
  PageHeader,
  formatDateTime,
} from '@/components/ui';
import { AppearanceSetting } from '@/components/appearance-setting';
import { AdministratorAccessControl } from './admin-controls';
import { PlatformIncidentControls } from './incident-controls';
import { AdminSectionNav } from './section-nav';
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
    <li className="flex flex-col gap-3 border-t border-line py-4 first:border-t-0 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 gap-3">
        <span
          className={`mt-2 size-2 shrink-0 rounded-full ${tone === 'danger' ? 'bg-danger' : 'bg-warn'}`}
          aria-hidden
        />
        <div>
          <p className="font-bold">{title}</p>
          <p className="mt-1 text-[13px] leading-5 text-muted">{detail}</p>
        </div>
      </div>
      <a href={href} className="inline-flex min-h-11 shrink-0 items-center text-[13px] font-semibold text-accent hover:underline">
        확인하기
      </a>
    </li>
  );
}

export default async function PlatformAdminPage() {
  // Do not invoke the privileged, audited console RPC for anonymous users or
  // customer accounts that will be redirected away from this route.
  const session = await getSessionProfile();
  if (!session.authenticated) redirect('/login');
  if (session.requiresReauthentication) redirect('/session-recovery');
  if (session.requiresMfa) redirect('/mfa');
  if (!session.platformAdmin) redirect('/');
  const platformAdmin = session.platformAdmin;
  const [consoleResult, incidentsResult] = await Promise.all([
    getPlatformAdminConsole(), getPlatformActiveIncidents(),
  ]);

  const consoleData = consoleResult.ok ? consoleResult.data : null;
  const activeIncidentsResult = consoleData?.migrationReady
    ? incidentsResult
    : null;
  const overview = consoleData?.overview;
  const migrationDetail = consoleData?.incidentResponseReady
    ? '0056 마이그레이션을 적용하면 속도 제한이 포함된 사고 대응 권한과 감사기록을 사용할 수 있습니다.'
    : '0055와 0056 마이그레이션을 적용하면 사고 대응 권한, 속도 제한, 감사기록을 사용할 수 있습니다.';

  const tasks = overview && consoleData ? [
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
  ].filter((task): task is NonNullable<typeof task> => task !== null) : [];

  return (
    <main id="admin-content" className="platform-admin mx-auto min-h-dvh w-full max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
      <SessionGuard />
      <div className="mb-7 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-line pb-5">
        <div className="flex min-h-11 items-center gap-4" aria-label={`${BRAND.name} 플랫폼 관리`}>
          <span className="text-[24px] font-bold tracking-[-0.06em]">{BRAND.name}</span>
          <span className="h-4 w-px bg-line-strong" aria-hidden />
          <span className="text-[14px] font-semibold text-muted">플랫폼 관리</span>
        </div>
        <div className="admin-header-actions flex items-center gap-2">
          <Link href="/trust" className="inline-flex min-h-11 items-center whitespace-nowrap rounded-lg px-3 text-[13px] font-semibold text-muted hover:bg-surface">
            신뢰센터
          </Link>
          <form action={signOut}>
            <button type="submit" className="min-h-11 whitespace-nowrap rounded-lg border border-line bg-surface px-3 text-[13px] font-semibold hover:bg-background">
              로그아웃
            </button>
          </form>
        </div>
      </div>

      <PageHeader
        title={`${platformAdmin.displayName} 보안 관리자님`}
        description="평상시에는 보안 상태만 관리하고, 사고가 발생하면 정확히 지정한 회사의 접근만 중지·복구합니다. 고객 업무자료는 열람할 수 없습니다."
        actions={<Badge tone={session.mfaBypassedForTest ? 'warn' : 'ok'}>{session.mfaBypassedForTest ? '테스트 서버 · 추가 인증 생략' : 'MFA 확인됨'}</Badge>}
      />

      {consoleData && overview ? <AdminSectionNav /> : null}

      {!consoleResult.ok ? (
        <Alert tone="danger" title="운영 현황을 불러오지 못했습니다">{consoleResult.error.message}</Alert>
      ) : consoleData && overview ? (
        <>
          <section className="overflow-hidden rounded-2xl bg-inverse text-inverse-foreground shadow-[var(--shadow-card)]" aria-labelledby="attention-title">
            <div className="grid gap-6 px-6 py-6 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end sm:px-8 sm:py-7">
              <div>
                <h2 id="attention-title" className="text-[22px] font-bold tracking-[-0.025em] sm:text-[26px]">
                  {tasks.length ? `지금 확인할 일 ${tasks.length}개` : '이 화면에서 확인된 긴급 항목이 없습니다'}
                </h2>
                <p className="mt-2 max-w-2xl text-[14px] leading-6 text-inverse-muted">
                  고객 원문·장부·금액·복호화 키는 볼 수 없습니다. 회사 식별과 계정 제어는 사건번호가 있는 사고 대응에만 열립니다.
                </p>
              </div>
              <div className="sm:text-right">
                <p className="tnum text-[38px] font-bold leading-none tracking-[-0.04em]">0</p>
                <p className="mt-1 text-[12px] font-semibold text-inverse-muted">접근 가능한 고객 업무자료</p>
              </div>
            </div>
            {tasks.length ? (
              <ul className="bg-surface px-6 py-5 text-foreground sm:px-8">
                {tasks.map((task) => <TaskRow key={task.title} {...task} />)}
              </ul>
            ) : (
              <div className="bg-surface px-6 py-5 text-[14px] text-muted sm:px-8">
                마지막 조회 기준 게이트웨이와 최근 감사 체인이 정상입니다. 이 화면은 자동 경보나 전체 서비스·인증·알림 상태를 보증하지 않습니다.
              </div>
            )}
          </section>

          <details className="mt-6 rounded-[18px] border border-line bg-surface px-5 py-5">
            <summary className="cursor-pointer"><span role="heading" aria-level={2} id="response-guide-title" className="font-bold">문제가 생겼을 때 바로 할 일</span><span className="ml-3 text-[12px] text-muted">대응 절차 펼치기</span></summary>
            <ol className="mt-3 list-decimal space-y-2 pl-5 text-[13px] leading-6 text-muted">
              <li>고객 신고·접근 거부: 내부 사건번호와 정확한 사업자번호를 확인하고 아래에서 회사 또는 해당 계정을 중지합니다. 복구는 본인 확인과 위협 차단 후 따로 진행합니다.</li>
              <li>게이트웨이·DB 장애: 이 계정은 인프라 권한을 갖지 않습니다. 배포 운영자가 런타임 로그·DB 연결을 확인하고 검증된 배포로 복구해야 합니다.</li>
              <li>감사 체인 이상: 변경을 서두르지 말고 독립 감사 사본을 보존한 뒤 운영 담당자와 원인·영향 범위를 확인합니다.</li>
            </ol>
            <p className="mt-3 text-[12px] leading-5 text-muted">수치는 화면을 연 시점의 조회 결과입니다. 자동 사고 탐지·알림과 기기에 이미 저장된 자료의 회수는 제공하지 않습니다.</p>
          </details>

          <section className="mt-6 overflow-hidden rounded-[20px] border border-line bg-surface" aria-label="보안 요약">
            <div className="grid grid-cols-2 lg:grid-cols-4">
              {[
                ['24시간 보안 기록', `${overview.securityEventCount24h.toLocaleString('ko-KR')}건`, '읽기·변경·거부를 감사 체인에 기록'],
                ['접근 거부', `${overview.deniedSecurityEventCount24h.toLocaleString('ko-KR')}건`, '최근 24시간 차단된 요청'],
                ['요청 제한', `${overview.rateLimitedSecurityEventCount24h.toLocaleString('ko-KR')}건`, '최근 24시간 과도한 요청 차단'],
                ['회사 접근 중지', `${overview.activeCompanyHoldCount.toLocaleString('ko-KR')}곳`, '현재 긴급 통제가 유지되는 회사'],
              ].map(([label, value, hint], index) => (
                <div key={label} className={`px-5 py-5 ${index % 2 ? 'border-l' : ''} ${index >= 2 ? 'border-t lg:border-t-0' : ''} border-line lg:border-l lg:first:border-l-0`}>
                  <p className="text-[13px] font-semibold text-muted">{label}</p>
                  <p className="tnum mt-1 text-[25px] font-bold tracking-[-0.025em]">{value}</p>
                  <p className="mt-1 text-[12px] leading-5 text-muted">{hint}</p>
                </div>
              ))}
            </div>
          </section>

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

          <section id="service-health" className="mt-10" aria-labelledby="service-health-title">
            <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 id="service-health-title" className="text-[20px] font-bold tracking-[-0.02em]">보안 경계 상태</h2>
                <p className="mt-1 text-[13px] text-muted">마지막 확인 {formatDateTime(consoleData.serviceHealth.checkedAt)}</p>
              </div>
              <span className="text-[12px] text-muted">비밀값은 표시하지 않습니다</span>
            </div>
            <div className="divide-y divide-line overflow-hidden rounded-[18px] border border-line bg-surface">
              {[
                [
                  '데이터베이스 권한 경계',
                  consoleData.migrationReady ? consoleData.serviceHealth.database : 'unavailable',
                  consoleData.migrationReady
                    ? '은행 연결 종료 0054 · 사고 대응·호출 제한 0055~0056 적용됨'
                    : consoleData.incidentResponseReady
                      ? '0055 적용됨 · 호출 제한과 응답 상한을 위해 0056 적용 필요'
                      : '사고 대응을 위해 0055와 0056 적용 필요',
                ],
                ['Go 보안 게이트웨이', consoleData.serviceHealth.gateway, '고객 업무 요청 검증 경로'],
                ['국세청 사업자 진위확인', consoleData.serviceHealth.nationalTaxService, '인증키와 서명 비밀 설정 여부 · 실제 결과는 기업 인증 기록에서 확인'],
                ['공개 서비스 주소', consoleData.serviceHealth.publicSiteOrigin, '비밀번호 재설정·인증 링크 기준 주소'],
              ].map(([label, state, detail]) => (
                <div key={label} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                  <div><p className="font-semibold">{label}</p><p className="mt-0.5 text-[12px] text-muted">{detail}</p></div>
                  <ServiceStatus state={state as ServiceState} />
                </div>
              ))}
            </div>
          </section>

          <section id="security-health" className="mt-10" aria-labelledby="security-health-title">
            <h2 id="security-health-title" className="text-[20px] font-bold tracking-[-0.02em]">보안 상태</h2>
            <div className="mt-4 grid gap-4 lg:grid-cols-2">
              <div className="rounded-[18px] border border-line bg-surface px-5 py-5">
                <div className="flex items-center justify-between gap-3">
                  <p className="font-bold">감사 체인</p>
                  <Badge tone={overview.securityChainRecentHealthy ? 'ok' : 'danger'}>
                    {overview.securityChainRecentHealthy ? '최근 기록 정상' : '확인 필요'}
                  </Badge>
                </div>
                <p className="mt-3 text-[13px] leading-6 text-muted">
                  최근 {overview.securityChainCheckedCount.toLocaleString('ko-KR')}건의 이전 해시 연결과 본문 해시를 다시 계산했습니다.
                </p>
              </div>
              <div className="rounded-[18px] border border-line bg-surface px-5 py-5">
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
            <div className="mb-4">
              <h2 id="administrators-title" className="text-[20px] font-bold tracking-[-0.02em]">플랫폼 관리자</h2>
              <p className="mt-1 max-w-3xl text-[13px] leading-5 text-muted">
                고객사 계정과 분리된 운영자만 표시합니다. 신규 관리자 초대는 서비스 역할 키를 브라우저에 두지 않기 위해 운영 CLI에서만 진행합니다.
              </p>
            </div>
            <ul className="divide-y divide-line rounded-2xl border border-line bg-surface" aria-label="플랫폼 관리자 목록">
              {consoleData.administrators.length ? consoleData.administrators.map((administrator) => (
                <li key={administrator.userId} className="grid min-w-0 gap-4 px-5 py-5 sm:grid-cols-[minmax(0,1fr)_auto] lg:grid-cols-[minmax(0,1fr)_auto_minmax(210px,1fr)] lg:items-start">
                  <div className="min-w-0"><p className="font-bold">{administrator.displayName}</p><p className="mt-1 break-all text-[13px] text-muted">{administrator.email}</p></div>
                  <div className="flex flex-wrap gap-2">
                    <Badge tone={administrator.emailConfirmed ? 'ok' : 'warn'}>{administrator.emailConfirmed ? '이메일 확인' : '초대 대기'}</Badge>
                    <Badge tone={administrator.active ? 'ok' : 'danger'}>{administrator.active ? '접근 허용' : '접근 중지'}</Badge>
                  </div>
                  <div className="min-w-0 sm:col-span-2 lg:col-span-1 lg:justify-self-end">{consoleData.migrationReady ? <AdministratorAccessControl administrator={administrator} currentUserId={platformAdmin.userId} /> : <span className="text-[12px] text-muted">DB 업데이트 후 사용</span>}</div>
                </li>
              )) : <li className="px-5 py-8 text-[14px] text-muted">운영 콘솔 DB 업데이트 후 관리자 목록이 표시됩니다.</li>}
            </ul>
          </section>

          <section className="mt-10 rounded-[18px] border border-line bg-surface px-5 py-5">
            <h2 className="font-bold">관리자 접근 경계</h2>
            <div className="mt-4 grid gap-3 text-[13px] leading-6 text-muted sm:grid-cols-2">
              <p>일반 고객 회사명·직원 이메일·장부·품목·단가를 조회하지 않습니다.</p>
              <p>사고 대응 시 정확히 지정한 한 회사의 식별정보와 계정 상태만 사건번호와 함께 조회합니다.</p>
              <p>원본 파일·암구문·복호화 키는 플랫폼에 존재하지 않습니다.</p>
              <p>금융기관 계정·수신함·API 연결은 제품 범위에서 제외되어 있습니다.</p>
              <p>조회·접근 중지·복구 작업은 변경할 수 없는 감사 체인에 남습니다.</p>
            </div>
          </section>
        </>
      ) : null}
      <footer className="mt-10 border-t border-line pt-4"><AppearanceSetting /></footer>
    </main>
  );
}
