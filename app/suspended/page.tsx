import { signOut } from '@/app/actions/auth';
export default function SuspendedPage() {
  return <main className="mx-auto max-w-lg px-4 py-16"><h1 className="text-xl font-semibold">기업 접근권한이 중지되었습니다</h1><p className="my-4">회사 관리자에게 문의해 주세요. 이 기기에 이미 내려받은 자료의 회수는 회사의 기기 관리 절차를 따릅니다.</p><form action={signOut}><button type="submit">로그아웃</button></form></main>;
}
