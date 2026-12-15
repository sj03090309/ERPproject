/**
 * 국세청 표준(KEC) 전자세금계산서 XML 을 기기에서 읽어 '가져올 거래'로 바꾼다.
 * 파일 하나가 거래 하나이며, 이후 저장·보내기·고치기는 엑셀 가져오기와 같은 흐름(imports.ts)을 쓴다.
 */
import { base64ToBytes } from '../crypto.ts';
import { shiftDay, validDate } from '../security/analytics.ts';
import { scaledMoney } from '../security/finance.ts';
import type { PublicRecord } from '../security/workspace.ts';
import { prepareImport, type ImportSource } from './imports.ts';
import { pairInvoice, sameMonthDeliveries } from './pairing.ts';
import { currentDeliveries, currentImportRows } from './records.ts';
import { TAX_INVOICE_SHEET } from './sheets.ts';
import { readAttachment, type Attachment, type VaultData } from './vault.ts';
import type { ImportBatch } from './import-schema.ts';

export const TAX_INVOICE_LIMIT = 20;
const MAX_XML_BYTES = 1024 * 1024;

export interface TaxInvoice {
  issueId: string; issuedOn: string; supplierNumber: string; buyerNumber: string; buyerName: string;
  supply: string; tax: string; total: string; items: string;
}

function fail(message: string): never { throw new Error(message); }

function decode(bytes: Uint8Array): string {
  const head = new TextDecoder('windows-1252').decode(bytes.subarray(0, 200));
  const declared = /encoding\s*=\s*["']([A-Za-z0-9_-]+)["']/.exec(head)?.[1]?.toLowerCase() ?? 'utf-8';
  const label = ['euc-kr', 'ks_c_5601-1987', 'cp949', 'ms949'].includes(declared) ? 'euc-kr' : 'utf-8';
  try { return new TextDecoder(label, { fatal: true }).decode(bytes); } catch { return fail('파일 글자를 읽지 못했어요. 홈택스에서 받은 XML 원본을 올려 주세요.'); }
}

const children = (parent: Element | undefined, name: string): Element[] =>
  parent ? Array.from(parent.childNodes).filter((node): node is Element => node.nodeType === 1 && (node as Element).localName === name) : [];
const child = (parent: Element | undefined, name: string) => children(parent, name)[0];
const value = (parent: Element | undefined, name: string) => child(parent, name)?.textContent?.trim() ?? '';

export function parseTaxInvoiceXml(bytes: Uint8Array): TaxInvoice {
  if (bytes.length > MAX_XML_BYTES) fail('세금계산서 XML 은 파일당 1MB까지 읽어요.');
  const text = decode(bytes);
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) fail('외부 정의가 있는 XML 은 읽지 않아요.');
  let root: Element | null = null;
  try {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    root = doc.getElementsByTagName('parsererror').length ? null : doc.documentElement;
  } catch { root = null; }
  if (!root || root.localName !== 'TaxInvoice') fail('전자세금계산서 XML 이 아니에요.');
  const document = child(root!, 'TaxInvoiceDocument');
  const settlement = child(root!, 'TaxInvoiceTradeSettlement');
  const summary = child(settlement, 'SpecifiedMonetarySummation');
  const issueId = value(document, 'IssueID');
  if (!/^[A-Za-z0-9-]{8,30}$/.test(issueId)) fail('승인번호를 찾지 못했어요.');
  // 수정세금계산서는 원래 거래와의 관계를 사람이 확인해야 한다. 자동으로 새 거래를 만들지 않는다.
  if (value(document, 'AmendmentStatusCode') || /^0[24]/.test(value(document, 'TypeCode'))) fail('수정세금계산서는 자동으로 넣지 않아요. 원래 거래를 ‘고치기’ 해 주세요.');
  const day = value(document, 'IssueDateTime').slice(0, 8);
  const issuedOn = /^\d{8}$/.test(day) ? `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}` : '';
  if (!validDate(issuedOn)) fail('작성일자를 찾지 못했어요.');
  const supplier = child(settlement, 'InvoicerParty');
  const buyer = child(settlement, 'InvoiceeParty');
  const supplierNumber = value(supplier, 'ID').replaceAll('-', '');
  const buyerNumber = value(buyer, 'ID').replaceAll('-', '');
  if (!/^\d{10}$/.test(supplierNumber) || !/^\d{10}$/.test(buyerNumber)) fail('공급자와 공급받는 회사의 사업자등록번호(10자리)가 필요해요.');
  const money = (name: string, optional = false) => {
    const raw = value(summary, name) || (optional ? '0' : '');
    return /^(0|[1-9]\d{0,17})(\.\d{1,4})?$/.test(raw) ? raw : fail('금액을 읽지 못했어요. 음수(취소·환입) 계산서는 넣을 수 없어요.');
  };
  const supply = money('ChargeTotalAmount'), tax = money('TaxTotalAmount', true), total = money('GrandTotalAmount');
  if (scaledMoney(supply) + scaledMoney(tax) !== scaledMoney(total) || scaledMoney(total) <= 0n) fail('공급가액과 세액의 합이 합계금액과 달라요.');
  const names = children(root!, 'TaxInvoiceTradeLineItem').map(line => value(line, 'NameText')).filter(Boolean);
  const items = names.length > 1 ? `${names[0]} 외 ${names.length - 1}건` : names[0] ?? '';
  return { issueId, issuedOn, supplierNumber, buyerNumber, buyerName: value(buyer, 'NameText').slice(0, 1000), supply, tax, total, items: items.slice(0, 1000) };
}

