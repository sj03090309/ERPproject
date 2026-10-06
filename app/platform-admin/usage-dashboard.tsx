import type { ReactNode } from 'react';
import type { PlatformAdminAction, PlatformAdminDashboard } from '@/app/actions/platform-admin';
import { formatDateTime } from '@/components/ui';

type Day = PlatformAdminDashboard['daily'][number];

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
const number = (value: number) => value.toLocaleString('ko-KR');

function dayParts(day: string) {
  const [year, month, date] = day.split('-').map(Number);
  return { month, date, weekday: WEEKDAYS[new Date(Date.UTC(year, month - 1, date)).getUTCDay()] };
}

export function dayLabel(day: string): string {
  const { month, date, weekday } = dayParts(day);
  return `${month}월 ${date}일 (${weekday})`;
}

export function sum(days: Day[], key: Exclude<keyof Day, 'day'>): number {
  return days.reduce((total, day) => total + day[key], 0);
}

/** 깔끔한 눈금: 최댓값을 1·2·4·10 단위로 올려 가운데 눈금도 정수가 되게 한다(최소 2). */
function niceMax(value: number): number {
  if (value <= 2) return 2;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 2, 4, 10]) if (step * magnitude >= value) return Math.max(2, step * magnitude);
  return 10 * magnitude;
}

export function ArrowLink({ href, label, inverse = false }: { href: string; label: string; inverse?: boolean }) {
  return (
    <a href={href} aria-label={label} className={`admin-arrow ${inverse ? 'admin-arrow--inverse' : ''}`}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 17 17 7M8 7h9v9" /></svg>
    </a>
  );
}

export function StatCard({ label, value, unit, detail, href, featured = false }: {
  label: string; value: number; unit: string; detail: ReactNode; href: string; featured?: boolean;
}) {
  return (
    <div className={`admin-stat ${featured ? 'admin-stat--featured' : ''}`}>
      <div className="flex items-start justify-between gap-3">
        <p className="admin-stat-label">{label}</p>
        <ArrowLink href={href} label={`${label} 자세히`} inverse={featured} />
      </div>
      <p className="admin-stat-value">{number(value)}<span>{unit}</span></p>
      <p className="admin-stat-detail">{detail}</p>
    </div>
  );
}

export function compare(today: number, yesterday: number, unit: string): string {
  if (today === yesterday) return '어제와 같아요';
  return `어제보다 ${number(Math.abs(today - yesterday))}${unit} ${today > yesterday ? '많아요' : '적어요'}`;
}

