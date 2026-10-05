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
          description="로그인 정보를 확인하지 못했어요. 로그아웃하고 다시 로그인하면 돼요."
        />
        <Card>
          <Alert tone="warn" title="안전을 위해 거래 정보는 열지 않았어요">
            다시 로그인하면 처음부터 안전하게 확인해요.
          </Alert>
          <form action={signOut} className="mt-5">
            <Button type="submit" className="w-full">로그아웃하고 다시 로그인하기</Button>
          </form>
          <p className="mt-4 text-center text-[14px] text-muted">
            이미 로그아웃했다면 <Link href="/login" className="font-semibold text-accent hover:underline">로그인 화면으로 가기</Link>
          </p>
        </Card>
      </div>
    </StandaloneFrame>
  );
}
