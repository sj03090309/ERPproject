import { signOut } from '@/app/actions/auth';
import { Button, Card } from '@/components/ui';
import { StandaloneFrame } from '@/components/standalone-frame';
export default function SuspendedPage() {
  return <StandaloneFrame center>
    <h1 className="text-[26px] font-bold tracking-[-0.03em]">기업 접근권한이 중지되었습니다</h1>
    <Card>
      <p className="text-[16px] leading-7">회사 관리자에게 문의해 주세요. 이 기기에 이미 내려받은 자료의 회수는 회사의 기기 관리 절차를 따릅니다.</p>
      <form action={signOut} className="mt-5"><Button type="submit" variant="secondary" className="w-full">로그아웃</Button></form>
    </Card>
  </StandaloneFrame>;
}
