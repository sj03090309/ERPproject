/** 수금 기록과 결제일이 지난 금액(연체 기간별). 기기 장부만 읽고 서버로 보내지 않는다. */
import { daysBetween, validDate } from '../security/analytics.ts';
import { scaledMoney, unscaleMoney } from '../security/finance.ts';
import { TAX_INVOICE_SHEET } from './sheets.ts';
import { multiplyMoney } from '../security/workspace.ts';
import { deliveryAmount, pairInvoice, sameMonthDeliveries, type InvoiceAmounts } from './pairing.ts';
import { currentDeliveries, currentImportRows, type CurrentImportRow } from './records.ts';
import { supplyAmountOf } from './supply.ts';
import type { VaultData, LocalPayment } from './vault.ts';

export interface Receivable {
  id: string; partnerName: string; buyerNumber: string; label: string;
  date: string; dueDate: string; amount: string; paid: string; outstanding: string;
  /** 결제일이 지난 날 수. 아직 지나지 않았으면 0. */
  overdueDays: number; payments: LocalPayment[];
  /** 금액을 어떻게 잡았는지, 또는 겹쳤을 수 있다는 안내. 없으면 빈 문자열. */
  notice: string;
}

export function receivables(data: VaultData, today: string): Receivable[] {
  const payments = data.payments ?? [];
  const build = (base: Omit<Receivable, 'paid' | 'outstanding' | 'overdueDays' | 'payments' | 'notice'>, lineage: string[], notice = ''): Receivable => {
    const own = payments.filter(payment => lineage.includes(payment.recordId));
    const paid = own.reduce((sum, payment) => sum + scaledMoney(payment.amount), 0n);
    const left = scaledMoney(base.amount) - paid;
    const late = daysBetween(base.dueDate, today) ?? 0;
    // 고쳐서 금액이 줄어 더 많이 받은 것이 되면 남은 금액은 0 이다.
    return { ...base, paid: unscaleMoney(paid), outstanding: unscaleMoney(left > 0n ? left : 0n), overdueDays: left > 0n && late > 0 ? late : 0, payments: own, notice };
  };
  const partners = new Map(data.partners.map(partner => [partner.id, partner]));
  const byNumber = new Map(data.partners.filter(partner => partner.businessNumber).map(partner => [partner.businessNumber, partner.name]));
  const items = new Map(data.items.map(item => [item.id, item.name]));
  const numbers = new Map(data.partners.map(partner => [partner.id, partner.businessNumber]));
  const numberOf = (partnerId: string | null) => partnerId ? numbers.get(partnerId) : undefined;
  const deliveries = currentDeliveries(data);
  const rows = currentImportRows(data);
  const amountsOf = (entry: CurrentImportRow): InvoiceAmounts | null => {
    const supply = supplyAmountOf(entry);
    return supply === null ? null : { buyerNumber: entry.row.record.buyerNumber, issuedOn: entry.row.record.deliveredOn, total: scaledMoney(entry.row.record.amount), supply: scaledMoney(supply) };
  };
  // 짝지은 계산서: 납품이 남아 있으면 납품 한 줄로 세고(공급가액으로 적은 납품에는 세액을 더한다), 납품이 모두 취소되면 계산서를 센다.
  const amounts = new Map<string, bigint>();
  const notices = new Map<string, string>();
  const used = new Set<string>();
  const covered = new Set<string>();
  const free = () => deliveries.filter(entry => !used.has(entry.transaction.id));
  for (const entry of rows) {
    const pairedIds = entry.row.status === 'held' ? entry.row.pairedIds : undefined;
    const invoice = pairedIds ? amountsOf(entry) : null;
    if (!pairedIds || !invoice) continue;
    let pairs = free().filter(delivery => delivery.lineage.some(id => pairedIds.includes(id)));
    // 취소하고 다시 적은 납품이 있으면 그것과 다시 짝짓는다.
    if (!pairs.length) pairs = pairInvoice(invoice, sameMonthDeliveries(invoice, free(), numberOf));
    if (!pairs.length) continue;
    covered.add(entry.row.record.id);
    for (const pair of pairs) used.add(pair.transaction.id);
    const sum = pairs.reduce((total, pair) => total + deliveryAmount(pair), 0n);
    if (sum !== invoice.supply || invoice.total <= sum) continue;
    let rest = invoice.total;
    pairs.forEach((pair, index) => {
      const amount = index === pairs.length - 1 ? rest : deliveryAmount(pair) * invoice.total / sum;
      rest -= amount;
      amounts.set(pair.transaction.id, amount);
      notices.set(pair.transaction.id, '세금계산서의 세액을 더한 금액이에요.');
    });
  }
  // 계산서를 먼저 넣고 납품을 따로 적은 경우처럼, 두 번 잡혔을 수 있는 것을 알린다.
  for (const entry of rows) {
    if (entry.row.status === 'held' || entry.batch.sheet !== TAX_INVOICE_SHEET) continue;
    const invoice = amountsOf(entry);
    if (!invoice) continue;
    for (const pair of pairInvoice(invoice, sameMonthDeliveries(invoice, free(), numberOf))) notices.set(pair.transaction.id, '같은 금액의 세금계산서가 따로 잡혀 있어요. 같은 거래면 거래 목록에서 하나를 빼거나 취소해 주세요.');
  }
  const manual = deliveries.map(({ transaction, lineage }) => {
    const partner = transaction.partnerId ? partners.get(transaction.partnerId) : undefined;
    const amount = amounts.get(transaction.id);
    return build({
      id: transaction.id, partnerName: partner?.name ?? '거래처 없음', buyerNumber: partner?.businessNumber ?? '', label: items.get(transaction.itemId) ?? '품목 없음',
      date: transaction.date, dueDate: transaction.dueDate, amount: amount === undefined ? multiplyMoney(transaction.quantity, transaction.unitPrice) : unscaleMoney(amount),
    }, lineage, notices.get(transaction.id));
  });
  // 사람이 빼 둔 줄과 납품에 이미 잡힌 계산서는 받을 돈에 넣지 않는다.
  const imported = rows.filter(({ row }) => !covered.has(row.record.id) && (row.status !== 'held' || row.pairedIds)).map(({ batch, row, lineage }) => build({
    id: row.record.id, partnerName: byNumber.get(row.record.buyerNumber) ?? row.record.buyerNumber, buyerNumber: row.record.buyerNumber,
    label: `거래번호 ${row.cells[batch.mapping.invoice] ?? ''}`, date: row.record.deliveredOn, dueDate: row.record.dueOn, amount: row.record.amount,
  }, [...lineage, ...row.pairedIds ?? []], row.status === 'held' ? '짝지은 납품이 취소돼 세금계산서 금액으로 세요.' : ''));
  return [...manual, ...imported].toSorted((a, b) => a.dueDate.localeCompare(b.dueDate) || a.id.localeCompare(b.id));
}

