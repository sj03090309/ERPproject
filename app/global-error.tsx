'use client';

import Link from 'next/link';

export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="ko">
      <body className="grid min-h-screen place-items-center bg-background px-4 text-foreground">
        <main className="w-full max-w-md rounded-2xl border border-line bg-surface p-7 shadow-[var(--shadow-float)]">
          <p className="text-[14px] font-semibold text-danger">화면을 불러오지 못했습니다</p>
          <h1 className="mt-2 text-[24px] font-bold tracking-[-0.025em]">기기에 저장한 자료는 그대로 유지됩니다.</h1>
          <p className="mt-3 text-[15px] leading-6 text-muted">
            네트워크 연결을 확인한 뒤 다시 시도해 주세요. 같은 문제가 계속되면 운영자에게 문의해 주세요.
          </p>
          <div className="mt-6 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={reset}
              className="min-h-11 rounded-[10px] bg-accent px-4 py-2 text-[15px] font-semibold text-accent-foreground hover:bg-accent-hover"
            >
              다시 시도
            </button>
            <Link
              href="/"
              className="inline-flex min-h-11 items-center rounded-[10px] border border-line-strong bg-surface px-4 py-2 text-[15px] font-semibold hover:bg-background"
            >
              홈으로 이동
            </Link>
          </div>
        </main>
      </body>
    </html>
  );
}
