// 웹 보관함 ↔ iOS 보관함 교차 호환 시험 자료.
//
//   node scripts/ios-vault-fixtures.mjs            # 웹 코드로 만든 백업·기대값을 ios/Fixtures 에 쓴다
//   node scripts/ios-vault-fixtures.mjs verify DIR # iOS 시험이 만든 백업을 웹 코드로 열어 검증한다
//
// 모든 값은 시험 전용 합성 자료이며 시험 전용 암구문을 쓴다. 실제 고객 자료가 아니다.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createVault, sealVault, saveStoredVault, exportVaultBackup, openVaultBackup, readAttachment, publicRecord } from '../lib/local/vault.ts';
import { recordSchema } from '../lib/security/workspace.ts';
import { financingPackage } from '../lib/security/finance.ts';
import { unzipSync, strFromU8 } from 'fflate';
import { createHash } from 'node:crypto';
import { pdfBytes, officeBytes, hwpxBytes } from '../tests/helpers/documents.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'ios/Fixtures');
export const FIXTURE_PASSPHRASE = 'ios-fixture-passphrase-2026!';

/** JSON.stringify 이스케이프가 까다로운 문자열들 */
const trickyStrings = [
  '한빛 "정밀" \\ 백슬래시', '줄\n바꿈\t탭\r복귀', '제어\u0001\u0007\u001f문자', 'U+2028 U+2029 ', '슬래시 / 그대로',
  '이모지 😀 결합 é é', ' 공백　전각', 'DEL\u007f', '',
];

async function generate() {
  await mkdir(fixtures, { recursive: true });
  const companyId = randomUUID();
  const namespace = `${companyId}:${randomUUID()}`;
  const opened = await createVault(companyId, FIXTURE_PASSPHRASE);
  const at = (minute) => new Date(Date.UTC(2026, 9, 1, 9, minute, 7, 123)).toISOString();
  const pdf = await readAttachment(new File([pdfBytes], '거래명세서-2026-10.pdf'));
  const xlsx = await readAttachment(new File([officeBytes('xlsx')], 'tax "invoice".xlsx'));
  const hwpx = await readAttachment(new File([hwpxBytes], '계약서.hwpx'));
  const item = { id: randomUUID(), name: trickyStrings[0], code: 'HB-100', unit: 'EA', spec: trickyStrings[1] };
  const item2 = { id: randomUUID(), name: '알루미늄 브래킷', code: 'AL-7', unit: 'kg', spec: trickyStrings[2] };
  const partner = { id: randomUUID(), name: trickyStrings[3], businessNumber: '9992223331', contact: trickyStrings[4], terms: trickyStrings[5] };
  const supplierOnly = { id: randomUUID(), name: '번호 없는 매입처', businessNumber: '', contact: trickyStrings[6], terms: trickyStrings[7] };
  const nonce = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
  const tx = (fields) => ({ id: randomUUID(), partnerId: partner.id, previousId: null, reasonCode: 'initial', nonce: nonce(), attachments: [], published: false, memo: '', reason: '', ...fields });
  const inbound = tx({ itemId: item.id, partnerId: supplierOnly.id, kind: 'inbound', quantity: '100', unitPrice: '0', date: '2026-09-30', dueDate: '2026-09-30', createdAt: at(1) });
  const outbound = tx({ itemId: item.id, kind: 'outbound', quantity: '12.5', unitPrice: '1499.9999', date: '2026-10-01', dueDate: '2026-11-30', memo: trickyStrings[8] + '명세서 #A-1', attachments: [pdf, xlsx], published: true, createdAt: at(2) });
  const correction = tx({ itemId: item.id, kind: 'outbound', quantity: '12', unitPrice: '1500', date: '2026-10-01', dueDate: '2026-12-31', previousId: outbound.id, reasonCode: 'correction', reason: '단가  정정', attachments: [pdf, xlsx, hwpx], createdAt: at(3) });
  const inbound2 = tx({ itemId: item2.id, partnerId: null, kind: 'inbound', quantity: '3.25', unitPrice: '0.0001', date: '2026-10-01', dueDate: '2026-10-01', createdAt: at(4) });
  const cancel = tx({ itemId: item2.id, kind: 'outbound', quantity: '1', unitPrice: '10', date: '2026-10-02', dueDate: '2026-10-02', createdAt: at(5), published: true });
  const cancellation = tx({ itemId: item2.id, kind: 'outbound', quantity: '1', unitPrice: '10', date: '2026-10-02', dueDate: '2026-10-02', previousId: cancel.id, reasonCode: 'cancellation', reason: '주문 취소', createdAt: at(6) });
  const data = {
    ...opened.data,
    items: [item, item2], partners: [partner, supplierOnly], documents: [pdf, hwpx],
    transactions: [inbound, outbound, correction, inbound2, cancel, cancellation],
    activity: [{ at: at(0), action: 'item.created', id: item.id }, { at: at(1), action: 'transaction.created' }],
  };
  await saveStoredVault(namespace, data, opened, null);
  const backup = await (await exportVaultBackup(namespace)).text();
  const records = [];
  for (const transaction of data.transactions.filter(t => t.kind === 'outbound')) {
    records.push(recordSchema.parse(await publicRecord(data, transaction)));
  }
  await writeFile(join(fixtures, 'web-vault-backup.json'), backup);
  await writeFile(join(fixtures, 'web-vault-expected.json'), JSON.stringify({
    companyId, passphrase: FIXTURE_PASSPHRASE, records,
    counts: { items: data.items.length, partners: data.partners.length, transactions: data.transactions.length, documents: data.documents.length, objects: 3 },
    attachments: [pdf, xlsx, hwpx].map(file => ({ hash: file.hash, size: file.size, name: file.name, format: file.format })),
    items: data.items, partners: data.partners,
  }, null, 2));

  // 이전 형식(napum-vault-v1): 원본 바이트가 목록과 함께 하나의 암호문에 들어 있다.
  const v1 = await sealVault({ ...data, documents: [pdf], transactions: [inbound, { ...outbound, attachments: [pdf] }] }, opened.key, opened.envelope.salt, 4);
  await writeFile(join(fixtures, 'web-vault-v1.json'), JSON.stringify(v1));

  await writeFile(join(fixtures, 'json-stringify.json'), JSON.stringify(trickyStrings.map(value => ({ value, serialized: JSON.stringify(value) })).concat([
    { value: { nested: [1, null, true, { 'k"ey': 'v\\' }] }, serialized: JSON.stringify({ nested: [1, null, true, { 'k"ey': 'v\\' }] }) },
  ]), null, 2));
  process.stdout.write(`iOS 시험 자료를 만들었습니다: ${fixtures}\n`);
}

