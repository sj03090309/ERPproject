import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getSessionProfile, signOut } from '@/app/actions/auth';
import {
  getPlatformAdminConsole,
  type PlatformServiceHealth,
} from '@/app/actions/platform-admin';
import {
  Alert,
  Badge,
  EmptyRow,
  PageHeader,
  Table,
  formatBusinessNumber,
  formatDateTime,
} from '@/components/ui';
import { AdministratorAccessControl, InstitutionReviewControl } from './admin-controls';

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
      <a href={href} className="shrink-0 text-[13px] font-semibold text-accent hover:underline">
        확인하기
      </a>
    </li>
  );
}

export default async function PlatformAdminPage() {
  const [session, consoleResult] = await Promise.all([
    getSessionProfile(),
    getPlatformAdminConsole(),
  ]);
  if (!session.authenticated) redirect('/login');
  if (session.requiresReauthentication) redirect('/session-recovery');
  if (session.requiresMfa) redirect('/mfa');
  if (!session.platformAdmin) redirect('/');
  const platformAdmin = session.platformAdmin;

  const consoleData = consoleResult.ok ? consoleResult.data : null;
  const overview = consoleData?.overview;
  const notificationProblemCount = overview
    ? overview.failedNotificationCount24h
      + overview.unknownNotificationCount24h
      + overview.stalledNotificationCount
    : 0;

  const tasks = overview && consoleData ? [
    !consoleData.migrationReady ? {
      title: '운영 콘솔 DB 업데이트가 필요합니다',
      detail: '0052 마이그레이션을 적용하면 심사·알림·관리자 기능이 활성화됩니다.',
      href: '#service-health', tone: 'danger' as const,
    } : null,
    overview.pendingInstitutionCount > 0 ? {
      title: `금융기관 ${overview.pendingInstitutionCount}곳의 심사가 대기 중입니다`,
      detail: '법인 실체와 담당자 권한을 별도 자료로 확인한 뒤 승인하세요.',
      href: '#institution-reviews', tone: 'warn' as const,
    } : null,
    notificationProblemCount > 0 ? {
      title: `알림 ${notificationProblemCount}건의 결과를 확인해야 합니다`,
      detail: '수신 주소는 표시하지 않고 실패·결과 불명·장기 대기 건수만 집계했습니다.',
      href: '#service-health', tone: 'danger' as const,
    } : null,
    !overview.notificationConfigured ? {
      title: '업무 알림 메일이 설정되지 않았습니다',
      detail: '초대와 확인 요청은 생성되지만 상대방에게 업무 알림이 전달되지 않습니다.',
      href: '#service-health', tone: 'warn' as const,
    } : null,
    !overview.securityChainRecentHealthy ? {
      title: '최근 감사 체인의 무결성을 확인할 수 없습니다',
      detail: `최근 ${overview.securityChainCheckedCount.toLocaleString('ko-KR')}건을 기준으로 점검했습니다.`,
      href: '#security-health', tone: 'danger' as const,
    } : null,
    consoleData.serviceHealth.gateway !== 'ok' ? {
      title: 'Go 보안 게이트웨이가 응답하지 않습니다',
      detail: '고객 업무 요청이 실패할 수 있으므로 내부 게이트웨이 상태를 확인하세요.',
      href: '#service-health', tone: 'danger' as const,
    } : null,
  ].filter((task): task is NonNullable<typeof task> => task !== null) : [];

  return (
    <main className="mx-auto min-h-screen w-full max-w-7xl px-4 py-7 sm:px-6 sm:py-10">
      <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-[14px] bg-foreground text-[15px] font-bold text-surface" aria-hidden>
            운
          </span>
          <div>
            <p className="text-[13px] font-semibold text-muted">플랫폼 운영</p>
            <p className="font-bold">매출채권 증빙</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/trust" className="rounded-xl px-3 py-2 text-[13px] font-semibold text-muted hover:bg-surface">
            신뢰센터
          </Link>
          <form action={signOut}>
            <button type="submit" className="rounded-xl border border-line bg-surface px-4 py-2 text-[13px] font-semibold hover:bg-background">
              로그아웃
            </button>
          </form>
        </div>
      </div>

      <PageHeader
        title={`${platformAdmin.displayName} 관리자님`}
        description="고객 업무자료에는 들어가지 않고, 서비스 장애와 승인 대기 업무만 처리합니다."
        actions={<Badge tone="ok">MFA 확인됨</Badge>}
      />

      {!consoleResult.ok ? (
        <Alert tone="danger" title="운영 현황을 불러오지 못했습니다">{consoleResult.error.message}</Alert>
      ) : consoleData && overview ? (
        <>
          <section className="overflow-hidden rounded-[22px] bg-foreground text-surface" aria-labelledby="attention-title">
            <div className="grid gap-6 px-6 py-6 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end sm:px-8 sm:py-7">
              <div>
                <h2 id="attention-title" className="text-[22px] font-bold tracking-[-0.025em] sm:text-[26px]">
                  {tasks.length ? `지금 확인할 일 ${tasks.length}개` : '지금 확인할 일이 없습니다'}
                </h2>
                <p className="mt-2 max-w-2xl text-[14px] leading-6 text-white/65">
                  고객 원문·장부·복호화 키는 볼 수 없습니다. 금융기관 법인정보는 신원 심사 목적으로만 제한해 표시합니다.
                </p>
              </div>
              <div className="sm:text-right">
                <p className="tnum text-[38px] font-bold leading-none tracking-[-0.04em]">0</p>
                <p className="mt-1 text-[12px] font-semibold text-white/60">접근 가능한 고객 업무자료</p>
              </div>
            </div>
            {tasks.length ? (
              <ul className="bg-surface px-6 py-5 text-foreground sm:px-8">
                {tasks.map((task) => <TaskRow key={task.title} {...task} />)}
              </ul>
            ) : (
              <div className="bg-surface px-6 py-5 text-[14px] text-muted sm:px-8">
                승인 대기, 알림 실패, 보안 이상이 감지되지 않았습니다.
              </div>
            )}
          </section>

          <section className="mt-6 overflow-hidden rounded-[20px] border border-line bg-surface" aria-label="운영 요약">
            <div className="grid grid-cols-2 lg:grid-cols-4">
              {[
                ['가입 기업', `${overview.companyCount.toLocaleString('ko-KR')}곳`, `최근 30일 +${overview.newCompanyCount30d.toLocaleString('ko-KR')}`],
                ['활성 사용자', `${overview.activeUserCount.toLocaleString('ko-KR')}명`, '개별 사용자 정보는 비공개'],
                ['승인 금융기관', `${overview.approvedInstitutionCount.toLocaleString('ko-KR')}곳`, `심사 대기 ${overview.pendingInstitutionCount.toLocaleString('ko-KR')}곳`],
                ['24시간 보안 기록', `${overview.securityEventCount24h.toLocaleString('ko-KR')}건`, `거부 ${overview.deniedSecurityEventCount24h.toLocaleString('ko-KR')} · 제한 ${overview.rateLimitedSecurityEventCount24h.toLocaleString('ko-KR')}`],
              ].map(([label, value, hint], index) => (
                <div key={label} className={`px-5 py-5 ${index % 2 ? 'border-l' : ''} ${index >= 2 ? 'border-t lg:border-t-0' : ''} border-line lg:border-l lg:first:border-l-0`}>
                  <p className="text-[13px] font-semibold text-muted">{label}</p>
                  <p className="tnum mt-1 text-[25px] font-bold tracking-[-0.025em]">{value}</p>
                  <p className="mt-1 text-[12px] leading-5 text-muted">{hint}</p>
                </div>
              ))}
            </div>
          </section>

          <section id="service-health" className="mt-10 scroll-mt-6" aria-labelledby="service-health-title">
            <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 id="service-health-title" className="text-[20px] font-bold tracking-[-0.02em]">서비스 상태</h2>
                <p className="mt-1 text-[13px] text-muted">마지막 확인 {formatDateTime(consoleData.serviceHealth.checkedAt)}</p>
              </div>
              <span className="text-[12px] text-muted">비밀값은 표시하지 않습니다</span>
            </div>
            <div className="divide-y divide-line overflow-hidden rounded-[18px] border border-line bg-surface">
              {[
                ['데이터베이스 권한 경계', consoleData.migrationReady ? consoleData.serviceHealth.database : 'unavailable', consoleData.migrationReady ? '운영 콘솔 0052 적용됨' : '0052 적용 필요'],
                ['Go 보안 게이트웨이', consoleData.serviceHealth.gateway, '고객 업무 요청 검증 경로'],
                ['국세청 사업자 진위확인', consoleData.serviceHealth.nationalTaxService, '인증키와 서명 비밀 설정 여부 · 실제 결과는 기업 인증 기록에서 확인'],
                ['업무 알림 메일', overview.notificationConfigured ? (notificationProblemCount ? 'unavailable' : 'ok') : 'not_configured', overview.lastNotificationSentAt ? `마지막 성공 ${formatDateTime(overview.lastNotificationSentAt)}` : '성공 기록 없음'],
                ['공개 서비스 주소', consoleData.serviceHealth.publicSiteOrigin, '비밀번호 재설정·인증 링크 기준 주소'],
              ].map(([label, state, detail]) => (
                <div key={label} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                  <div><p className="font-semibold">{label}</p><p className="mt-0.5 text-[12px] text-muted">{detail}</p></div>
                  <ServiceStatus state={state as ServiceState} />
                </div>
              ))}
            </div>
          </section>

          <section id="security-health" className="mt-10 scroll-mt-6" aria-labelledby="security-health-title">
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

          <section id="institution-reviews" className="mt-10 scroll-mt-6" aria-labelledby="institution-reviews-title">
            <div className="mb-4">
              <h2 id="institution-reviews-title" className="text-[20px] font-bold tracking-[-0.02em]">금융기관 심사</h2>
              <p className="mt-1 max-w-3xl text-[13px] leading-5 text-muted">
                금융기관으로 신청한 법인의 식별정보만 표시합니다. 승인 전에는 어떤 고객 자료도 열람할 수 없습니다.
              </p>
            </div>
            <Table head={<><th>법인</th><th>국세청 확인</th><th>심사 상태</th><th>처리</th></>}>
              {consoleData.institutions.length ? consoleData.institutions.map((institution) => (
                <tr key={institution.companyId}>
                  <td>
                    <p className="font-bold">{institution.legalName}</p>
                    <p className="mono mt-1 text-[12px] text-muted">{formatBusinessNumber(institution.businessRegistrationNumber)}</p>
                  </td>
                  <td className="text-[13px]">{institution.businessVerifiedAt ? formatDateTime(institution.businessVerifiedAt) : <Badge tone="danger">미완료</Badge>}</td>
                  <td>
                    <Badge tone={institution.approved ? 'ok' : 'warn'}>{institution.approved ? '승인됨' : '심사 대기'}</Badge>
                    {institution.reviewReference ? <p className="mt-1 text-[12px] text-muted">{institution.reviewReference}</p> : null}
                  </td>
                  <td>{consoleData.migrationReady ? <InstitutionReviewControl institution={institution} /> : <span className="text-[12px] text-muted">DB 업데이트 후 사용</span>}</td>
                </tr>
              )) : <EmptyRow colSpan={4}>금융기관 신청이 없습니다.</EmptyRow>}
            </Table>
          </section>

          <section id="administrators" className="mt-10 scroll-mt-6" aria-labelledby="administrators-title">
            <div className="mb-4">
              <h2 id="administrators-title" className="text-[20px] font-bold tracking-[-0.02em]">플랫폼 관리자</h2>
              <p className="mt-1 max-w-3xl text-[13px] leading-5 text-muted">
                고객사 계정과 분리된 운영자만 표시합니다. 신규 관리자 초대는 서비스 역할 키를 브라우저에 두지 않기 위해 운영 CLI에서만 진행합니다.
              </p>
            </div>
            <Table head={<><th>관리자</th><th>인증</th><th>접근 상태</th><th>처리</th></>}>
              {consoleData.administrators.length ? consoleData.administrators.map((administrator) => (
                <tr key={administrator.userId}>
                  <td><p className="font-bold">{administrator.displayName}</p><p className="mt-1 text-[12px] text-muted">{administrator.email}</p></td>
                  <td><Badge tone={administrator.emailConfirmed ? 'ok' : 'warn'}>{administrator.emailConfirmed ? '이메일 확인' : '초대 대기'}</Badge></td>
                  <td><Badge tone={administrator.active ? 'ok' : 'danger'}>{administrator.active ? '접근 허용' : '접근 중지'}</Badge></td>
                  <td>{consoleData.migrationReady ? <AdministratorAccessControl administrator={administrator} currentUserId={platformAdmin.userId} /> : <span className="text-[12px] text-muted">DB 업데이트 후 사용</span>}</td>
                </tr>
              )) : <EmptyRow colSpan={4}>운영 콘솔 DB 업데이트 후 관리자 목록이 표시됩니다.</EmptyRow>}
            </Table>
          </section>

          <section className="mt-10 rounded-[18px] border border-line bg-surface px-5 py-5">
            <h2 className="font-bold">관리자 접근 경계</h2>
            <div className="mt-4 grid gap-3 text-[13px] leading-6 text-muted sm:grid-cols-2">
              <p>고객 회사명·직원 이메일·장부·품목·단가를 조회하지 않습니다.</p>
              <p>원본 파일·암구문·복호화 키는 플랫폼에 존재하지 않습니다.</p>
              <p>금융기관 법인정보는 승인 심사 목적에만 사용합니다.</p>
              <p>현황 조회와 모든 승인·중지 작업은 감사 체인에 남습니다.</p>
            </div>
          </section>
        </>
      ) : null}
    </main>
  );
}
