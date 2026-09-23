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
    { label: '확인과 제출', items: [
      { href: '/deliveries', label: '납품 확인' },
      { href: '/financing', label: '제출 자료' },
      { href: '/audit', label: '이용 기록' },
    ] },
    { label: '설정', items: [{ href: '/settings', label: isAdmin ? '기업 관리' : '보관 및 설정' }] },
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
  if (session.profile.company.company_type === 'financial_institution') redirect('/institution-review');

  const { profile } = session;
  const isAdmin = profile.role === 'admin';
  const navGroups = businessNav(isAdmin);
  const mobileNav = navGroups.flatMap((group) => group.items);

  return (
    <div className="workspace-shell min-h-full lg:grid lg:grid-cols-[224px_minmax(0,1fr)]">
      <a
        href="#main-content"
        className="sr-only z-50 rounded-lg bg-accent px-4 py-2 text-accent-foreground focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        본문으로 바로가기
      </a>

      <aside className="sticky top-0 hidden h-dvh flex-col border-r border-line bg-surface px-3 py-4 lg:flex">
        <Link href="/dashboard" className="flex items-center gap-3 px-3 py-2.5">
          <span
            className="grid size-9 place-items-center rounded-[10px] border border-accent bg-accent text-[15px] font-bold text-accent-foreground shadow-[0_5px_14px_rgb(36_107_221/20%)]"
            aria-hidden
          >
            납
          </span>
          <span>
            <span className="block text-[20px] font-bold tracking-[-0.04em]">납품<span className="ml-2 text-[11px] font-medium tracking-normal text-subtle">기업 작업실</span></span>
            <span className="block text-[11px] font-medium text-subtle">거래를 기록하고, 신뢰를 잇다</span>
          </span>
        </Link>

        <div className="mx-2 mt-4 rounded-xl bg-background px-3 py-3">
          <p className="truncate text-[14px] font-bold">{profile.company.name}</p>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <Badge tone="neutral">
              {COMPANY_TYPE_LABEL[profile.company.company_type]}
              {profile.company.tier ? ` · ${profile.company.tier}차` : ''}
            </Badge>
            <Badge tone={isAdmin ? 'accent' : 'neutral'}>{isAdmin ? '관리자' : '담당자'}</Badge>
          </div>
          <p className="mono mt-2 text-[11px] text-subtle">
            {formatBusinessNumber(profile.company.business_registration_number)}
          </p>
        </div>

        <nav className="mt-4 min-h-0 flex-1 overflow-y-auto overscroll-contain" aria-label="주요 메뉴">
          {navGroups.map((group) => (
            <div key={group.label} className="mb-3">
              <p className="mb-1.5 px-3.5 text-[11px] font-semibold text-subtle">{group.label}</p>
              <ul className="space-y-0.5">
                {group.items.map((item) => (
                  <li key={item.href}><NavLink href={item.href}>{item.label}</NavLink></li>
                ))}
              </ul>
            </div>
          ))}
        </nav>

        <div className="mx-2 mt-3 flex items-center justify-between gap-2">
          <ThemeToggle compact />
        </div>
        <div className="mt-3 flex items-center justify-between gap-2 border-t border-line px-3 pt-3">
          <div className="min-w-0">
            <p className="truncate text-[13px] font-semibold">{profile.name}</p>
            <p className="text-[11px] text-subtle">{isAdmin ? '관리자' : '담당자'}</p>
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
        <header className="sticky top-0 z-30 border-b border-line bg-surface lg:hidden">
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0">
              <p className="truncate text-[15px] font-bold">{profile.company.name}</p>
              <p className="text-[11px] text-subtle">기기 암호화 보관 · {isAdmin ? '관리자' : '담당자'}</p>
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
          <details className="mobile-navigation px-4 pb-3">
            <summary className="cursor-pointer text-[13px] font-semibold text-accent">업무 메뉴</summary>
          <nav className="max-h-[60dvh] overflow-y-auto pt-3" aria-label="주요 메뉴">
            <ul className="grid grid-cols-2 gap-1">
              {mobileNav.map((item) => (
                <li key={item.href}><NavLink href={item.href}>{item.label}</NavLink></li>
              ))}
            </ul>
          </nav>
          </details>
        </header>

        <main
          id="main-content"
          className="mx-auto w-full max-w-[1240px] flex-1 px-4 py-7 sm:px-6 sm:py-9 xl:px-10"
        >
          <RouteMotion>{children}</RouteMotion>
        </main>

        <footer className="px-4 pb-7 text-center text-[12px] leading-5 text-subtle">
          원본·단가·품목 상세와 복호화 키는 플랫폼에 저장하지 않습니다.{' '}
          <Link href="/audit" className="font-semibold text-accent hover:underline">이용 기록 확인</Link>
          {' · '}
          <Link href="/trust" className="font-semibold text-accent hover:underline">데이터 보호 방식</Link>
        </footer>
      </div>
    </div>
  );
}
