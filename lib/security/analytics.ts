import { sumRecordAmounts } from './finance.ts';
import type { Decision, LedgerEvent } from './workspace.ts';

export type Confirmation = 'pending' | 'confirmed' | 'disputed';
export type Period = { key: string; label: string; from?: string; to?: string };
export type Bucket = Period & { count: number; amount: string };

// Only current, non-cancelled records owned by this company contribute to charts.
// Apply ownership before following previous_id; unrelated input must never hide our records.
export function companyEvents(events: LedgerEvent[], companyId: string, side: 'buyer' | 'supplier' | 'either' = 'either') {
  const owned = events.filter(event => side === 'either'
    ? event.buyer_id === companyId || event.supplier_id === companyId
    : event[`${side}_id`] === companyId);
  const superseded = new Set(owned.flatMap(event => event.previous_id ? [event.previous_id] : []));
  return owned.filter(event => !superseded.has(event.id) && event.reason_code !== 'cancellation');
}

export function confirmationOf(decision?: Decision): Confirmation {
  return decision?.decision ?? 'pending';
}

export function validDate(value: string | null): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const timestamp = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
}

function dayOffset(day: string, offset: number) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + offset * 86400000).toISOString().slice(0, 10);
}

const SEOUL_DAY = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' });

/** 거래일·지급예정일은 한국 날짜다. UTC 날짜를 쓰면 자정~오전 9시에 '오늘'이 어제가 된다. */
export function seoulDay(timestamp: number = Date.now()): string {
  return SEOUL_DAY.format(timestamp);
}

/** YYYY-MM-DD 에 날짜 수를 더한다. 올바르지 않은 날짜는 그대로 돌려준다. */
export function shiftDay(day: string, days: number): string {
  return validDate(day) && Number.isSafeInteger(days) ? dayOffset(day, days) : day;
}

/** 두 날짜 사이의 날 수(to - from). 둘 중 하나라도 올바르지 않으면 null. */
export function daysBetween(from: string, to: string): number | null {
  if (!validDate(from) || !validDate(to)) return null;
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
}

export function inPeriod(day: string, period: Period) {
  return (!period.from || day >= period.from) && (!period.to || day <= period.to);
}

export function trendPeriods(today: string, interval: 'week' | 'month'): Period[] {
  if (!validDate(today)) throw new Error('집계 기준일이 올바르지 않습니다.');
  const date = new Date(`${today}T00:00:00Z`);
  const monday = dayOffset(today, -((date.getUTCDay() + 6) % 7));
  return Array.from({ length: interval === 'week' ? 8 : 6 }, (_, index) => {
    const from = interval === 'week' ? dayOffset(monday, (index - 7) * 7)
      : new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + index - 5, 1)).toISOString().slice(0, 10);
    const end = interval === 'week' ? dayOffset(from, 6)
      : new Date(Date.UTC(Number(from.slice(0, 4)), Number(from.slice(5, 7)), 0)).toISOString().slice(0, 10);
    const to = end > today ? today : end;
    return { key: from, from, to, label: interval === 'week' ? `${Number(from.slice(5, 7))}.${Number(from.slice(8))}` : `${Number(from.slice(5, 7))}월` };
  });
}

export function duePeriods(today: string): Period[] {
  if (!validDate(today)) throw new Error('집계 기준일이 올바르지 않습니다.');
  return [
    { key: 'past', label: '기준일 이전', to: dayOffset(today, -1) },
    { key: 'week', label: '오늘 ~ 7일 후', from: today, to: dayOffset(today, 7) },
    { key: 'month', label: '8 ~ 30일 후', from: dayOffset(today, 8), to: dayOffset(today, 30) },
    { key: 'later', label: '31일 후부터', from: dayOffset(today, 31) },
  ];
}

export function aggregatePeriods(events: LedgerEvent[], periods: Period[], field: 'delivered_on' | 'due_on'): Bucket[] {
  return periods.map(period => {
    const matches = events.filter(event => inPeriod(event[field], period));
    return { ...period, count: matches.length, amount: sumRecordAmounts(matches.map(event => event.amount)) };
  });
}

export function confirmationBuckets(events: LedgerEvent[], decisions: Map<string, Decision>): Bucket[] {
  return ([['pending', '확인 대기'], ['confirmed', '확인 완료'], ['disputed', '이의 제기']] as const).map(([key, label]) => {
    const matches = events.filter(event => confirmationOf(decisions.get(event.id)) === key);
    return { key, label, count: matches.length, amount: sumRecordAmounts(matches.map(event => event.amount)) };
  });
}

// The exact total stays a decimal string. Only the bounded visual ratio becomes a Number.
export function relativeSizes(amounts: string[]): number[] {
  const scaled = amounts.map(value => {
    if (!/^\d+(\.\d{1,4})?$/.test(value)) throw new Error('집계 금액이 올바르지 않습니다.');
    const [whole, fraction = ''] = value.split('.');
    return BigInt(whole) * 10000n + BigInt(fraction.padEnd(4, '0'));
  });
  const maximum = scaled.reduce((max, value) => value > max ? value : max, 0n);
  return scaled.map(value => maximum === 0n ? 0 : Number(value * 10000n / maximum) / 100);
}

export function deliveryFilter(params: Pick<URLSearchParams, 'get'>): { confirmation?: Confirmation; from?: string; to?: string } {
  const status = params.get('confirmation');
  const from = params.get('from');
  const to = params.get('to');
  const datesValid = (!from || validDate(from)) && (!to || validDate(to)) && (!from || !to || from <= to);
  return {
    confirmation: status === 'pending' || status === 'confirmed' || status === 'disputed' ? status : undefined,
    ...(datesValid ? { from: from || undefined, to: to || undefined } : {}),
  };
}
