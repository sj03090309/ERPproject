/** 발주–납품–세금계산서 대조. 기기 장부만 읽고 서버로 보내지 않는다. */
import { validDate } from '../security/analytics.ts';
import { scaledMoney, unscaleMoney } from '../security/finance.ts';
import { multiplyMoney } from '../security/workspace.ts';
import { currentDeliveries, currentImportRows, type CurrentDelivery, type CurrentImportRow } from './records.ts';
import { supplyAmountOf } from './supply.ts';
import { scaledQuantity, type VaultData, type LocalOrder } from './vault.ts';

export { supplyAmountOf };

export interface OrderCandidates { deliveries: CurrentDelivery[]; invoices: CurrentImportRow[] }
/** 이 발주에 연결할 수 있는 것: 같은 거래처·품목의 납품, 같은 사업자번호의 세금계산서. 다른 발주에 연결한 것은 뺀다. */
export function orderCandidates(data: VaultData, order: LocalOrder): OrderCandidates {
  const taken = new Set((data.orders ?? []).filter(other => other.id !== order.id).flatMap(other => [...other.deliveryIds, ...other.invoiceIds]));
  const number = data.partners.find(partner => partner.id === order.partnerId)?.businessNumber;
  return {
    deliveries: currentDeliveries(data).filter(({ transaction, lineage }) => transaction.partnerId === order.partnerId && transaction.itemId === order.itemId && !lineage.some(id => taken.has(id))),
    // 이미 연결한 계산서는 고쳐서 공급가액을 알 수 없게 돼도 목록에 남긴다. 저장할 때 말없이 빠지지 않게 한다.
    invoices: currentImportRows(data).filter(entry => !!number && entry.row.record.buyerNumber === number
      && (supplyAmountOf(entry) !== null || entry.lineage.some(id => order.invoiceIds.includes(id))) && !entry.lineage.some(id => taken.has(id))),
  };
}

export type MatchCode = 'no_delivery' | 'short' | 'over' | 'price' | 'no_invoice' | 'invoice' | 'matched';
export interface OrderMatch {
  code: MatchCode; label: string; detail: string;
  orderedAmount: string; deliveredQuantity: string; deliveredAmount: string; invoicedAmount: string;
  deliveries: CurrentDelivery[]; invoices: CurrentImportRow[];
}
const MATCH_TEXT: Record<MatchCode, [string, string]> = {
  no_delivery: ['납품 전', '연결한 납품이 없어요. 납품을 기록한 뒤 연결해 주세요.'],
  short: ['납품 부족', '발주 수량보다 적게 납품했어요.'],
  over: ['초과 납품', '발주 수량보다 많이 납품했어요.'],
  price: ['금액 다름', '수량은 맞지만 납품 금액이 발주 금액과 달라요. 단가를 확인해 주세요.'],
  no_invoice: ['세금계산서 없음', '발주와 납품이 맞아요. 세금계산서를 연결해 주세요.'],
  invoice: ['계산서 금액 다름', '세금계산서 공급가액이 납품 금액과 달라요.'],
  matched: ['일치', '발주, 납품, 세금계산서가 모두 맞아요.'],
};

export function matchOrder(data: VaultData, order: LocalOrder): OrderMatch {
  const linkedDeliveries = new Set(order.deliveryIds);
  const linkedInvoices = new Set(order.invoiceIds);
  // 연결한 뒤 고치면 lineage 로 최신 기록을 따라가고, 취소하면 목록에서 빠진다.
  const deliveries = currentDeliveries(data).filter(({ lineage }) => lineage.some(id => linkedDeliveries.has(id)));
  const invoices = currentImportRows(data).filter(({ lineage }) => lineage.some(id => linkedInvoices.has(id)));
  const orderedAmount = multiplyMoney(order.quantity, order.unitPrice);
  const quantity = deliveries.reduce((sum, { transaction }) => sum + scaledQuantity(transaction.quantity), 0n);
  const delivered = deliveries.reduce((sum, { transaction }) => sum + scaledMoney(multiplyMoney(transaction.quantity, transaction.unitPrice)), 0n);
  const supplies = invoices.map(supplyAmountOf);
  const invoiced = supplies.reduce((sum, value) => sum + (value ? scaledMoney(value) : 0n), 0n);
  const ordered = scaledQuantity(order.quantity);
  const code: MatchCode = !deliveries.length ? 'no_delivery'
    : quantity < ordered ? 'short'
    : quantity > ordered ? 'over'
    : delivered !== scaledMoney(orderedAmount) ? 'price'
    : !invoices.length ? 'no_invoice'
    : invoiced !== delivered || supplies.includes(null) ? 'invoice'
    : 'matched';
  return {
    code, label: MATCH_TEXT[code][0], detail: MATCH_TEXT[code][1], orderedAmount,
    deliveredQuantity: unscaleMoney(quantity).replace(/\.?0+$/, ''), deliveredAmount: unscaleMoney(delivered), invoicedAmount: unscaleMoney(invoiced),
    deliveries, invoices,
  };
}

export function addOrder(data: VaultData, input: { number: string; partnerId: string; itemId: string; quantity: string; unitPrice: string; date: string }): VaultData {
  const number = input.number.trim();
  if (!number) throw new Error('발주 번호를 적어 주세요.');
  if (!data.partners.some(partner => partner.id === input.partnerId)) throw new Error('발주한 거래처를 골라 주세요.');
  if (!data.items.some(item => item.id === input.itemId)) throw new Error('품목을 골라 주세요.');
  multiplyMoney(input.quantity, input.unitPrice);
  if (scaledQuantity(input.quantity) <= 0n) throw new Error('수량은 0보다 커야 해요.');
  if (!validDate(input.date)) throw new Error('발주일을 확인해 주세요.');
  if ((data.orders ?? []).some(order => order.partnerId === input.partnerId && order.itemId === input.itemId && order.number === number)) throw new Error('같은 번호의 발주가 이미 있어요.');
  const order: LocalOrder = { id: crypto.randomUUID(), ...input, number, createdAt: new Date().toISOString(), deliveryIds: [], invoiceIds: [] };
  return { ...data, orders: [...(data.orders ?? []), order] };
}

export function linkOrder(data: VaultData, orderId: string, deliveryIds: string[], invoiceIds: string[]): VaultData {
  const order = (data.orders ?? []).find(row => row.id === orderId);
  if (!order) throw new Error('발주를 찾지 못했어요.');
  const candidates = orderCandidates(data, order);
  const allowedDeliveries = new Set(candidates.deliveries.map(entry => entry.transaction.id));
  const allowedInvoices = new Set(candidates.invoices.map(entry => entry.row.record.id));
  if (deliveryIds.some(id => !allowedDeliveries.has(id)) || invoiceIds.some(id => !allowedInvoices.has(id))) throw new Error('연결할 수 없는 기록이 있어요. 목록을 다시 확인해 주세요.');
  return { ...data, orders: data.orders!.map(row => row.id === orderId ? { ...row, deliveryIds: [...new Set(deliveryIds)], invoiceIds: [...new Set(invoiceIds)] } : row) };
}

export function removeOrder(data: VaultData, orderId: string): VaultData {
  const next = (data.orders ?? []).filter(order => order.id !== orderId);
  if (next.length === (data.orders ?? []).length) throw new Error('발주를 찾지 못했어요.');
  if (next.length) return { ...data, orders: next };
  const rest = { ...data };
  delete rest.orders;
  return rest;
}
