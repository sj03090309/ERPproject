import Link from 'next/link';
import type { ReactNode } from 'react';
import { Brand } from './brand';
import { BRAND } from '@/lib/brand';

/**
 * 로그인 밖의 단독 화면(추가 인증, 접근 중지, 비밀번호 재설정, 세션 확인, 안내 화면) 공통 틀.
 * 업무 화면의 메뉴·휴대폰 상단과 같은 잉크색 바에 로고를 두고, 본문은 가운데 한 줄로 둔다.
 */
export function StandaloneFrame({ children, width = 'narrow', center = false }: { children: ReactNode; width?: 'narrow' | 'wide'; center?: boolean }) {
  return (
    <div className="standalone">
      <header className="standalone-bar">
        <Link href="/" prefetch={false} aria-label={`${BRAND.name} 처음 화면`}><Brand /></Link>
      </header>
      <main className={`standalone-main standalone-${width}${center ? ' standalone-center' : ''}`}>{children}</main>
    </div>
  );
}
