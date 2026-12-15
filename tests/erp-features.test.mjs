import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DOMParser } from '@xmldom/xmldom';
import { addPayment, removePayment, receivables, agingBuckets, orphanPayments } from '../lib/local/receivables.ts';
import { supplyAmountOf } from '../lib/local/supply.ts';
import { correctImportedRow } from '../lib/local/imports.ts';
import { addOrder, linkOrder, matchOrder, orderCandidates, removeOrder } from '../lib/local/orders.ts';
import { parseTaxInvoiceXml, prepareTaxInvoices } from '../lib/local/tax-invoice.ts';
import { masterUsage, removeMaster } from '../lib/local/masters.ts';
import { createVault, sealVault, openVault, emptyVault, vaultDataSchema } from '../lib/local/vault.ts';
globalThis.DOMParser = DOMParser;

const TODAY = '2026-12-15';
const SUPPLIER = '1234567891';
const BUYER = '9992223331';

function base() {
  const data = emptyVault(randomUUID());
  const item = { id: randomUUID(), name: '브레이크 패드', code: '', unit: 'EA', spec: '' };
  const partner = { id: randomUUID(), name: '대성모빌리티', businessNumber: BUYER, contact: '', terms: '' };
  data.items.push(item);
  data.partners.push(partner);
  return { data, item, partner };
}
function delivery(context, extra = {}) {
  const tx = { id: randomUUID(), itemId: context.item.id, partnerId: context.partner.id, kind: 'outbound', quantity: '10', unitPrice: '1000', date: '2026-10-01', dueDate: '2026-10-31', memo: '', reason: '',
    previousId: null, reasonCode: 'initial', nonce: 'n'.repeat(44), attachments: [], createdAt: '2026-10-01T00:00:00.000Z', published: true, ...extra };
  context.data.transactions.push(tx);
  return tx;
}
function xml({ supplier = SUPPLIER, buyer = BUYER, supply = 10000, tax = 1000, total = supply + tax, id = '202612010000000000000001', type = '0101', amend = '', date = '20261201' } = {}) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<TaxInvoice xmlns="urn:kr:or:kec:standard:Tax:ReusableAggregateBusinessInformationEntitySchemaModule:1:0">
  <TaxInvoiceDocument><IssueID>${id}</IssueID><TypeCode>${type}</TypeCode>${amend ? `<AmendmentStatusCode>${amend}</AmendmentStatusCode>` : ''}<IssueDateTime>${date}</IssueDateTime></TaxInvoiceDocument>
  <TaxInvoiceTradeSettlement>
    <InvoicerParty><ID>${supplier}</ID><NameText>한빛정밀</NameText></InvoicerParty>
    <InvoiceeParty><ID>${buyer}</ID><NameText>대성모빌리티</NameText></InvoiceeParty>
    <SpecifiedMonetarySummation><ChargeTotalAmount>${supply}</ChargeTotalAmount><TaxTotalAmount>${tax}</TaxTotalAmount><GrandTotalAmount>${total}</GrandTotalAmount></SpecifiedMonetarySummation>
  </TaxInvoiceTradeSettlement>
  <TaxInvoiceTradeLineItem><SequenceNumeric>1</SequenceNumeric><NameText>브레이크 패드</NameText><InvoiceAmount>${supply}</InvoiceAmount></TaxInvoiceTradeLineItem>
  <TaxInvoiceTradeLineItem><SequenceNumeric>2</SequenceNumeric><NameText>볼트</NameText><InvoiceAmount>0</InvoiceAmount></TaxInvoiceTradeLineItem>
