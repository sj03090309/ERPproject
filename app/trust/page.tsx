import type { Metadata } from 'next';
import Link from 'next/link';
import { AppearanceSetting } from '@/components/appearance-setting';
import { Badge } from '@/components/ui';
import { Brand } from '@/components/brand';
import { BRAND } from '@/lib/brand';

export const metadata: Metadata = {
  title: '신뢰센터',
  description: '모아크가 저장하는 정보와 저장하지 않는 정보, 접근 통제와 운영 한계를 설명합니다.',
};

const boundaries = [
  ['기업 기기', '품목·수량·단가·거래처 연락처·원본 파일·복호화 키', '브라우저에서 암호화하며 플랫폼 서버로 보내지 않습니다.'],
  ['플랫폼 최소 원장', '거래 당사자·합계금액·거래일·만기일·확인 상태·해시', '상대방 확인과 정정 이력을 검증하는 데 필요한 정보만 기록합니다.'],
  ['선택한 회사 폴더', '암호화된 보관함 파일', '암구문과 평문 없이 회사가 선택한 폴더에 백업합니다.'],
  ['기업이 내려받는 제출 묶음', '고른 거래의 검토 요약·거래 목록·검증자료·파일 해시 목록(ZIP)', '브라우저에서 만들어 기업 기기에 저장합니다. 제출처는 기업이 정해 직접 제출하며, 플랫폼은 금융기관에 자료를 보내지 않습니다.'],
];

export default function TrustPage() {
  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6 sm:py-14">
      <nav className="mb-12 flex items-center justify-between gap-4">
        <Link href="/" aria-label={`${BRAND.name} 홈`}>
          <Brand compact />
        </Link>
        <div className="flex items-center gap-2">
          <Link href="/login" className="rounded-[10px] border border-line bg-surface px-4 py-2 text-[14px] font-semibold hover:bg-background">로그인</Link>
        </div>
      </nav>

      <header className="max-w-3xl">
        <Badge tone="accent">신뢰센터</Badge>
        <h1 className="mt-5 text-[32px] font-bold leading-[1.25] tracking-[-0.035em] sm:text-[44px]">
          모아크의 데이터 보호 방식
        </h1>
        <p className="mt-5 max-w-2xl text-[16px] leading-7 text-muted">
          이 서비스는 기업의 상세 ERP 자료를 중앙에 모으지 않습니다. 아래 내용은 현재 코드와 운영 경계이며, 인증이나 금융 승인을 보증한다는 의미가 아닙니다.
        </p>
      </header>

      <section className="mt-12" aria-labelledby="data-map-title">
        <h2 id="data-map-title" className="text-[22px] font-bold tracking-[-0.02em]">정보가 머무는 곳</h2>
        <div className="mt-5 divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]">
          {boundaries.map(([place, data, rule]) => (
            <div key={place} className="grid gap-2 px-5 py-5 sm:grid-cols-[150px_minmax(0,1fr)] sm:gap-6">
              <p className="font-bold">{place}</p>
              <div><p>{data}</p><p className="mt-1 text-[14px] leading-5 text-muted">{rule}</p></div>
            </div>
          ))}
        </div>
      </section>

      <section className="mt-12 grid gap-5 md:grid-cols-2" aria-label="보안과 운영 경계">
        <div className="rounded-2xl border border-line bg-surface px-5 py-6 shadow-[var(--shadow-card)]">
          <h2 className="text-[18px] font-bold">현재 적용된 통제</h2>
          <ul className="mt-4 space-y-3 text-[15px] leading-6 text-muted">
            <li>모든 업무 계정의 인증 앱 추가 인증</li>
            <li>회사별 권한 분리와 서버 측 재검사</li>
            <li>고치지 않고 덧붙이기만 하는 거래 기록과 감사 체인</li>
            <li>거래 확인·이의는 구매기업 계정만 가능</li>
            <li>운영자의 회원 정보 열람은 가린 목록과, 사유·문의번호를 남긴 한 명씩의 원문 열람으로만 가능(모두 기록)</li>
            <li>브라우저 내 암호화와 5분 미사용 잠금</li>
          </ul>
        </div>
        <div className="rounded-2xl border border-line bg-surface px-5 py-6 shadow-[var(--shadow-card)]">
          <h2 className="text-[18px] font-bold">플랫폼이 하지 않는 일</h2>
          <ul className="mt-4 space-y-3 text-[15px] leading-6 text-muted">
            <li>고객 암구문·복호화 키 보관</li>
            <li>관리자의 고객 원본·단가·품목 조회</li>
            <li>금융 승인·한도·금리·채권 회수 가능성 판단</li>
            <li>금융기관 연동·자료 자동 전송</li>
            <li>회사 보안정책을 우회하는 원격접속 설치</li>
          </ul>
        </div>
      </section>

      <section className="mt-12 rounded-2xl bg-inverse px-6 py-7 text-inverse-foreground shadow-[var(--shadow-card)] sm:px-8">
        <h2 className="text-[20px] font-bold">고객이 직접 관리해야 하는 부분</h2>
        <p className="mt-3 max-w-3xl text-[15px] leading-6 text-inverse-muted">
          기기 분실과 브라우저 데이터 삭제에 대비해 회사 폴더 또는 별도 장치에 암호화 백업을 두고, 백업 파일이 실제로 열리는지 정기적으로 확인해야 합니다. 암구문을 잃으면 플랫폼도 자료를 복구할 수 없습니다.
        </p>
      </section>

      <footer className="mt-12 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-6 text-[13px] text-muted">
        <p>보안 상태 API는 내부 게이트웨이 준비 여부만 반환하며 고객 정보는 포함하지 않습니다.</p>
        <div className="flex flex-wrap items-center gap-3"><Link href="/privacy" className="font-bold text-foreground hover:underline">개인정보 처리방침</Link><Link href="/terms" className="hover:underline">이용약관</Link><Link href="/api/health" className="font-semibold text-accent hover:underline">서비스 준비 상태 보기</Link><AppearanceSetting /></div>
      </footer>
    </main>
  );
}