/** 취소한 거래 등에 남아 어느 줄에도 보이지 않는 수금 기록. 지울 수 있게 따로 보여 준다. */
export function orphanPayments(data: VaultData, rows: Receivable[]): LocalPayment[] {
  const shown = new Set(rows.flatMap(row => row.payments.map(payment => payment.id)));
  return (data.payments ?? []).filter(payment => !shown.has(payment.id));
}

export const AGING_BUCKETS = [
  { key: 'not_due', label: '결제일 전', min: 0, max: 0 },
  { key: 'd30', label: '1~30일 지남', min: 1, max: 30 },
  { key: 'd60', label: '31~60일 지남', min: 31, max: 60 },
  { key: 'd90', label: '61~90일 지남', min: 61, max: 90 },
  { key: 'over', label: '91일 넘게', min: 91, max: Infinity },
] as const;

export function agingBuckets(rows: Receivable[]) {
  const open = rows.filter(row => scaledMoney(row.outstanding) > 0n);
  return AGING_BUCKETS.map(bucket => {
    const matches = open.filter(row => row.overdueDays >= bucket.min && row.overdueDays <= bucket.max);
    return { key: bucket.key, label: bucket.label, count: matches.length, amount: unscaleMoney(matches.reduce((sum, row) => sum + scaledMoney(row.outstanding), 0n)) };
  });
}

export function addPayment(data: VaultData, recordId: string, input: { amount: string; paidOn: string }, today: string): VaultData {
  const row = receivables(data, today).find(receivable => receivable.id === recordId);
  if (!row) throw new Error('거래를 찾지 못했어요. 목록을 다시 확인해 주세요.');
  const amount = input.amount.replaceAll(',', '').trim();
  if (!/^(0|[1-9]\d{0,19})(\.\d{1,4})?$/.test(amount) || scaledMoney(amount) <= 0n) throw new Error('받은 금액은 0보다 큰 숫자로 적어 주세요.');
  if (scaledMoney(amount) > scaledMoney(row.outstanding)) throw new Error('남은 금액보다 많이 적을 수 없어요.');
  if (!validDate(input.paidOn) || input.paidOn > today) throw new Error('받은 날짜는 오늘이거나 그 전이어야 해요.');
  const payment: LocalPayment = { id: crypto.randomUUID(), recordId, amount, paidOn: input.paidOn, createdAt: new Date().toISOString() };
  return { ...data, payments: [...(data.payments ?? []), payment] };
}

export function removePayment(data: VaultData, paymentId: string): VaultData {
  const next = (data.payments ?? []).filter(payment => payment.id !== paymentId);
  if (next.length === (data.payments ?? []).length) throw new Error('수금 기록을 찾지 못했어요.');
  if (next.length) return { ...data, payments: next };
  const rest = { ...data };
  delete rest.payments;
  return rest;
}
