import Link from 'next/link';
import { StandaloneFrame } from '@/components/standalone-frame';

export default function NotFound() {
  return (
    <StandaloneFrame center>
      <section className="w-full text-center">
        <h1 className="text-[28px] font-bold tracking-[-0.025em]">찾을 수 없는 화면입니다</h1>
        <p className="mt-3 text-muted">화면이 이동했거나 현재 계정에서 이용할 수 없는 주소입니다.</p>
        <Link href="/dashboard" className="mt-6 inline-flex min-h-11 items-center rounded-xl bg-accent px-4 py-2 font-semibold text-accent-foreground hover:bg-accent-hover">
          홈으로 이동
        </Link>
      </section>
    </StandaloneFrame>
  );
}
