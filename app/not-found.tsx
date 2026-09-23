import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="grid min-h-screen place-items-center px-4">
      <section className="w-full max-w-md text-center">
        <p className="text-[13px] font-semibold text-accent">찾을 수 없는 화면</p>
        <h1 className="mt-2 text-[28px] font-bold tracking-[-0.025em]">주소를 다시 확인해 주세요.</h1>
        <p className="mt-3 text-muted">화면이 이동했거나 현재 계정에서 이용할 수 없는 주소입니다.</p>
        <Link href="/dashboard" className="mt-6 inline-flex min-h-11 items-center rounded-xl bg-accent px-4 py-2 font-semibold text-accent-foreground hover:bg-accent-hover">
          홈으로 이동
        </Link>
      </section>
    </main>
  );
}
