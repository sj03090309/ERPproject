import Link from 'next/link';
import { headers } from 'next/headers';
import { safeReturnPath } from '@/lib/security/return-path';
import { WorkspaceShortcuts } from '@/components/workspace-shortcuts';
import { redirect } from 'next/navigation';
import { getSessionProfile, signOut } from '@/app/actions/auth';
import { RouteMotion } from '@/components/route-motion';
import { COMPANY_TYPE_LABEL, formatBusinessNumber } from '@/components/ui';
import { Brand } from '@/components/brand';
import { BRAND } from '@/lib/brand';
import { AppearanceSetting } from '@/components/appearance-setting';
import { ThemeToggle } from '@/components/theme-toggle';
import { NavLink } from './nav-link';
import { MobileNavigation } from './mobile-navigation';
import { SessionGuard } from '@/components/session-guard';

interface NavItem { href: string; label: string }

/**
 * 역할과 회사 유형에 관계없이 모두 같은 메뉴를 쓴다. 자주 쓰는 네 가지를 앞에 두고
 * 나머지는 '더보기'로 묶는다. 순서는 iOS 앱 탭(홈 · 장부 · 거래 확인 · 설정)과 맞춘다.
 */
const MAIN_MENU: NavItem[] = [
  { href: '/dashboard', label: '홈' },
  { href: '/inventory', label: '입출고' },
  { href: '/deliveries', label: '거래 확인' },
  { href: '/financing', label: '제출 자료' },
];
const MORE_MENU: NavItem[] = [
  { href: '/partners', label: '거래처' },
  { href: '/items', label: '품목' },
  { href: '/tax-invoices', label: '세금계산서' },
  { href: '/evidence', label: '원본 보관' },
  { href: '/inbox', label: '알림' },
  { href: '/audit', label: '이용 기록' },
  { href: '/settings', label: '설정' },
];
const ALL_MENU = [...MAIN_MENU, ...MORE_MENU];

export default async function AppLayout({ children }: LayoutProps<'/'>) {
  const session = await getSessionProfile();

  const returnTo = safeReturnPath((await headers()).get('x-workspace-path'));
  const next = returnTo ? `?next=${encodeURIComponent(returnTo)}` : '';
  if (!session.authenticated) redirect(`/login${next}`);
  if (session.requiresReauthentication) redirect('/session-recovery');
  if (session.requiresMfa) redirect(`/mfa${next}`);
  if (session.platformAdmin) redirect('/platform-admin');
  if (session.suspended) redirect('/suspended');
  if (!session.profile) redirect('/onboarding');
  if (session.profile.company.company_type === 'financial_institution') redirect('/institution-review');

  const { profile } = session;
  const roleLabel = profile.role === 'admin' ? '관리자' : '담당자';

  return (
    <div className="workspace-shell">
      <SessionGuard />
      <a
        href="#main-content"
        className="sr-only z-50 rounded-lg bg-accent px-4 py-2 text-accent-foreground focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        본문으로 바로가기
      </a>

      <aside className="workspace-sidebar sticky top-0 hidden h-dvh flex-col border-r px-3 py-5 lg:flex">
        <Link href="/dashboard" prefetch={false} aria-label={`${BRAND.name} 홈`}>
          <Brand />
        </Link>

        <div className="workspace-company">
          <p className="workspace-company-name truncate" title={profile.company.name}>{profile.company.name}</p>
          <p className="workspace-company-meta">{COMPANY_TYPE_LABEL[profile.company.company_type]}{profile.company.tier ? ` · ${profile.company.tier}차` : ''} · {roleLabel}</p>
        </div>

        <nav className="min-h-0 flex-1 overflow-y-auto overscroll-contain" aria-label="주요 메뉴">
          <ul className="nav-main space-y-1">
            {MAIN_MENU.map((item) => <li key={item.href}><NavLink href={item.href}>{item.label}</NavLink></li>)}
          </ul>
          <p className="nav-group-label">더보기</p>
          <ul className="nav-more space-y-0.5">
            {MORE_MENU.map((item) => <li key={item.href}><NavLink href={item.href}>{item.label}</NavLink></li>)}
          </ul>
        </nav>

        <div className="workspace-user">
          <span className="workspace-avatar" aria-hidden="true">{profile.name.slice(0, 1)}</span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[15px] font-semibold">{profile.name}</p>
            <p className="mt-0.5 text-[13px] text-muted">{roleLabel}</p>
          </div>
          <form action={signOut}>
            <button type="submit">로그아웃</button>
          </form>
        </div>
      </aside>

      <div className="flex min-h-dvh min-w-0 flex-col">
        <div className="workspace-toolbar">
          <div className="workspace-toolbar-start"><strong>{profile.company.name}</strong><span className="tnum">{formatBusinessNumber(profile.company.business_registration_number)}</span></div>
          <div className="workspace-toolbar-end"><WorkspaceShortcuts scope={`${profile.company.id}:${profile.userId}`} menus={ALL_MENU} /><Link href="/trust">서비스 안내</Link><AppearanceSetting /></div>
        </div>
        <header className="mobile-header lg:hidden">
          <div className="min-w-0 flex-1">
            <Link href="/dashboard" prefetch={false} aria-label={`${BRAND.name} 홈`}><Brand compact /></Link>
            <p className="mobile-header-company" title={profile.company.name}>{profile.company.name} · {roleLabel}</p>
          </div>
          <WorkspaceShortcuts scope={`${profile.company.id}:${profile.userId}`} menus={ALL_MENU} />
        </header>

        <main
          id="main-content"
          className="workspace-content"
        >
          <RouteMotion>{children}</RouteMotion>
        </main>

        <footer className="workspace-footer">
          <span>© {BRAND.englishName} · {BRAND.description}</span>
          <nav aria-label="서비스 정보"><Link href="/audit" prefetch={false}>이용 기록</Link><Link href="/trust" prefetch={false}>데이터 보호 방식</Link></nav>
        </footer>
      </div>

      <div className="mobile-tabbar lg:hidden">
        <nav aria-label="자주 쓰는 메뉴" className="mobile-tabbar-main">
          {MAIN_MENU.map((item) => <NavLink key={item.href} href={item.href} variant="tab">{item.label}</NavLink>)}
        </nav>
        <MobileNavigation
          footer={
            <div className="mobile-sheet-footer">
              <div className="mobile-sheet-row"><span>화면 표시</span><ThemeToggle /></div>
              <div className="mobile-sheet-row">
                <Link href="/trust" prefetch={false}>서비스 안내</Link>
                <form action={signOut}><button type="submit" className="mobile-sheet-signout">로그아웃</button></form>
              </div>
            </div>
          }
        >
          <p className="mobile-sheet-title">{profile.company.name} · {profile.name}님</p>
          <ul className="mobile-sheet-grid">
            {ALL_MENU.map((item) => <li key={item.href}><NavLink href={item.href}>{item.label}</NavLink></li>)}
          </ul>
        </MobileNavigation>
      </div>
    </div>
  );
}
