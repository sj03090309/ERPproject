/** 가져온 줄의 부가세를 뺀 금액. 고친 줄은 원래 셀(고쳐도 그대로 남는다)의 비율로 알 수 있을 때만 쓴다. */
import { scaledMoney, unscaleMoney } from '../security/finance.ts';
import type { CurrentImportRow } from './records.ts';

export function supplyAmountOf({ batch, row }: CurrentImportRow): string | null {
  const { mapping, headers } = batch;
  const cell = (column: number) => {
    const value = column >= 0 ? (row.cells[column] ?? '').replaceAll(',', '').trim() : '';
    return /^(0|[1-9]\d{0,19})(\.\d{1,4})?$/.test(value) ? scaledMoney(value) : null;
  };
  const supply = cell(mapping.amountMode === 'supply_vat' ? mapping.amount : headers.indexOf('공급가액'));
  if (supply === null) return null;
  if (!row.amendment) return unscaleMoney(supply);
  const vat = mapping.amountMode === 'supply_vat' ? cell(mapping.vat) : null;
  const total = mapping.amountMode === 'supply_vat' ? (vat === null ? null : supply + vat) : cell(mapping.amount);
  const amount = scaledMoney(row.record.amount);
  if (total === null) return null;
  if (amount === total) return unscaleMoney(supply);
  // 영세율·면세(합계 = 공급가액)와 세율 10% 만 새 금액에서 되짚는다.
  if (total === supply) return unscaleMoney(amount);
  return total * 10n === supply * 11n && (amount * 10n) % 11n === 0n ? unscaleMoney(amount * 10n / 11n) : null;
}
