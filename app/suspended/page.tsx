import { signOut } from '@/app/actions/auth';
import { Button, Card } from '@/components/ui';
import { StandaloneFrame } from '@/components/standalone-frame';
import { ServiceNotice } from '@/components/service-notice';
export default function SuspendedPage() {
  return <StandaloneFrame center>
    {/* 플랫폼 전체 긴급 중지일 때는 운영자가 올린 안내가 여기 보인다. */}
    <ServiceNotice className="auth-notice" />
    <h1 className="text-[26px] font-bold tracking-[-0.03em]">지금은 이 회사 자료를 쓸 수 없어요</h1>
    <Card>
      <p className="text-[16px] leading-7">위에 서비스 안내가 있으면 서비스 점검 중이에요. 안내가 없으면 회사 관리자에게 물어봐 주세요. 이 기기에 남아 있는 자료는 회사 규칙에 따라 정리해 주세요.</p>
      <form action={signOut} className="mt-5"><Button type="submit" variant="secondary" className="w-full">로그아웃</Button></form>
    </Card>
  </StandaloneFrame>;
}
