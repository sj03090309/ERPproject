import 'server-only';
import { isLocalTestServer } from './local-test-server.ts';

export interface TestAccount {
  email: string;
  /** 저장소에는 없다. 로컬 환경 변수 ERP_TEST_PASSWORD 에서 읽는다. */
  password: string;
  company: string;
  companyType: 'supplier' | 'buyer' | 'financial_institution';
  role: 'admin' | 'staff';
  /** 이 계정으로 무엇을 확인할 수 있는지 */
  purpose: string;
}

/**
 * 테스트 Supabase 프로젝트(mjawogjncaxksgjrxput)에만 있는 합성 계정.
 *
 * - 운영 프로젝트에는 이 계정들이 존재하지 않는다. 운영 화면에 입력해도
 *   로그인되지 않는다.
 * - 비밀번호는 저장소에 두지 않는다. 내 컴퓨터의 .env.local 에 `ERP_TEST_PASSWORD=...` 를 적어 두면 읽는다.
 *   값이 없으면 계정 목록을 보여주지 않는다. 실제 DB 해시와의 대조는 `npm run test:server:accounts` 가 한다.
 * - 이 목록은 `server-only` 라 클라이언트 번들에 들어가지 않는다. 화면에 내보내는 것은
 *   localTestAccounts() 뿐이며, 로컬 테스트 서버가 아니면 빈 배열을 돌려준다.
 */
const LOCAL_TEST_ACCOUNTS: readonly Omit<TestAccount, 'password'>[] = [
  {
    email: 'supplier@erp.test',
    company: '(주)한빛정밀',
    companyType: 'supplier',
    role: 'admin',
    purpose: '납품 기록 · 증빙 · 제출 자료',
  },
  {
    email: 'staff@erp.test',
    company: '(주)한빛정밀',
    companyType: 'supplier',
    role: 'staff',
    purpose: '관리자 권한 없는 담당자 화면',
  },
  {
    email: 'buyer@erp.test',
    company: '대성모빌리티(주)',
    companyType: 'buyer',
    role: 'admin',
    purpose: '받은 납품 확인 · 이의제기',
  },
  {
    email: 'bank@erp.test',
    company: '한국상생은행',
    companyType: 'financial_institution',
    role: 'admin',
    // 금융기관 기능은 0054 에서 종료되었다. 로그인은 되지만 안내 화면만 나온다.
    purpose: '종료된 금융기관 기능이 막혀 있는지 확인',
  },
];

/**
 * 로컬 테스트 서버일 때만 테스트 계정을 돌려준다. 그 밖의 환경(운영 배포 포함)에서는 항상 빈 배열이다.
 * 판정은 MFA 예외와 같은 isLocalTestServer() 하나를 쓴다.
 */
export function localTestAccounts(): TestAccount[] {
  const enabled = isLocalTestServer({
    NODE_ENV: process.env.NODE_ENV,
    NAPUM_LOCAL_TEST_MFA_BYPASS: process.env.NAPUM_LOCAL_TEST_MFA_BYPASS,
    NAPUM_LOCAL_WEB_HOST: process.env.NAPUM_LOCAL_WEB_HOST,
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
  });

  const password = process.env.ERP_TEST_PASSWORD;
  if (!enabled || !password) return [];

  // 호출한 쪽이 목록을 고쳐도 원본에 영향이 없도록 복사해서 넘긴다
  return LOCAL_TEST_ACCOUNTS.map((account) => ({ ...account, password }));
}