/** 최근 7일 하루 방문자. 빗금 막대는 칸(최댓값)이고, 채운 막대가 실제 값이다. 오늘은 진하게 표시한다. */
export function WeeklyVisitors({ days }: { days: Day[] }) {
  const week = days.slice(-7);
  const max = niceMax(Math.max(...week.map((day) => day.visitors)));
  const total = sum(week, 'visitors');
  return (
    <section className="admin-card xl:col-span-5" aria-labelledby="weekly-visitors-title">
      <div className="admin-card-head">
        <div>
          <h3 id="weekly-visitors-title">이번 주 방문자</h3>
          <p>최근 7일 · 웹 화면 · 하루 방문자 합계 {number(total)}명</p>
        </div>
        <ArrowLink href="#usage" label="사용 현황으로 이동" />
      </div>
      <ol className="admin-pills" role="img" aria-label={week.map((day) => `${dayLabel(day.day)} ${day.visitors}명`).join(', ')}>
        {week.map((day, index) => {
          const current = index === week.length - 1;
          const height = day.visitors ? Math.max(8, (day.visitors / max) * 100) : 0;
          return (
            <li key={day.day} data-current={current || undefined}>
              <span className="admin-pill-track" aria-hidden="true">
                {day.visitors ? <span className="admin-pill-fill" style={{ height: `${height}%` }} /> : null}
                {current ? <span className="admin-pill-tag" style={{ bottom: `calc(${height}% + 6px)` }}>{number(day.visitors)}</span> : null}
                <span className="admin-tip">{dayLabel(day.day)}<br />방문자 {number(day.visitors)}명 · 화면 {number(day.pageViews)}회</span>
              </span>
              <span className="admin-pill-label">{current ? '오늘' : dayParts(day.day).weekday}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** 30일 막대(한 계열). 축 눈금은 0·중간·최댓값, 값 글자는 마지막 날과 최댓값에만 붙인다. */
export function DailyBars({ days, metric, title, caption, unit }: {
  days: Day[]; metric: Exclude<keyof Day, 'day'>; title: string; caption: string; unit: string;
}) {
  const values = days.map((day) => day[metric]);
  const peak = Math.max(...values);
  const max = niceMax(peak);
  const peakIndex = values.lastIndexOf(peak);
  return (
    <figure className="admin-bars" aria-labelledby={`bars-${metric}`}>
      <figcaption id={`bars-${metric}`}>
        <span className="font-bold">{title}</span>
        <span className="text-[13px] text-muted">{caption}</span>
      </figcaption>
      <div className="admin-bars-plot" role="img" aria-label={`${title}: 최근 30일 최댓값 ${number(peak)}${unit}, 오늘 ${number(values.at(-1) ?? 0)}${unit}`}>
        <div className="admin-bars-axis" aria-hidden="true">
          <span>{number(max)}</span><span>{number(max / 2)}</span><span>0</span>
        </div>
        <ol>
          {days.map((day, index) => {
            const value = day[metric];
            const labelled = value > 0 && (index === days.length - 1 || index === peakIndex);
            return (
              <li key={day.day} data-current={index === days.length - 1 || undefined}>
                <span className="admin-bar" style={{ height: `${(value / max) * 100}%` }}>
                  {labelled ? <span className="admin-bar-value">{number(value)}</span> : null}
                </span>
                <span className="admin-tip">{dayLabel(day.day)}<br />{title} {number(value)}{unit}</span>
              </li>
            );
          })}
        </ol>
        <div className="admin-bars-dates" aria-hidden="true">
          <span>{dayLabel(days[0].day).replace(/ \(.\)$/, '')}</span>
          <span>오늘</span>
        </div>
      </div>
    </figure>
  );
}

/** 반원 게이지: 사업자 인증을 마친 회사 비율. 남은 부분은 빗금 칸으로 표시한다. */
export function VerificationGauge({ verified, total, attempts }: {
  verified: number; total: number; attempts: PlatformAdminDashboard['businessVerification7d'];
}) {
  const ratio = total ? verified / total : 0;
  const percent = Math.round(ratio * 100);
  const radius = 80;
  const length = Math.PI * radius;
  return (
    <section className="admin-card xl:col-span-4" aria-labelledby="verification-title">
      <div className="admin-card-head">
        <div>
          <h3 id="verification-title">사업자 인증</h3>
          <p>국세청 진위확인을 마친 회사 비율</p>
        </div>
      </div>
      <div className="admin-gauge">
        <svg viewBox="0 0 200 116" role="img" aria-label={`가입 회사 ${total}곳 중 ${verified}곳 인증 완료, ${percent}%`}>
          <defs>
            <pattern id="admin-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="6" height="6" className="admin-hatch-bg" />
              <line x1="0" y1="0" x2="0" y2="6" className="admin-hatch-line" strokeWidth="2" />
            </pattern>
          </defs>
          <path d={`M20 100 A${radius} ${radius} 0 0 1 180 100`} fill="none" stroke="url(#admin-hatch)" strokeWidth="22" strokeLinecap="round" />
          {verified ? (
            <path d={`M20 100 A${radius} ${radius} 0 0 1 180 100`} fill="none" className="admin-gauge-value" strokeWidth="22" strokeLinecap="round" strokeDasharray={`${length * ratio} ${length}`} />
          ) : null}
        </svg>
        <div className="admin-gauge-center">
          <p>{percent}<span>%</span></p>
          <span>{number(verified)} / {number(total)}곳</span>
        </div>
      </div>
      <ul className="admin-legend">
        <li><span className="admin-swatch admin-swatch--accent" aria-hidden="true" />인증 완료</li>
        <li><span className="admin-swatch admin-swatch--hatch" aria-hidden="true" />인증 전</li>
      </ul>
      <p className="mt-3 text-[13px] leading-5 text-muted">
        최근 7일 국세청 확인: 일치 {number(attempts.matched)} · 불일치 {number(attempts.mismatched)} · 응답 실패 {number(attempts.apiError)}
        {attempts.apiError > attempts.matched && attempts.apiError > 0 ? <strong className="block text-warn">응답 실패가 많아요. 국세청 인증키와 공공데이터포털 상태를 확인하세요.</strong> : null}
      </p>
    </section>
  );
}

const ACTION_LABEL: Record<PlatformAdminAction['action'], { label: string; tone: 'danger' | 'ok' | 'neutral' | 'warn' }> = {
  'platform.company_access_suspended': { label: '회사 접근 중지', tone: 'danger' },
  'platform.company_access_restored': { label: '회사 접근 복구', tone: 'ok' },
  'platform.customer_user_suspended': { label: '계정 접근 중지', tone: 'danger' },
  'platform.customer_user_restored': { label: '계정 접근 복구', tone: 'ok' },
  'platform.customer_sessions_blocked': { label: '기존 세션 차단', tone: 'warn' },
  'platform.admin_access_changed': { label: '운영자 권한 변경', tone: 'warn' },
  'platform.incident_target_read': { label: '사고 대상 조회', tone: 'neutral' },
  'platform.notice_published': { label: '공지 올림', tone: 'neutral' },
  'platform.notice_cleared': { label: '공지 내림', tone: 'neutral' },
  'platform.lockdown_placed': { label: '전체 긴급 중지', tone: 'danger' },
  'platform.lockdown_released': { label: '전체 중지 해제', tone: 'ok' },
  'platform.member_revealed': { label: '회원 원문 열람', tone: 'warn' },
  'platform.member_mfa_reset': { label: '인증 앱 초기화', tone: 'warn' },
};

/** 최근 운영자 조치. 회사 이름은 넣지 않고 사건번호·처리자만 보여 준다(대상 회사는 사건별 이력에서 확인). */
export function AdminActionFeed({ actions, className = '' }: { actions: PlatformAdminAction[]; className?: string }) {
  return (
    <section className={`admin-card ${className}`} aria-labelledby="admin-actions-title">
      <div className="admin-card-head">
        <div>
          <h3 id="admin-actions-title">최근 운영자 조치</h3>
          <p>조회·중지·복구·공지 기록 최근 12건</p>
        </div>
      </div>
      {actions.length ? (
        <ol className="admin-feed">
          {actions.map((entry, index) => {
            const meta = ACTION_LABEL[entry.action];
            const detail = entry.action === 'platform.admin_access_changed'
              ? (entry.active ? '접근 다시 허용' : '접근 중지')
              : entry.incidentReference ?? (entry.action.startsWith('platform.notice') ? '서비스 공지' : '');
            return (
              <li key={`${entry.occurredAt}:${index}`}>
                <span className="admin-avatar" aria-hidden="true">{entry.actorName.slice(0, 1)}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-semibold">{entry.actorName}</p>
                  <p className="truncate text-[12px] text-muted"><time dateTime={entry.occurredAt}>{formatDateTime(entry.occurredAt)}</time>{detail ? ` · ${detail}` : ''}</p>
                </div>
                <span className="admin-chip" data-tone={meta.tone}>{meta.label}</span>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="admin-empty">아직 기록된 운영자 조치가 없습니다.</p>
      )}
    </section>
  );
}

const PAGE_GROUPS: Array<[keyof PlatformAdminDashboard['pageViews7d'], string]> = [
  ['workspace', '업무 화면'],
  ['home', '첫 화면'],
  ['auth', '로그인·가입'],
  ['legal', '안내·약관'],
];

export function UsageSection({ dashboard }: { dashboard: PlatformAdminDashboard }) {
  const { daily, totals, activity, pageViews7d } = dashboard;
  const pageMax = niceMax(Math.max(...PAGE_GROUPS.map(([key]) => pageViews7d[key])));
  return (
    <section id="usage" className="mt-10" aria-labelledby="usage-title">
      <div className="admin-section-head">
        <div>
          <h2 id="usage-title">사용 현황</h2>
          <p>최근 30일 · 한국 시간 기준 · 마지막 집계 {formatDateTime(dashboard.generatedAt)}</p>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="admin-card">
          <div className="admin-mini-stats">
            <div><p>30일 방문자 합계</p><strong>{number(sum(daily, 'visitors'))}</strong></div>
            <div><p>30일 화면 조회</p><strong>{number(sum(daily, 'pageViews'))}</strong></div>
          </div>
          <DailyBars days={daily} metric="visitors" title="하루 방문자" caption="웹 화면 · 같은 브라우저는 하루 한 번" unit="명" />
        </div>
        <div className="admin-card">
          <div className="admin-mini-stats">
            <div><p>오늘</p><strong>{number(activity.today)}</strong></div>
            <div><p>7일</p><strong>{number(activity.last7Days)}</strong></div>
            <div><p>30일</p><strong>{number(activity.last30Days)}</strong></div>
          </div>
          <DailyBars days={daily} metric="activeUsers" title="로그인 사용자" caption="웹·iOS 앱에서 실제로 쓴 고객 계정 · 운영자 제외" unit="명" />
        </div>
        <div className="admin-card">
          <div className="admin-mini-stats">
            <div><p>신규 사용자 30일</p><strong>{number(sum(daily, 'newUsers'))}</strong></div>
            <div><p>신규 회사 30일</p><strong>{number(sum(daily, 'newCompanies'))}</strong></div>
          </div>
          <DailyBars days={daily} metric="newUsers" title="신규 가입 사용자" caption="회사 구성원 계정 생성 기준" unit="명" />
        </div>
        <div className="admin-card">
          <div className="admin-mini-stats">
            <div><p>거래 기록 30일</p><strong>{number(sum(daily, 'transactions'))}</strong></div>
            <div><p>누적</p><strong>{number(totals.transactions)}</strong></div>
          </div>
          <DailyBars days={daily} metric="transactions" title="새 거래 기록" caption="건수만 · 금액·회사는 보지 않음" unit="건" />
        </div>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="admin-card">
          <div className="admin-card-head"><div><h3>화면별 조회</h3><p>최근 7일 · 화면 묶음 기준</p></div></div>
          <ul className="admin-hbars">
            {PAGE_GROUPS.map(([key, label]) => (
              <li key={key}>
                <span className="admin-hbars-label">{label}</span>
                <span className="admin-hbars-track"><span style={{ width: `${(pageViews7d[key] / pageMax) * 100}%` }} /></span>
                <span className="tnum admin-hbars-value">{number(pageViews7d[key])}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="admin-card">
          <div className="admin-card-head"><div><h3>회원 현황</h3><p>지금 기준 · 계정과 회사 수</p></div></div>
          <dl className="admin-facts">
            <div><dt>협력사</dt><dd>{number(totals.supplierCompanies)}곳</dd></div>
            <div><dt>구매기업</dt><dd>{number(totals.buyerCompanies)}곳</dd></div>
            <div><dt>사용자 계정</dt><dd>{number(totals.users)}명</dd></div>
            <div><dt>접근 허용 계정</dt><dd>{number(totals.activeAccounts)}명</dd></div>
            <div><dt>7일 활성 · 협력사</dt><dd>{number(activity.supplierLast7Days)}명</dd></div>
            <div><dt>7일 활성 · 구매기업</dt><dd>{number(activity.buyerLast7Days)}명</dd></div>
            <div><dt>기다리는 초대</dt><dd>{number(totals.pendingInvitations)}건</dd></div>
          </dl>
        </div>
      </div>

      <details className="admin-card mt-4">
        <summary className="cursor-pointer font-bold">날짜별 표로 보기 <span className="ml-2 text-[13px] font-normal text-muted">30일 · 모든 수치</span></summary>
        <div className="mt-4 overflow-x-auto">
          <table className="admin-table tnum">
            <thead><tr><th scope="col">날짜</th><th scope="col">방문자</th><th scope="col">화면 조회</th><th scope="col">로그인 사용자</th><th scope="col">로그인 방문</th><th scope="col">신규 사용자</th><th scope="col">신규 회사</th><th scope="col">거래 기록</th></tr></thead>
            <tbody>
              {[...daily].reverse().map((day) => (
                <tr key={day.day}><th scope="row">{dayLabel(day.day)}</th><td>{number(day.visitors)}</td><td>{number(day.pageViews)}</td><td>{number(day.activeUsers)}</td><td>{number(day.signedInVisits)}</td><td>{number(day.newUsers)}</td><td>{number(day.newCompanies)}</td><td>{number(day.transactions)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      <p className="mt-3 text-[13px] leading-5 text-muted">
        방문자는 웹 화면만 쿠키 없이 셉니다. iOS 앱 사용은 ‘로그인 사용자’에 들어갑니다. IP와 브라우저 정보는 서버에서 지문으로 바꾸고, DB가 하루짜리 비밀값을 섞어 그날 안의 중복만 거릅니다. 원래 IP는 저장하지 않으며 지문은 다음 날 지웁니다. 추적 거부(GPC·DNT)를 켠 브라우저와 자동화 도구, 운영자 화면은 세지 않습니다. 로그인 사용자는 실제 사용이 있을 때 세션마다 하루 한 번 기록합니다.
      </p>
    </section>
  );
}

const TIME = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false });
export const SURGE_PER_BUCKET = 5;

/** 최근 60분 거부·제한(5분 단위, 한 계열). 5분에 5건 이상인 칸만 위험색으로 칠하고 글자로도 적는다. */
export function SecurityTimeline({ recent }: { recent: Array<{ at: string; denied: number; rateLimited: number }> }) {
  const values = recent.map((bucket) => bucket.denied + bucket.rateLimited);
  const total = values.reduce((sum, value) => sum + value, 0);
  const max = niceMax(Math.max(...values));
  const surges = values.filter((value) => value >= SURGE_PER_BUCKET).length;
  return (
    <figure className="admin-bars admin-bars--live" aria-labelledby="security-timeline-title">
      <figcaption id="security-timeline-title">
        <span className="font-bold">최근 60분 거부·요청 제한</span>
        <span className="text-[13px] text-muted">5분 단위 · 합계 {number(total)}건{surges ? ` · 급증 ${surges}칸` : ''}</span>
      </figcaption>
      <div className="admin-bars-plot" role="img" aria-label={`최근 60분 거부·요청 제한 ${total}건, 5분에 ${SURGE_PER_BUCKET}건 이상인 구간 ${surges}개`}>
        <div className="admin-bars-axis" aria-hidden="true"><span>{number(max)}</span><span>{number(max / 2)}</span><span>0</span></div>
        <ol style={{ gridTemplateColumns: `repeat(${recent.length}, minmax(0, 1fr))` }}>
          {recent.map((bucket, index) => {
            const value = values[index];
            return (
              <li key={bucket.at} data-current={index === recent.length - 1 || undefined} data-surge={value >= SURGE_PER_BUCKET || undefined}>
                <span className="admin-bar" style={{ height: `${(value / max) * 100}%` }}>
                  {value >= SURGE_PER_BUCKET ? <span className="admin-bar-value">{number(value)}</span> : null}
                </span>
                <span className="admin-tip">{TIME.format(new Date(bucket.at))}부터 5분<br />거부 {number(bucket.denied)} · 제한 {number(bucket.rateLimited)}</span>
              </li>
            );
          })}
        </ol>
        <div className="admin-bars-dates" aria-hidden="true">
          <span>{TIME.format(new Date(recent[0].at))}</span>
          <span>지금</span>
        </div>
      </div>
    </figure>
  );
}