</TaxInvoice>`;
}
const file = (text, name = 'invoice.xml') => new File([text], name, { type: 'application/xml' });

test('수금은 남은 금액까지만 적고, 결제일이 지난 금액을 기간별로 나눈다', () => {
  const context = base();
  const old = delivery(context);
  delivery(context, { quantity: '1', dueDate: '2026-12-31' });
  let data = context.data;
  assert.deepEqual(agingBuckets(receivables(data, TODAY)).map(b => [b.key, b.count, b.amount]),
    [['not_due', 1, '1000.0000'], ['d30', 0, '0.0000'], ['d60', 1, '10000.0000'], ['d90', 0, '0.0000'], ['over', 0, '0.0000']]);
  assert.throws(() => addPayment(data, old.id, { amount: '10001', paidOn: TODAY }, TODAY), /남은 금액/);
  assert.throws(() => addPayment(data, old.id, { amount: '0', paidOn: TODAY }, TODAY), /0보다/);
  assert.throws(() => addPayment(data, old.id, { amount: '1', paidOn: '2026-12-16' }, TODAY), /받은 날짜/);
  data = addPayment(data, old.id, { amount: '4,000', paidOn: TODAY }, TODAY);
  assert.equal(receivables(data, TODAY).find(r => r.id === old.id).outstanding, '6000.0000');
  data = addPayment(data, old.id, { amount: '6000', paidOn: TODAY }, TODAY);
  const done = receivables(data, TODAY).find(r => r.id === old.id);
  assert.equal(done.outstanding, '0.0000');
  assert.equal(done.overdueDays, 0);
  data = removePayment(removePayment(data, data.payments[0].id), data.payments[1].id);
  assert.ok(!('payments' in data), '비면 키를 남기지 않는다');
});

test('고친 거래에는 예전 수금이 이어지고, 취소한 거래는 받을 돈에서 빠진다', () => {
  const context = base();
  const first = delivery(context);
  let data = addPayment(context.data, first.id, { amount: '3000', paidOn: TODAY }, TODAY);
  const fixed = delivery({ ...context, data }, { quantity: '2', previousId: first.id, reasonCode: 'correction', reason: '수량' });
  const rows = receivables(data, TODAY);
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].id, rows[0].paid, rows[0].outstanding], [fixed.id, '3000.0000', '0.0000']);
  delivery({ ...context, data }, { previousId: fixed.id, reasonCode: 'cancellation', reason: '취소' });
  assert.equal(receivables(data, TODAY).length, 0);
});

test('전자세금계산서 XML 을 읽고, 발행자·수정분·금액 불일치·외부 정의를 거른다', async () => {
  const encode = text => new TextEncoder().encode(text);
  const parsed = parseTaxInvoiceXml(encode(xml()));
  assert.deepEqual([parsed.supplierNumber, parsed.buyerNumber, parsed.issuedOn, parsed.supply, parsed.total, parsed.items], [SUPPLIER, BUYER, '2026-12-01', '10000', '11000', '브레이크 패드 외 1건']);
  assert.throws(() => parseTaxInvoiceXml(encode(xml({ total: 99999 }))), /합이 합계금액과/);
  assert.throws(() => parseTaxInvoiceXml(encode(xml({ amend: '01' }))), /수정세금계산서/);
  assert.throws(() => parseTaxInvoiceXml(encode(xml({ type: '0201' }))), /수정세금계산서/);
  assert.throws(() => parseTaxInvoiceXml(encode('<Invoice/>')), /전자세금계산서 XML 이 아니/);
  assert.throws(() => parseTaxInvoiceXml(encode('<!DOCTYPE a [<!ENTITY x "y">]><TaxInvoice/>')), /외부 정의/);
  const { data } = base();
  const result = await prepareTaxInvoices([file(xml()), file(xml({ supplier: BUYER, id: '202612010000000000000002' }), 'other.xml'), file('x', 'memo.txt')],
    { data, supplierNumber: SUPPLIER, paymentDays: 30, existing: [] });
  assert.equal(result.drafts.length, 1);
  assert.equal(result.failures.length, 2);
  const row = result.drafts[0].batch.rows[0];
  assert.equal(row.status, 'pending');
  assert.deepEqual([row.record.amount, row.record.deliveredOn, row.record.dueOn, row.record.buyerNumber], ['11000.0000', '2026-12-01', '2026-12-31', BUYER]);
  // 기기 상세(품목·상호·승인번호)는 서버로 보내는 값에 들어가지 않는다.
  assert.ok(!/브레이크|대성|202612010/.test(JSON.stringify(row.record)));
});

test('이미 적은 납품과 겹치는 세금계산서는 빼 두고, 같은 파일을 두 번 고르면 막는다', async () => {
  const context = base();
  delivery(context, { date: '2026-12-01', dueDate: '2026-12-31' });
  const options = { data: context.data, supplierNumber: SUPPLIER, paymentDays: 30, existing: [] };
  const { drafts } = await prepareTaxInvoices([file(xml()), file(xml(), 'copy.xml')], options);
  assert.equal(drafts[0].duplicateOfDelivery, true);
  assert.equal(drafts[0].batch.rows[0].status, 'held');
  assert.equal(drafts[1].batch.rows[0].status, 'blocked');
  context.data.imports.push(drafts[0].batch);
  assert.equal(receivables(context.data, TODAY).length, 1, '빼 둔 계산서는 받을 돈에 더하지 않는다');
});

test('발주, 납품, 세금계산서 3자 대조', async () => {
  const context = base();
  const tx = delivery(context, { quantity: '6', date: '2026-12-01', dueDate: '2026-12-31' });
  let data = addOrder(context.data, { number: 'PO-1', partnerId: context.partner.id, itemId: context.item.id, quantity: '10', unitPrice: '1000', date: '2026-11-20' });
  const id = data.orders[0].id;
  const match = () => matchOrder(data, data.orders[0]);
  assert.equal(match().code, 'no_delivery');
  data = linkOrder(data, id, [tx.id], []);
  assert.equal(match().code, 'short');
  const second = delivery({ ...context, data }, { quantity: '4', date: '2026-12-02', dueDate: '2026-12-31' });
  data = linkOrder(data, id, [tx.id, second.id], []);
  assert.equal(match().code, 'no_invoice');
  const { drafts } = await prepareTaxInvoices([file(xml())], { data, supplierNumber: SUPPLIER, paymentDays: 30, existing: [] });
  data = { ...data, imports: [drafts[0].batch] };
  const invoiceId = orderCandidates(data, data.orders[0]).invoices[0].row.record.id;
  data = linkOrder(data, id, [tx.id, second.id], [invoiceId]);
  assert.equal(match().code, 'matched');
  assert.deepEqual([match().orderedAmount, match().deliveredAmount, match().invoicedAmount], ['10000.0000', '10000.0000', '10000.0000']);
  // 납품을 고치면 연결이 최신 기록을 따라간다.
  delivery({ ...context, data }, { quantity: '5', date: '2026-12-02', previousId: second.id, reasonCode: 'correction' });
  assert.equal(match().code, 'over');
  // 다른 발주에 이미 연결한 것은 후보에서 빠지고 연결할 수 없다.
  data = addOrder(data, { number: 'PO-2', partnerId: context.partner.id, itemId: context.item.id, quantity: '1', unitPrice: '1000', date: '2026-11-20' });
  assert.equal(orderCandidates(data, data.orders[1]).deliveries.length, 0);
  assert.throws(() => linkOrder(data, data.orders[1].id, [tx.id], []), /연결할 수 없는/);
  assert.equal(masterUsage(data, 'partner', context.partner.id).orders, 2);
  assert.throws(() => removeMaster({ ...data, transactions: [] }, 'partner', context.partner.id), /발주 기록/);
  data = removeOrder(removeOrder(data, data.orders[1].id), id);
  assert.ok(!('orders' in data));
});

test('수금·발주 기록은 장부와 함께 암호화되고, 없는 장부에는 키가 생기지 않는다', async () => {
  const vault = await createVault(randomUUID(), 'erp-feature-passphrase-2026');
  assert.ok(!('payments' in vault.data) && !('orders' in vault.data));
  const context = base();
  context.data.companyId = vault.data.companyId;
  const tx = delivery(context);
  let data = addPayment(context.data, tx.id, { amount: '1000', paidOn: TODAY }, TODAY);
  data = addOrder(data, { number: 'PRIVATE-PO', partnerId: context.partner.id, itemId: context.item.id, quantity: '1', unitPrice: '1', date: TODAY });
  const envelope = await sealVault(vaultDataSchema.parse(data), vault.key, vault.envelope.salt, 1);
  assert.ok(!JSON.stringify(envelope).includes('PRIVATE-PO'));
  const restored = await openVault(envelope, data.companyId, 'erp-feature-passphrase-2026');
  assert.deepEqual([restored.data.payments, restored.data.orders], [data.payments, data.orders]);
});

const importAll = async (data, texts) => {
  const { drafts, failures } = await prepareTaxInvoices(texts.map((text, i) => file(text, `${i}-${randomUUID()}.xml`)), { data, supplierNumber: SUPPLIER, paymentDays: 30, existing: [] });
  assert.deepEqual(failures, []);
  data.imports.push(...drafts.map(draft => draft.batch));
  return drafts;
};
const amounts = data => receivables(data, TODAY).map(row => row.amount).toSorted();
const december = { date: '2026-12-01', dueDate: '2026-12-31' };

test('공급가액으로 적은 납품은 세금계산서의 세액을 더해 받는다', async () => {
  const context = base();
  const tx = delivery(context, december);
  await importAll(context.data, [xml()]);
  assert.deepEqual(amounts(context.data), ['11000.0000']);
  const data = addPayment(context.data, tx.id, { amount: '11000', paidOn: TODAY }, TODAY);
  assert.equal(receivables(data, TODAY)[0].outstanding, '0.0000');
});

test('월합계 계산서는 그달 납품 전체와 짝지어 두 배가 되지 않는다', async () => {
  const context = base();
  delivery(context, december);
  delivery(context, { ...december, date: '2026-12-05' });
  const [draft] = await importAll(context.data, [xml({ supply: 20000, tax: 2000 })]);
  assert.equal(draft.duplicateOfDelivery, true);
  assert.deepEqual(amounts(context.data), ['11000.0000', '11000.0000']);
});

test('짝이 없는 두 번째 계산서는 따로 받을 돈이 되고, 승인번호가 다르면 막지 않는다', async () => {
  const context = base();
  delivery(context, december);
  await importAll(context.data, [xml()]);
  const [second] = await importAll(context.data, [xml({ id: '202612010000000000000002' })]);
  assert.equal(second.batch.rows[0].status, 'pending');
  assert.deepEqual(amounts(context.data), ['11000.0000', '11000.0000']);
});

test('짝지은 납품이 취소되면 계산서가 남고, 다시 적으면 다시 짝짓는다', async () => {
  const context = base();
  const tx = delivery(context, december);
  await importAll(context.data, [xml()]);
  let data = addPayment(context.data, tx.id, { amount: '500', paidOn: TODAY }, TODAY);
  delivery({ ...context, data }, { ...december, previousId: tx.id, reasonCode: 'cancellation' });
  const [left] = receivables(data, TODAY);
  assert.deepEqual([left.amount, left.paid], ['11000.0000', '500.0000']);
  delivery({ ...context, data }, december);
  assert.deepEqual(amounts(data), ['11000.0000']);
  assert.equal(orphanPayments(data, receivables(data, TODAY)).length, 1, '취소한 거래의 수금은 지울 수 있게 남는다');
});

test('계산서를 먼저 넣고 같은 납품을 적으면 겹침을 알린다', async () => {
  const context = base();
  await importAll(context.data, [xml()]);
  delivery(context, december);
  const rows = receivables(context.data, TODAY);
  assert.equal(rows.length, 2);
  assert.ok(rows.some(row => /세금계산서가 따로/.test(row.notice)));
});

test('고친 계산서도 대조에 남고, 보내지 않기로 한 정정은 원래 거래를 지우지 않는다', async () => {
  const context = base();
  await importAll(context.data, [xml()]);
  const batch = context.data.imports[0];
  const row = batch.rows[0];
  row.status = 'registered';
  const fixed = await correctImportedRow(context.data.companyId, batch, row, { kind: 'correction', amount: '11000', date: '2026-12-02', due: '2026-12-31', reason: '날짜' });
  batch.rows.push(fixed);
  assert.equal(supplyAmountOf({ batch, row: fixed }), '10000.0000');
  batch.rows[1] = { ...fixed, record: { ...fixed.record, amount: '22000.0000' } };
  assert.equal(supplyAmountOf({ batch, row: batch.rows[1] }), '20000.0000');
  batch.rows[1] = { ...fixed, status: 'held' };
  assert.deepEqual(receivables(context.data, TODAY).map(r => [r.id, r.amount]), [[row.id, '11000.0000']]);
});