const HEADERS = ['거래번호', '사업자등록번호', '거래일', '결제일', '합계금액', '공급가액', '부가세', '품목', '거래처명'];

export interface TaxInvoiceDraft { file: Attachment; invoice: TaxInvoice; batch: ImportBatch; duplicateOfDelivery: boolean; warning: string }
export interface TaxInvoiceFailure { name: string; message: string }

/**
 * 여러 XML 을 검토용 초안으로 만든다. 저장은 하지 않는다.
 * 이미 직접 적은 납품과 같은 거래면 '빼 둠'으로 만들고 짝을 적어 둬 같은 거래가 두 번 보내지거나 받을 돈이 두 배가 되지 않게 한다.
 */
export async function prepareTaxInvoices(files: File[], options: { data: VaultData; supplierNumber: string; paymentDays: number; existing: PublicRecord[] }): Promise<{ drafts: TaxInvoiceDraft[]; failures: TaxInvoiceFailure[] }> {
  const { data, supplierNumber, paymentDays, existing } = options;
  if (!files.length || files.length > TAX_INVOICE_LIMIT) fail(`XML 파일을 1개에서 ${TAX_INVOICE_LIMIT}개까지 골라 주세요.`);
  if (!Number.isInteger(paymentDays) || paymentDays < 0 || paymentDays > 365) fail('결제 기간은 0일에서 365일 사이로 적어 주세요.');
  const drafts: TaxInvoiceDraft[] = [];
  const failures: TaxInvoiceFailure[] = [];
  const numbers = new Map(data.partners.map(partner => [partner.id, partner.businessNumber]));
  const numberOf = (partnerId: string | null) => partnerId ? numbers.get(partnerId) : undefined;
  const deliveries = currentDeliveries(data);
  // 이미 다른 계산서와 짝지은 납품은 다시 쓰지 않는다. 그래야 같은 금액의 두 번째 거래가 사라지지 않는다.
  const paired = new Set(currentImportRows(data).flatMap(({ row }) => row.status === 'held' ? row.pairedIds ?? [] : []));
  const invoiceRows = new Set(data.imports.filter(batch => batch.sheet === TAX_INVOICE_SHEET).flatMap(batch => batch.rows.map(row => row.id)));
  const signature = (record: PublicRecord) => `${record.buyerNumber}:${record.deliveredOn}:${record.dueOn}:${scaledMoney(record.amount)}`;
  // 계산서끼리는 승인번호가 다르면 다른 거래다. 엑셀·서버에만 있는 같은 거래는 사람이 확인한다.
  const others = new Set([
    ...existing.filter(record => !invoiceRows.has(record.id)),
    ...data.imports.filter(batch => batch.sheet !== TAX_INVOICE_SHEET).flatMap(batch => batch.rows.flatMap(row => row.record && row.status !== 'blocked' ? [row.record] : [])),
  ].map(signature));
  for (const file of files) {
    try {
      if (!/\.xml$/i.test(file.name)) fail('XML 파일만 읽어요.');
      const attachment = await readAttachment(file);
      const invoice = parseTaxInvoiceXml(base64ToBytes(attachment.bytes));
      if (invoice.supplierNumber !== supplierNumber) fail('우리 회사가 발행한(공급자인) 세금계산서가 아니에요.');
      const source: ImportSource = { file: attachment, sheets: [{ name: TAX_INVOICE_SHEET, numericCells: new Set(), date1904: false, rows: [HEADERS,
        [invoice.issueId, invoice.buyerNumber, invoice.issuedOn, shiftDay(invoice.issuedOn, paymentDays), invoice.total, invoice.supply, invoice.tax, invoice.items, invoice.buyerName]] }] };
      const batch = await prepareImport(source, 0, { version: 1, invoice: 0, buyer: 1, date: 2, due: 3, amount: 4, vat: -1, amountMode: 'total', dateMode: 'iso' },
        data.companyId, [...data.imports, ...drafts.map(draft => draft.batch)], [], { allowSameSignature: true });
      const row = batch.rows[0];
      let pairs: string[] = [];
      let warning = '';
      if (row.status === 'pending') {
        const amounts = { buyerNumber: invoice.buyerNumber, issuedOn: invoice.issuedOn, total: scaledMoney(invoice.total), supply: scaledMoney(invoice.supply) };
        const month = sameMonthDeliveries(amounts, deliveries.filter(entry => !entry.lineage.some(id => paired.has(id))), numberOf);
        pairs = pairInvoice(amounts, month).map(entry => entry.transaction.id);
        if (pairs.length) {
          for (const id of pairs) paired.add(id);
          row.status = 'held';
          row.pairedIds = pairs;
        } else if (others.has(signature(row.record!))) {
          row.status = 'held';
          warning = '같은 날·같은 금액의 거래가 있어 빼 뒀어요. 다른 거래면 저장한 뒤 ‘다시 넣기’를 눌러 주세요.';
        } else if (month.length) {
          warning = `같은 달에 직접 적은 납품이 ${month.length}건 있어요. 겹치면 저장한 뒤 ‘빼기’를 눌러 주세요.`;
        }
      }
      drafts.push({ file: attachment, invoice, batch, duplicateOfDelivery: pairs.length > 0, warning });
    } catch (error) {
      failures.push({ name: file.name, message: error instanceof Error ? error.message : '읽지 못했어요.' });
    }
  }
  return { drafts, failures };
}
