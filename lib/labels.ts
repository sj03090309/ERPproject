/**
 * 화면에 보이는 말. 전문 용어 대신 누구나 아는 말을 쓴다(2026-10-04 쉬운 화면).
 * 서버·파일 형식의 값(confirmed, disputed 등)은 그대로 두고 화면 글자만 여기서 바꾼다. iOS 앱도 같은 말을 쓴다.
 */
import type { Tone } from '@/components/ui';

export type ConfirmationKey = 'pending' | 'confirmed' | 'disputed';
export const CONFIRMATION_LABEL: Record<ConfirmationKey, string> = { pending: '확인 전', confirmed: '확인 완료', disputed: '문제 있음' };
export const CONFIRMATION_TONE: Record<ConfirmationKey, Tone> = { pending: 'warn', confirmed: 'ok', disputed: 'danger' };

/** 구매기업이 고르는 확인 결과. 첫째가 '맞아요', 나머지는 문제의 종류다. */
export const DECISION_REASONS = [
  { value: 'accepted', label: '맞아요' },
  { value: 'amount', label: '금액이 달라요' },
  { value: 'date', label: '날짜가 달라요' },
  { value: 'not_received', label: '물건을 받지 못했어요' },
  { value: 'other', label: '다른 문제가 있어요' },
] as const;
export const DECISION_REASON_LABEL: Record<string, string> = Object.fromEntries(DECISION_REASONS.map(reason => [reason.value, reason.label]));

/** 2026-10-04 → '10월 4일'. 올해가 아니면 연도를 붙인다. 날짜가 아니면 그대로 돌려준다. */
export function shortDate(day: string, thisYear: string = new Date().getFullYear().toString()): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return day;
  const [, year, month, date] = match;
  return `${year === thisYear ? '' : `${year}년 `}${Number(month)}월 ${Number(date)}일`;
}
