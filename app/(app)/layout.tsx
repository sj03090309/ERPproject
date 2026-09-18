import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getSessionProfile, signOut } from '@/app/actions/auth';
import { Badge, COMPANY_TYPE_LABEL, formatBusinessNumber } from '@/components/ui';
import { NavLink } from './nav-link';

const SUPPLIER_NAV = [
  { href: '/dashboard', label: '대시보드' },
  { href: '/partners', label: '거래처' },
  { href: '/items', label: '품목' },
  { href: '/inventory', label: '입출고' },
  { href: '/deliveries', label: '납품 확인' },
  { href: '/tax-invoices', label: '세금계산서' },
  { href: '/evidence', label: '증빙' },
  { href: '/access', label: '열람 요청' },
  { href: '/audit', label: '감사 로그' },
  { href: '/settings', label: '설정' },
];

const FINANCIAL_NAV = [
  { href: '/dashboard', label: '대시보드' },
  { href: '/access', label: '열람 요청' },
  { href: '/inbox', label: '수신함' },
  { href: '/audit', label: '감사 로그' },
  { href: '/settings', label: '설정' },
];

export default async function AppLayout({ children }: LayoutProps<'/'>) {
  const session = await getSessionProfile();

  if (!session.authenticated) redirect('/login');
  if (!session.profile) redirect('/onboarding');

  const { profile } = session;
  const isFinancial = profile.company.company_type === 'financial_institution';
  const nav = isFinancial ? FINANCIAL_NAV : SUPPLIER_NAV;

  return (
    <div className="flex min-h-full flex-col">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-baseline gap-2 sm:gap-3">
            <span className="hidden text-[13px] font-semibold tracking-tight lg:inline">
              매출채권 증빙 플랫폼
            </span>
            <span className="hidden text-line-strong lg:inline">|</span>
            <span className="font-semibold">{profile.company.name}</span>
            <Badge tone={isFinancial ? 'accent' : 'neutral'}>
              {COMPANY_TYPE_LABEL[profile.company.company_type]}
              {profile.company.tier ? ` · ${profile.company.tier}차` : ''}
            </Badge>
            <span className="mono hidden text-[12px] text-subtle sm:inline">
              {formatBusinessNumber(profile.company.business_registration_number)}
            </span>
          </div>

          <div className="flex items-center gap-3 text-[13px]">
            <span className="hidden text-muted sm:inline">
              {profile.name}
              <span className="text-subtle"> · {profile.role === 'admin' ? '관리자' : '담당자'}</span>
            </span>
            <form action={signOut}>
              <button
                type="submit"
                className="rounded-md border border-line-strong px-2.5 py-1 font-medium hover:bg-accent-soft"
              >
                로그아웃
              </button>
            </form>
          </div>
        </div>

        <nav className="mx-auto w-full max-w-7xl overflow-x-auto px-4">
          <ul className="flex gap-1">
            {nav.map((item) => (
              <li key={item.href}>
                <NavLink href={item.href}>{item.label}</NavLink>
              </li>
            ))}
          </ul>
        </nav>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8">{children}</main>

      <footer className="border-t border-line px-4 py-4 text-center text-[12px] text-subtle">
        원본 파일은 브라우저에서 암호화되어 저장되며, 이 플랫폼은 복호화 키를 보관하지 않습니다.{' '}
        <Link href="/audit" className="text-accent hover:underline">
          모든 열람 기록 보기
        </Link>
      </footer>
    </div>
  );
}
