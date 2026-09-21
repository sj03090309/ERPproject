import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getSessionProfile, signOut } from '@/app/actions/auth';
import { RouteMotion } from '@/components/route-motion';
import { ThemeToggle } from '@/components/theme-toggle';
import { Badge, COMPANY_TYPE_LABEL, formatBusinessNumber } from '@/components/ui';
import { NavLink } from './nav-link';

interface NavItem { href: string; label: string }
interface NavGroup { label: string; items: NavItem[] }

function businessNav(isAdmin: boolean): NavGroup[] {
  return [
    { label: '업무', items: [
      { href: '/dashboard', label: '홈' },
      { href: '/inventory', label: '입출고' },
      { href: '/partners', label: '거래처' },
      { href: '/items', label: '품목' },
    ] },
    { label: '자료', items: [
      { href: '/tax-invoices', label: '세금계산서' },
      { href: '/evidence', label: '원본 보관' },
    ] },
    { label: '확인과 금융', items: [
      { href: '/deliveries', label: '납품 확인' },
      { href: '/financing', label: '금융 준비' },
      { href: '/access', label: '제공 동의' },
      { href: '/audit', label: '이용 기록' },
    ] },
    { label: '설정', items: [{ href: '/settings', label: isAdmin ? '기업 관리' : '보관 및 설정' }] },
  ];
}

function financialNav(isAdmin: boolean): NavGroup[] {
  return [
    { label: '심사 업무', items: [
      { href: '/dashboard', label: '홈' },
      { href: '/financing', label: '금융 검토' },
      { href: '/inbox', label: '검토 자료' },
      { href: '/access', label: '요청 이력' },
    ] },
    { label: '보안', items: [
      { href: '/audit', label: '이용 기록' },
      { href: '/settings', label: isAdmin ? '기관 관리' : '내 보안 설정' },
    ] },
  ];
}

