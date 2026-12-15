/**
 * 직접 적은 납품과 전자세금계산서가 같은 거래인지 고르는 규칙. 가져올 때와 받을 돈을 셀 때 같은 규칙을 쓴다.
 * 같은 거래처·같은 달에서 금액(합계 또는 공급가액)이 같은 납품 1건, 없으면 그달 납품 전체의 합(월합계 계산서).
 */
import { scaledMoney } from '../security/finance.ts';
import { multiplyMoney } from '../security/workspace.ts';
import type { CurrentDelivery } from './records.ts';

export interface InvoiceAmounts { buyerNumber: string; issuedOn: string; total: bigint; supply: bigint }

export const deliveryAmount = ({ transaction }: CurrentDelivery) => scaledMoney(multiplyMoney(transaction.quantity, transaction.unitPrice));

export function sameMonthDeliveries(invoice: InvoiceAmounts, deliveries: CurrentDelivery[], numberOf: (partnerId: string | null) => string | undefined): CurrentDelivery[] {
  return deliveries.filter(({ transaction }) => numberOf(transaction.partnerId) === invoice.buyerNumber && transaction.date.slice(0, 7) === invoice.issuedOn.slice(0, 7));
}

export function pairInvoice(invoice: InvoiceAmounts, month: CurrentDelivery[]): CurrentDelivery[] {
  const fits = (amount: bigint) => amount === invoice.total || amount === invoice.supply;
  const day = (entry: CurrentDelivery) => Math.abs(Date.parse(entry.transaction.date) - Date.parse(invoice.issuedOn));
  const single = month.filter(entry => fits(deliveryAmount(entry))).toSorted((a, b) => day(a) - day(b))[0];
  if (single) return [single];
  return month.length > 1 && fits(month.reduce((sum, entry) => sum + deliveryAmount(entry), 0n)) ? month : [];
}
