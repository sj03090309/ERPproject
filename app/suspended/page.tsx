import { signOut } from '@/app/actions/auth';
import { Button, Card } from '@/components/ui';
import { StandaloneFrame } from '@/components/standalone-frame';
export default function SuspendedPage() {
  return <StandaloneFrame center>
    <h1 className="text-[26px] font-bold tracking-[-0.03em]">지금은 이 회사 자료를 쓸 수 없어요</h1>
    <Card>
      <p className="text-[16px] leading-7">회사 관리자에게 물어봐 주세요. 이 기기에 남아 있는 자료는 회사 규칙에 따라 정리해 주세요.</p>
      <form action={signOut} className="mt-5"><Button type="submit" variant="secondary" className="w-full">로그아웃</Button></form>
    </Card>
  </StandaloneFrame>;
}