export default async function AppLayout({ children }: LayoutProps<'/'>) {
  const session = await getSessionProfile();

  if (!session.authenticated) redirect('/login');
  if (session.requiresReauthentication) redirect('/session-recovery');
  if (session.requiresMfa) redirect('/mfa');
  if (session.platformAdmin) redirect('/platform-admin');
  if (session.suspended) redirect('/suspended');
  if (!session.profile) redirect('/onboarding');
  if (
    session.profile.company.company_type === 'financial_institution'
    && !session.profile.company.institution_approved
  ) redirect('/institution-review');

  const { profile } = session;
  const isFinancial = profile.company.company_type === 'financial_institution';
  const isAdmin = profile.role === 'admin';
  const navGroups = isFinancial ? financialNav(isAdmin) : businessNav(isAdmin);
  const mobileNav = navGroups.flatMap((group) => group.items);

  return (
    <div className="min-h-full lg:grid lg:grid-cols-[248px_minmax(0,1fr)]">
      <a
        href="#main-content"
        className="sr-only z-50 rounded-lg bg-accent px-4 py-2 text-white focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        본문으로 바로가기
      </a>

      <aside className="sticky top-0 hidden h-dvh flex-col border-r border-line bg-elevated/92 px-3 py-5 backdrop-blur-xl lg:flex">
        <Link href="/dashboard" className="flex items-center gap-3 px-3 py-2.5">
          <span
            className="grid size-9 place-items-center rounded-[10px] border border-accent bg-accent text-[15px] font-bold text-white shadow-[0_5px_14px_rgb(36_107_221/20%)]"
            aria-hidden
          >
            매
          </span>
          <span>
            <span className="block text-[15px] font-bold tracking-[-0.02em]">매출채권 증빙</span>
            <span className="block text-[11px] font-medium text-subtle">확인 가능한 거래 장부</span>
          </span>
        </Link>

        <div className="mx-2 mt-4 rounded-xl border border-line bg-surface px-3.5 py-3.5 shadow-[var(--shadow-card)]">
          <p className="truncate text-[14px] font-bold">{profile.company.name}</p>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <Badge tone={isFinancial ? 'accent' : 'neutral'}>
              {COMPANY_TYPE_LABEL[profile.company.company_type]}
              {profile.company.tier ? ` · ${profile.company.tier}차` : ''}
            </Badge>
            <Badge tone={isAdmin ? 'accent' : 'neutral'}>{isAdmin ? '관리자' : '담당자'}</Badge>
          </div>
          <p className="mono mt-2 text-[11px] text-subtle">
            {formatBusinessNumber(profile.company.business_registration_number)}
          </p>
        </div>

        <nav className="mt-5 min-h-0 flex-1 overflow-y-auto overscroll-contain" aria-label="주요 메뉴">
          {navGroups.map((group) => (
            <div key={group.label} className="mb-5">
              <p className="mb-1.5 px-3.5 text-[11px] font-semibold text-subtle">{group.label}</p>
              <ul className="space-y-0.5">
                {group.items.map((item) => (
                  <li key={item.href}><NavLink href={item.href}>{item.label}</NavLink></li>
                ))}
              </ul>
            </div>
          ))}
        </nav>

        <div className="mx-2 rounded-xl border border-line bg-surface/70 px-3.5 py-3 text-[12px] leading-5 text-muted">
          <p className="font-semibold text-foreground">{isFinancial ? '동의 범위 안에서 검토' : '기기 보관 · 최소 공개'}</p>
          <p className="mt-0.5">{isFinancial ? '기업이 허용한 거래와 기간만 확인합니다.' : '상세자료와 복호화 키는 플랫폼에 저장하지 않습니다.'}</p>
        </div>
        <div className="mx-2 mt-3 flex items-center justify-between gap-2">
          <ThemeToggle compact />
        </div>
        <div className="mt-3 flex items-center justify-between gap-2 border-t border-line px-3 pt-3">
          <div className="min-w-0">
            <p className="truncate text-[13px] font-semibold">{profile.name}</p>
            <p className="text-[11px] text-subtle">{isFinancial ? '금융기관 ' : ''}{isAdmin ? '관리자' : '담당자'}</p>
          </div>
          <form action={signOut}>
            <button
              type="submit"
              className="rounded-lg px-2 py-1.5 text-[12px] font-semibold text-muted hover:bg-background hover:text-foreground"
            >
              로그아웃
            </button>
          </form>
        </div>
      </aside>

      <div className="flex min-h-dvh min-w-0 flex-col">
        <header className="sticky top-0 z-30 border-b border-line bg-elevated/92 backdrop-blur-xl lg:hidden">
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0">
              <p className="truncate text-[15px] font-bold">{profile.company.name}</p>
              <p className="text-[11px] text-subtle">{isFinancial ? '동의된 자료만 검토' : '기기 암호화 보관'} · {isAdmin ? '관리자' : '담당자'}</p>
            </div>
            <div className="flex items-center gap-2">
              <ThemeToggle compact />
              <form action={signOut}>
                <button type="submit" className="min-h-9 rounded-[10px] border border-line bg-surface px-3 text-[12px] font-semibold">
                  로그아웃
                </button>
              </form>
            </div>
          </div>
          <nav className="overflow-x-auto px-3 pb-2" aria-label="주요 메뉴">
            <ul className="flex gap-1">
              {mobileNav.map((item) => (
                <li key={item.href}><NavLink href={item.href}>{item.label}</NavLink></li>
              ))}
            </ul>
          </nav>
        </header>

        <main
          id="main-content"
          className="mx-auto w-full max-w-[1240px] flex-1 px-4 py-7 sm:px-6 sm:py-9 xl:px-10"
        >
          <RouteMotion>{children}</RouteMotion>
        </main>

        <footer className="px-4 pb-7 text-center text-[12px] leading-5 text-subtle">
          {isFinancial
            ? '기업이 허용한 거래 최소정보만 정해진 기간 동안 확인합니다.'
            : '원본·단가·품목 상세와 복호화 키는 플랫폼에 저장하지 않습니다.'}{' '}
          <Link href="/audit" className="font-semibold text-accent hover:underline">이용 기록 확인</Link>
          {' · '}
          <Link href="/trust" className="font-semibold text-accent hover:underline">데이터 보호 방식</Link>
        </footer>
      </div>
    </div>
  );
}
