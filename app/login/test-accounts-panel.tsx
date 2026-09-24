'use client';

import { useState } from 'react';

/**
 * 로그인 화면용 테스트 계정 목록. 서버(page.tsx)가 로컬 테스트 서버라고 판정한 경우에만
 * 계정을 넘겨준다. 운영에서는 빈 배열이 오므로 이 컴포넌트는 아무것도 그리지 않고,
 * 비밀번호도 브라우저로 전송되지 않는다.
 */
export interface TestAccountOption {
  email: string;
  password: string;
  company: string;
  companyType: 'supplier' | 'buyer' | 'financial_institution';
  role: 'admin' | 'staff';
  purpose: string;
}

const COMPANY_TYPE: Record<TestAccountOption['companyType'], string> = {
  supplier: '협력사',
  buyer: '구매기업',
  financial_institution: '금융기관',
};

const ROLE: Record<TestAccountOption['role'], string> = {
  admin: '관리자',
  staff: '담당자',
};

export function TestAccountsPanel({
  accounts,
  onPick,
}: {
  accounts: TestAccountOption[];
  onPick: (account: TestAccountOption) => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);

  if (accounts.length === 0) return null;

  return (
    <section className="test-accounts" aria-labelledby="test-accounts-title">
      <header className="test-accounts-head">
        <h2 id="test-accounts-title">테스트 계정</h2>
        <span className="test-accounts-badge">테스트 서버에서만 보여요</span>
      </header>
      <p className="test-accounts-note">
        누르면 아이디와 비밀번호가 위 칸에 들어갑니다. 이 계정들은 테스트 서버에만 있고, 실제
        서비스에서는 로그인되지 않습니다.
      </p>

      <ul className="test-accounts-list">
        {accounts.map((account) => {
          const isPicked = picked === account.email;
          return (
            <li key={account.email}>
              <button
                type="button"
                className="test-account"
                aria-pressed={isPicked}
                aria-label={`${account.company} ${ROLE[account.role]} 계정(${account.email})으로 로그인 정보 입력`}
                onClick={() => {
                  setPicked(account.email);
                  onPick(account);
                }}
              >
                <span className="test-account-who">
                  <strong>{account.company}</strong>
                  <span>
                    {COMPANY_TYPE[account.companyType]} {ROLE[account.role]}
                  </span>
                </span>
                <span className="test-account-purpose">{account.purpose}</span>
                <span className="test-account-cred">
                  <span className="test-account-label">아이디</span>
                  <code>{account.email}</code>
                </span>
                <span className="test-account-cred">
                  <span className="test-account-label">비밀번호</span>
                  <code>{account.password}</code>
                </span>
                <span className="test-account-action" aria-hidden="true">
                  {isPicked ? '입력됨' : '입력'}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