/** iOS 시험(VaultCompatibilityTests)이 만든 백업을 웹 코드로 연다. */
async function verify(directory) {
  const expected = JSON.parse(await readFile(join(directory, 'ios-vault-expected.json'), 'utf8'));
  const backup = JSON.parse(await readFile(join(directory, 'ios-vault-backup.json'), 'utf8'));
  const opened = await openVaultBackup(backup, expected.companyId, expected.passphrase);
  assert.equal(opened.data.items.length, expected.counts.items);
  assert.equal(opened.data.transactions.length, expected.counts.transactions);
  assert.equal(opened.data.documents.length, expected.counts.documents);
  for (const record of expected.records) {
    const transaction = opened.data.transactions.find(t => t.id === record.id);
    assert.ok(transaction, `거래 ${record.id} 가 웹에서 열리지 않습니다`);
    assert.deepEqual(recordSchema.parse(await publicRecord(opened.data, transaction)), record, 'iOS 와 웹의 거래 최소정보(documentHash)가 다릅니다');
  }
  await assert.rejects(() => openVaultBackup(backup, expected.companyId, 'a-different-passphrase-2026'));
  await assert.rejects(() => openVaultBackup(backup, randomUUID(), expected.passphrase));
  process.stdout.write(`iOS 백업을 웹 코드로 열고 거래 ${expected.records.length}건의 documentHash 일치를 확인했습니다.\n`);

  // 제출 ZIP: 구조·MANIFEST 해시·payloadHash, 그리고 웹 financingPackage 와 같은 payload 인지
  const zip = unzipSync(new Uint8Array(await readFile(join(directory, 'ios-submission.zip'))));
  const sha = bytes => createHash('sha256').update(bytes).digest('hex');
  assert.deepEqual(Object.keys(zip), ['매출채권 검토요약.docx', '거래목록.csv', '검증자료.json', 'MANIFEST.json']);
  const manifest = JSON.parse(strFromU8(zip['MANIFEST.json']));
  for (const file of manifest.files) {
    assert.equal(sha(zip[file.name]), file.sha256, `${file.name} 해시 불일치`);
    assert.equal(zip[file.name].byteLength, file.bytes);
  }
  const docx = unzipSync(zip['매출채권 검토요약.docx']);
  assert.ok(strFromU8(docx['word/document.xml']).includes(manifest.packageId));
  assert.deepEqual([...zip['거래목록.csv'].slice(0, 3)], [0xef, 0xbb, 0xbf]);
  const submission = JSON.parse(strFromU8(zip['검증자료.json']));
  assert.equal(strFromU8(zip['검증자료.json']), JSON.stringify(submission, null, 2), '검증자료.json 들여쓰기가 웹과 다릅니다');
  assert.equal(sha(JSON.stringify(submission.payload)), submission.payloadHash);
  const packets = submission.payload.transactions;
  const web = financingPackage(packets, submission.payload.generatedAt, packets[0].event.supplier_id);
  assert.equal(JSON.stringify(web), JSON.stringify(submission.payload), 'iOS 제출 payload 가 웹 financingPackage 와 다릅니다');
  assert.equal(JSON.stringify(submission.payload), await readFile(join(directory, 'ios-submission-payload.json'), 'utf8'));
  process.stdout.write(`iOS 제출 ZIP(${manifest.packageId})의 파일 해시와 payload 가 웹 결과와 같습니다.\n`);
}

if (process.argv[2] === 'verify') await verify(process.argv[3] ?? join(root, 'ios/build/fixture-out'));
else await generate();
