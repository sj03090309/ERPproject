import Link from 'next/link';
import { headers } from 'next/headers';
import { safeReturnPath } from '@/lib/security/return-path';
import { redirect } from 'next/navigation';
import { getSessionProfile, signOut } from '@/app/actions/auth';
import { RouteMotion } from '@/components/route-motion';
import { COMPANY_TYPE_LABEL } from '@/components/ui';
import { Brand } from '@/components/brand';
import { BRAND } from '@/lib/brand';
import { NavLink } from './nav-link';
import { SessionGuard } from '@/components/session-guard';
import { ServiceNotice } from '@/components/service-notice';
import { VaultLockBoundary } from '@/components/vault-lock-boundary';
import { LEDGER_PATHS } from '@/lib/navigation';

interface NavItem { href: string; label: string; icon: string; match?: string[] }

/**
 * 메뉴는 다섯 개뿐이다. 품목·거래처·서류·파일 가져오기는 '장부' 안의 탭으로, 이용 기록·알림은 '설정'과
 * '홈'으로 옮겼다. 역할·회사 유형과 관계없이 같은 메뉴이며, 순서는 iOS 앱 탭(홈 · 장부 · 거래 확인 · 설정)과 맞춘다.
 */
const MENU: NavItem[] = [
  { href: '/dashboard', label: '홈', icon: 'dashboard', match: ['/inbox'] },
  { href: '/inventory', label: '장부', icon: 'ledger', match: LEDGER_PATHS },
  { href: '/deliveries', label: '거래 확인', icon: 'deliveries' },
  { href: '/financing', label: '제출 서류', icon: 'financing' },
  { href: '/settings', label: '설정', icon: 'settings', match: ['/audit'] },
];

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
      <VaultLockBoundary />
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
          <p className="workspace-company-meta">{COMPANY_TYPE_LABEL[profile.company.company_type]} · {roleLabel}</p>
        </div>

        <nav className="min-h-0 flex-1 overflow-y-auto overscroll-contain" aria-label="주요 메뉴">
          <ul className="nav-main space-y-1">
            {MENU.map((item) => <li key={item.href}><NavLink href={item.href} icon={item.icon} match={item.match}>{item.label}</NavLink></li>)}
          </ul>
        </nav>

        <div className="workspace-user">
          <span className="workspace-avatar" aria-hidden="true">{profile.name.slice(0, 1)}</span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[15px] font-semibold">{profile.name}</p>
            <p className="workspace-user-role">{roleLabel}</p>
          </div>
          <form action={signOut}>
            <button type="submit">로그아웃</button>
          </form>
        </div>
      </aside>

      <div className="flex min-h-dvh min-w-0 flex-col">
        <header className="mobile-header lg:hidden">
          <Link href="/dashboard" prefetch={false} aria-label={`${BRAND.name} 홈`}><Brand compact /></Link>
          <p className="mobile-header-company" title={profile.company.name}>{profile.company.name}</p>
        </header>

        <ServiceNotice className="workspace-notice" />
        <main id="main-content" className="workspace-content">
          <RouteMotion>{children}</RouteMotion>
        </main>
      </div>

      <nav aria-label="자주 쓰는 메뉴" className="mobile-tabbar lg:hidden">
        {MENU.map((item) => <NavLink key={item.href} href={item.href} icon={item.icon} match={item.match} variant="tab">{item.label}</NavLink>)}
      </nav>
    </div>
  );
}
