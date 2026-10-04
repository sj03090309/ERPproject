// 사업자등록번호 검증. 화면(브라우저)과 서버 검증이 같은 규칙을 쓰도록 작은 순수 모듈로 둔다.
const BRN_WEIGHTS = [1, 3, 7, 1, 3, 7, 1, 3, 5];

/** 국세청 사업자등록번호 체크디짓 검증 */
export function isValidBusinessRegistrationNumber(value: string): boolean {
  const digits = value.replace(/\D/g, '');
  if (!/^\d{10}$/.test(digits)) return false;

  const numbers = [...digits].map(Number);
  let sum = 0;
  for (let index = 0; index < 9; index += 1) {
    sum += numbers[index] * BRN_WEIGHTS[index];
  }
  sum += Math.floor((numbers[8] * 5) / 10);

  return (10 - (sum % 10)) % 10 === numbers[9];
}
