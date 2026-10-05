import Link from 'next/link';
import type { ReactNode } from 'react';
import { AppearanceSetting } from '@/components/appearance-setting';
import { Badge } from '@/components/ui';
import { Brand } from '@/components/brand';
import { BRAND } from '@/lib/brand';

/** 신뢰센터·개인정보 처리방침·이용약관이 함께 쓰는 공개 문서 틀. 로그인 없이 볼 수 있다. */
export function LegalDocument({ badge, title, lead, children }: { badge: string; title: string; lead: ReactNode; children: ReactNode }) {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-10 sm:px-6 sm:py-14">
      <nav className="mb-12 flex items-center justify-between gap-4">
        <Link href="/" aria-label={`${BRAND.name} 홈`}><Brand compact /></Link>
        <Link href="/login" className="rounded-[10px] border border-line bg-surface px-4 py-2 text-[14px] font-semibold hover:bg-background">로그인</Link>
      </nav>
      <header>
        <Badge tone="accent">{badge}</Badge>
        <h1 className="mt-5 text-[30px] font-bold leading-[1.25] tracking-[-0.035em] sm:text-[38px]">{title}</h1>
        <div className="mt-5 text-[16px] leading-7 text-muted">{lead}</div>
      </header>
      <div className="mt-10 space-y-10">{children}</div>
      <LegalFooter />
    </main>
  );
}

export function LegalSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-6">
      <h2 id={`${id}-title`} className="text-[20px] font-bold tracking-[-0.02em]">{title}</h2>
      <div className="mt-4 space-y-3 text-[15px] leading-7">{children}</div>
    </section>
  );
}

/** 항목 이름과 설명을 두 칸으로 보여 준다. 좁은 화면에서는 위아래로 쌓는다. */
export function LegalRows({ rows }: { rows: { label: ReactNode; body: ReactNode; note?: ReactNode }[] }) {
  return (
    <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]">
      {rows.map((row, index) => (
        <div key={index} className="grid gap-1 px-5 py-4 sm:grid-cols-[160px_minmax(0,1fr)] sm:gap-6">
          <p className="font-bold">{row.label}</p>
          <div><div>{row.body}</div>{row.note ? <div className="mt-1 text-[14px] leading-6 text-muted">{row.note}</div> : null}</div>
        </div>
      ))}
    </div>
  );
}

export function LegalFooter() {
  return (
    <footer className="mt-12 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-6 text-[14px] text-muted">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Link href="/privacy" className="font-bold text-foreground hover:underline">개인정보 처리방침</Link>
        <Link href="/terms" className="hover:underline">이용약관</Link>
        <Link href="/trust" className="hover:underline">데이터 보호 방식</Link>
      </div>
      <AppearanceSetting />
    </footer>
  );
}
