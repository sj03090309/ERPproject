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
import { NavLink } from './nav-link';
import { MobileNavigation } from './mobile-navigation';
import { SessionGuard } from '@/components/session-guard';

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
      { href: '/inbox', label: '내 업무 알림' },
      { href: '/deliveries', label: '납품 확인' },
      { href: '/financing', label: '제출 자료' },
      { href: '/audit', label: '이용 기록' },
    ] },
    { label: '설정', items: [{ href: '/settings', label: isAdmin ? '기업 관리' : '보관 및 설정' }] },
  ];
}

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
  const isAdmin = profile.role === 'admin';
  const navGroups = businessNav(isAdmin);
  const mobileNav = navGroups.flatMap((group) => group.items);

  return (
    <div className="workspace-shell">
      <SessionGuard />
      <a
        href="#main-content"
        className="sr-only z-50 rounded-lg bg-accent px-4 py-2 text-accent-foreground focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        본문으로 바로가기
      </a>

      <aside className="workspace-sidebar sticky top-0 hidden h-dvh flex-col border-r px-2 py-5 lg:flex">
        <Link href="/dashboard" prefetch={false} aria-label={`${BRAND.name} 홈`}>
          <Brand />
        </Link>

        <div className="workspace-company">
          <p className="workspace-company-name truncate" title={profile.company.name}>{profile.company.name}</p>
          <p className="workspace-company-meta">{COMPANY_TYPE_LABEL[profile.company.company_type]}{profile.company.tier ? ` · ${profile.company.tier}차` : ''} · {isAdmin ? '관리자' : '담당자'}</p>
        </div>

        <nav className="min-h-0 flex-1 overflow-y-auto overscroll-contain" aria-label="주요 메뉴">
          {navGroups.map((group) => (
            <div key={group.label} className="mb-3">
              <p className="nav-group-label">{group.label}</p>
              <ul className="space-y-0.5">
                {group.items.map((item) => (
                  <li key={item.href}><NavLink href={item.href}>{item.label}</NavLink></li>
                ))}
              </ul>
            </div>
          ))}
        </nav>

        <div className="workspace-user">
          <span className="workspace-avatar" aria-hidden="true">{profile.name.slice(0, 1)}</span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-semibold">{profile.name}</p>
            <p className="mt-0.5 text-[11px] text-muted">{isAdmin ? '기업 관리자' : '업무 담당자'}</p>
          </div>
          <form action={signOut}>
            <button
              type="submit"
            >
              로그아웃
            </button>
          </form>
        </div>
      </aside>

      <div className="flex min-h-dvh min-w-0 flex-col">
        <div className="workspace-toolbar">
          <div className="workspace-toolbar-start"><strong>{profile.company.name}</strong><span className="tnum">{formatBusinessNumber(profile.company.business_registration_number)}</span></div>
          <div className="workspace-toolbar-end"><WorkspaceShortcuts scope={`${profile.company.id}:${profile.userId}`} menus={mobileNav} /><Link href="/trust">서비스 안내</Link><AppearanceSetting /></div>
        </div>
        <header className="sticky top-0 z-30 border-b border-line bg-surface lg:hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="mobile-workspace-identity">
              <Link href="/dashboard" prefetch={false} aria-label={`${BRAND.name} 홈`}><Brand compact /></Link>
              <p className="truncate text-[12px] text-muted" title={profile.company.name}>{profile.company.name} · {isAdmin ? '관리자' : '담당자'}</p>
            </div>
            <div className="flex items-center gap-2">
              <WorkspaceShortcuts scope={`${profile.company.id}:${profile.userId}`} menus={mobileNav} />
              <form action={signOut}>
                <button type="submit" className="min-h-11 rounded-[10px] border border-line bg-surface px-3 text-[12px] font-semibold">
                  로그아웃
                </button>
              </form>
            </div>
          </div>
          <MobileNavigation>
            <ul className="grid grid-cols-2 gap-1">
              {mobileNav.map((item) => (
                <li key={item.href}><NavLink href={item.href}>{item.label}</NavLink></li>
              ))}
            </ul>
          </MobileNavigation>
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
    </div>
  );
}
