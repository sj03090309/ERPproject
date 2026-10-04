import Link from 'next/link';
import { signOut } from '@/app/actions/auth';
import { Alert, Button, Card, PageHeader } from '@/components/ui';
import { StandaloneFrame } from '@/components/standalone-frame';

/**
 * A closed authorization boundary: never convert an uncertain operator
 * session into a tenant/onboarding session. Signing out is the only recovery
 * action; the next password login obtains a fresh server-visible session.
 */
export default function SessionRecoveryPage() {
  return (
    <StandaloneFrame center>
      <div className="w-full">
        <PageHeader
          title="로그인을 다시 확인해 주세요"
          description="보안 권한을 확인하는 과정에서 현재 세션을 서버에 전달하지 못했습니다."
        />
        <Card>
          <Alert tone="warn" title="업무 정보는 열지 않았습니다">
            고객사 등록이나 관리자 화면으로 이동시키지 않았습니다. 로그아웃한 뒤 다시 로그인하면 새 세션으로 안전하게 확인합니다.
          </Alert>
          <form action={signOut} className="mt-5">
            <Button type="submit" className="w-full">로그아웃하고 다시 로그인</Button>
          </form>
          <p className="mt-4 text-center text-[14px] text-muted">
            이미 로그아웃했다면 <Link href="/login" className="font-semibold text-accent hover:underline">로그인 화면으로 이동</Link>
          </p>
        </Card>
      </div>
    </StandaloneFrame>
  );
}
