import Link from 'next/link';
import { StandaloneFrame } from '@/components/standalone-frame';

export default function NotFound() {
  return (
    <StandaloneFrame center>
      <section className="w-full text-center">
        <h1 className="text-[28px] font-bold tracking-[-0.025em]">화면을 찾을 수 없어요</h1>
        <p className="mt-3 text-muted">주소가 바뀌었거나 이 계정으로는 볼 수 없는 화면이에요.</p>
        <Link href="/dashboard" className="mt-6 inline-flex min-h-11 items-center rounded-xl bg-accent px-4 py-2 font-semibold text-accent-foreground hover:bg-accent-hover">
          홈으로 가기
        </Link>
      </section>
    </StandaloneFrame>
  );
}
