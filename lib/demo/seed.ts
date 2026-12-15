/** 체험 모드의 시작 자료. 날짜는 열어 본 날을 기준으로 만들어 연체·결제 예정이 늘 보이게 한다. */
import { bytesToBase64, sha256Hex } from '../crypto.ts';
import { shiftDay } from '../security/analytics.ts';
import type { Decision, LedgerEvent, PublicRecord } from '../security/workspace.ts';
import { emptyVault, publicRecord, type Attachment, type LocalTransaction, type VaultData } from '../local/vault.ts';
import { DEMO_BUYER, DEMO_SUPPLIER, DEMO_USER } from './ids.ts';

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const OTHER = { number: '5556667773', name: '세진오토(주)' };

export function demoEvent(record: PublicRecord, createdAt: string, eventHash: string): LedgerEvent {
  return {
    id: record.id, supplier_id: DEMO_SUPPLIER.id, supplier_number: DEMO_SUPPLIER.number,
    buyer_id: record.buyerNumber === DEMO_BUYER.number ? DEMO_BUYER.id : uid(999), buyer_number: record.buyerNumber,
    amount: record.amount, delivered_on: record.deliveredOn, due_on: record.dueOn, previous_id: record.previousId,
    reason_code: record.reasonCode, document_hash: record.documentHash, evidence_hashes: record.evidenceHashes,
    created_by: DEMO_USER, created_at: createdAt, event_hash: eventHash,
  };
}

export async function demoSeed(today: string): Promise<{ data: VaultData; events: LedgerEvent[]; decisions: Decision[] }> {
  const data = emptyVault(DEMO_SUPPLIER.id);
  const at = (day: string) => `${day}T00:00:00.000Z`;
  const bytes = new TextEncoder().encode('%PDF-1.4\n% MOARC demo statement. Synthetic data only.\n%%EOF\n');
  const statement: Attachment = { id: uid(1), name: '거래명세서-예시.pdf', type: 'application/pdf', format: 'PDF', size: bytes.length, registeredAt: at(today), bytes: bytesToBase64(bytes), hash: await sha256Hex(bytes) };
  data.documents.push(statement);
  data.items.push(
    { id: uid(11), name: '브레이크 패드', code: 'BP-200', unit: 'EA', spec: '전륜' },
    { id: uid(12), name: '베어링 하우징', code: 'BH-35', unit: 'EA', spec: '알루미늄' },
  );
  data.partners.push(
    { id: uid(21), name: DEMO_BUYER.name, businessNumber: DEMO_BUYER.number, contact: '구매팀 031-000-0000', terms: '30일' },
    { id: uid(22), name: OTHER.name, businessNumber: OTHER.number, contact: '', terms: '30일' },
  );
  let serial = 100;
  const add = (item: string, partner: string, quantity: string, unitPrice: string, ago: number, term: number, kind: LocalTransaction['kind'] = 'outbound') => {
    const date = shiftDay(today, -ago);
    const tx: LocalTransaction = {
      id: uid(++serial), itemId: item, partnerId: partner, kind, quantity, unitPrice, date, dueDate: shiftDay(date, term), memo: '', reason: '',
      previousId: null, reasonCode: 'initial', nonce: 'demo-nonce-'.padEnd(44, '0'), attachments: kind === 'outbound' ? [statement] : [], createdAt: at(date), published: kind === 'outbound',
    };
    data.transactions.push(tx);
    return tx;
  };
  add(uid(11), uid(21), '2000', '8000', 90, 0, 'inbound');
  add(uid(12), uid(22), '300', '21000', 90, 0, 'inbound');
  const late = add(uid(11), uid(21), '200', '12000', 75, 30);
  const lateOther = add(uid(12), uid(22), '40', '35000', 50, 30);
  const paid = add(uid(12), uid(21), '20', '35000', 40, 30);
  const ready = add(uid(11), uid(21), '300', '12000', 10, 30);
  const waiting = add(uid(11), uid(21), '100', '12000', 2, 30);
  data.payments = [
    { id: uid(31), recordId: late.id, amount: '1000000', paidOn: shiftDay(today, -30), createdAt: at(today) },
    { id: uid(32), recordId: paid.id, amount: '700000', paidOn: shiftDay(today, -12), createdAt: at(today) },
  ];
  data.orders = [{ id: uid(41), number: 'PO-2026-014', partnerId: uid(21), itemId: uid(11), quantity: '300', unitPrice: '12000', date: shiftDay(today, -20), createdAt: at(today), deliveryIds: [ready.id], invoiceIds: [] }];

  const events: LedgerEvent[] = [];
  const decisions: Decision[] = [];
  for (const tx of [late, lateOther, paid, ready, waiting]) {
    const record = await publicRecord(data, tx);
    events.push(demoEvent(record, tx.createdAt, await sha256Hex(new TextEncoder().encode(JSON.stringify(record)))));
    if (tx !== waiting) decisions.push({ event_id: tx.id, decision: 'confirmed', reason_code: 'accepted', decided_at: tx.createdAt, actor_id: DEMO_USER });
  }
  return { data, events, decisions };
}

/** 발주 대조를 끝까지 해 볼 수 있는 예시 전자세금계산서. 가짜 회사·번호다. */
export function demoTaxInvoiceXml(today: string): string {
  const day = shiftDay(today, -10).replaceAll('-', '');
  return `<?xml version="1.0" encoding="UTF-8"?>
<TaxInvoice xmlns="urn:kr:or:kec:standard:Tax:ReusableAggregateBusinessInformationEntitySchemaModule:1:0">
  <TaxInvoiceDocument><IssueID>${day}0000000000000001</IssueID><TypeCode>0101</TypeCode><IssueDateTime>${day}</IssueDateTime></TaxInvoiceDocument>
  <TaxInvoiceTradeSettlement>
    <InvoicerParty><ID>${DEMO_SUPPLIER.number}</ID><NameText>${DEMO_SUPPLIER.name}</NameText></InvoicerParty>
    <InvoiceeParty><ID>${DEMO_BUYER.number}</ID><NameText>${DEMO_BUYER.name}</NameText></InvoiceeParty>
    <SpecifiedMonetarySummation><ChargeTotalAmount>3600000</ChargeTotalAmount><TaxTotalAmount>360000</TaxTotalAmount><GrandTotalAmount>3960000</GrandTotalAmount></SpecifiedMonetarySummation>
  </TaxInvoiceTradeSettlement>
  <TaxInvoiceTradeLineItem><SequenceNumeric>1</SequenceNumeric><NameText>브레이크 패드</NameText><InvoiceAmount>3600000</InvoiceAmount><ChargeableUnitQuantity>300</ChargeableUnitQuantity></TaxInvoiceTradeLineItem>
</TaxInvoice>
`;
}
