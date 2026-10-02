import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getSessionProfile, signOut } from '@/app/actions/auth';
import { Badge, Button, Card, PageHeader, formatBusinessNumber } from '@/components/ui';
import { AppearanceSetting } from '@/components/appearance-setting';

export default async function InstitutionReviewPage() {
  const session = await getSessionProfile();
  if (!session.authenticated) redirect('/login');
  if (session.requiresReauthentication) redirect('/session-recovery');
  if (session.requiresMfa) redirect('/mfa');
  if (session.platformAdmin) redirect('/platform-admin');
  if (session.suspended) redirect('/suspended');
  if (!session.profile) redirect('/onboarding');
  if (session.profile.company.company_type !== 'financial_institution') redirect('/dashboard');

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col justify-center px-4 py-12 sm:px-6">
      <div className="mb-8 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-[10px] bg-accent text-[16px] font-bold text-accent-foreground" aria-hidden>매</span>
          <div><p className="font-bold">매출채권 증빙</p><p className="text-[13px] text-muted">기업용 제출 자료 서비스</p></div>
        </div>
      </div>

      <PageHeader
        title="금융기관용 화면은 제공하지 않습니다"
        description="현재 서비스는 공급기업과 구매기업이 거래를 확인하고, 공급기업이 제출 파일을 직접 내려받는 구조로 운영됩니다."
        actions={<Badge tone="neutral">직접 제출 방식</Badge>}
      />

      <Card>
        <div className="space-y-5">
          <div className="grid gap-4 rounded-[16px] bg-background px-4 py-4 sm:grid-cols-2">
            <div><p className="text-[13px] font-semibold text-muted">등록 법인</p><p className="mt-1 font-bold">{session.profile.company.name}</p></div>
            <div><p className="text-[13px] font-semibold text-muted">사업자등록번호</p><p className="mono mt-1 font-bold">{formatBusinessNumber(session.profile.company.business_registration_number)}</p></div>
          </div>
          <div className="rounded-[16px] border border-line bg-background px-4 py-4 text-[15px] leading-6 text-muted">
            <p className="font-bold text-foreground">이 계정으로는 고객사 자료에 접근할 수 없습니다.</p>
            <p className="mt-2">은행 API 연결, 수신함, 심사용 계정과 자동 전송 기능을 제품 범위에서 제외했습니다. 필요한 자료는 기업이 자신의 제출 묶음을 생성해 금융기관에 직접 전달합니다.</p>
          </div>
          <div className="flex flex-wrap gap-2 border-t border-line pt-5">
            <form action={signOut}><Button variant="secondary">로그아웃</Button></form>
            <Link href="/trust" className="inline-flex min-h-11 items-center rounded-xl px-4 text-[15px] font-semibold text-accent hover:bg-accent-soft">데이터 보호 방식 확인</Link>
          </div>
        </div>
      </Card>
      <div className="mt-6 flex justify-end"><AppearanceSetting /></div>
    </main>
  );
}
