/**
 * 관리형 로컬 테스트 서버인지 판정한다.
 *
 * 테스트 전용 편의 기능(비밀번호만으로 로그인, 테스트 계정 목록 표시)은 모두 이 판정 하나를
 * 통과해야만 켜진다. 조건 네 가지를 **전부** 만족해야 하며, 운영 배포는 어느 하나도 만족할 수 없다.
 *
 *   1. NODE_ENV === 'development'          운영 빌드(`next start`, Vercel)는 production 이다.
 *   2. NAPUM_LOCAL_TEST_MFA_BYPASS === '1'  `npm run test:server:start` 실행기만 설정한다.
 *   3. NAPUM_LOCAL_WEB_HOST === '127.0.0.1' 외부 네트워크에 열리지 않는 루프백 주소.
 *   4. Supabase 주소 === 테스트 프로젝트   운영 프로젝트(PROD_PROJECT_REF_REDACTED)는 여기서 탈락한다.
 *
 * 이 파일에는 비밀값이 없다. 판정만 순수 함수로 두어 테스트에서 직접 검증할 수 있게 했다.
 * (값을 읽는 쪽은 server-only 모듈이며 `process.env.X` 를 정적으로 읽어 넘긴다.)
 */

/** 테스트 Supabase 프로젝트. 운영 프로젝트는 이 값과 다르다. */
export const TEST_SUPABASE_ORIGIN = 'https://mjawogjncaxksgjrxput.supabase.co';

export interface LocalTestServerEnv {
  NODE_ENV?: string;
  NAPUM_LOCAL_TEST_MFA_BYPASS?: string;
  NAPUM_LOCAL_WEB_HOST?: string;
  NEXT_PUBLIC_SUPABASE_URL?: string;
}

export function isLocalTestServer(env: LocalTestServerEnv): boolean {
  return env.NODE_ENV === 'development'
    && env.NAPUM_LOCAL_TEST_MFA_BYPASS === '1'
    && env.NAPUM_LOCAL_WEB_HOST === '127.0.0.1'
    && env.NEXT_PUBLIC_SUPABASE_URL === TEST_SUPABASE_ORIGIN;
}
