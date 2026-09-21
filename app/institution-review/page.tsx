import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getSessionProfile, signOut } from '@/app/actions/auth';
import { Badge, Button, Card, PageHeader, formatBusinessNumber } from '@/components/ui';
import { ThemeToggle } from '@/components/theme-toggle';

export default async function InstitutionReviewPage() {
  const session = await getSessionProfile();
  if (!session.authenticated) redirect('/login');
  if (session.requiresReauthentication) redirect('/session-recovery');
  if (session.requiresMfa) redirect('/mfa');
  if (session.platformAdmin) redirect('/platform-admin');
  if (session.suspended) redirect('/suspended');
  if (!session.profile) redirect('/onboarding');
  if (
    session.profile.company.company_type !== 'financial_institution'
    || session.profile.company.institution_approved
  ) redirect('/dashboard');

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col justify-center px-4 py-12 sm:px-6">
      <div className="mb-8 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-[10px] bg-accent text-[16px] font-bold text-white" aria-hidden>매</span>
          <div><p className="font-bold">매출채권 증빙</p><p className="text-[12px] text-muted">금융기관 등록 심사</p></div>
        </div>
        <ThemeToggle compact />
      </div>

      <PageHeader
        title="금융기관 확인을 진행하고 있습니다"
        description="고객이 제공한 자료를 보기 전에 법인 실체와 담당자 권한을 별도로 확인합니다. 승인 전에는 어떤 기업 자료에도 접근할 수 없습니다."
        actions={<Badge tone="warn">심사 대기</Badge>}
      />

      <Card>
        <div className="space-y-5">
          <div className="grid gap-4 rounded-[16px] bg-background px-4 py-4 sm:grid-cols-2">
            <div><p className="text-[12px] font-semibold text-muted">등록 법인</p><p className="mt-1 font-bold">{session.profile.company.name}</p></div>
            <div><p className="text-[12px] font-semibold text-muted">사업자등록번호</p><p className="mono mt-1 font-bold">{formatBusinessNumber(session.profile.company.business_registration_number)}</p></div>
          </div>
          <ol className="space-y-4 text-[14px] leading-6">
            <li className="flex gap-3"><span className="grid size-6 shrink-0 place-items-center rounded-full bg-ok-soft text-[12px] font-bold text-ok">✓</span><span><b>국세청 정보 확인</b><br/><span className="text-muted">사업자등록정보 조합이 일치했습니다.</span></span></li>
            <li className="flex gap-3"><span className="grid size-6 shrink-0 place-items-center rounded-full bg-warn-soft text-[12px] font-bold text-warn">2</span><span><b>법인·담당자 권한 확인</b><br/><span className="text-muted">플랫폼 운영자가 별도 자료와 내부 심사번호를 확인합니다.</span></span></li>
            <li className="flex gap-3"><span className="grid size-6 shrink-0 place-items-center rounded-full bg-background text-[12px] font-bold text-muted">3</span><span><b>검토 화면 열림</b><br/><span className="text-muted">승인 후에도 기업이 거래별로 동의한 자료만 정해진 기간 동안 볼 수 있습니다.</span></span></li>
          </ol>
          <div className="flex flex-wrap gap-2 border-t border-line pt-5">
            <form action={signOut}><Button variant="secondary">로그아웃</Button></form>
            <Link href="/trust" className="inline-flex min-h-11 items-center rounded-xl px-4 text-[14px] font-semibold text-accent hover:bg-accent-soft">데이터 보호 방식 확인</Link>
          </div>
        </div>
      </Card>
    </main>
  );
}
