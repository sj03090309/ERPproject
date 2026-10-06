/**
 * 개인정보 처리방침·이용약관에 공개하는 운영자 정보와 문서 판(版).
 *
 * 이 값은 법에 따라 공개하는 실제 정보다(개인정보 보호법 제30조 제1항 제6호). 임의 값으로 바꾸지 않는다.
 * 문서 내용을 바꾸면 판 날짜를 올리고, 가입할 때 동의한 약관 판(user_metadata.terms_version)과 비교할 수 있게 한다.
 */
export const LEGAL = {
  operator: '최상준',
  privacyOfficer: { name: '최상준', email: 'sangjun03090309@gmail.com' },
  privacyVersion: '2026-10-06',
  termsVersion: '2026-10-05',
  /** 거래·확인·정정·이용 기록 보관 기간(년). 기간이 지나면 운영자가 파기한다(docs/security/OPERATIONS.md). */
  recordRetentionYears: 3,
} as const;

/** '2026-10-05' → '2026년 10월 5일' */
export function legalDate(version: string): string {
  const [year, month, day] = version.split('-').map(Number);
  return `${year}년 ${month}월 ${day}일`;
}
