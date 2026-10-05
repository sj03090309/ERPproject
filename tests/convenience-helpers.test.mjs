import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import 'fake-indexeddb/auto';
import { BULK_CONFIRM_LIMIT, bulkConfirmable, daysBetween, seoulDay, shiftDay } from '../lib/security/analytics.ts';
import { confirmationRequestText, deliveryListCsv } from '../lib/security/delivery-export.ts';
import { isValidBusinessRegistrationNumber } from '../lib/business-number.ts';
import { createVault, loadEnvelope, openStoredVault, readAttachment, saveStoredVault, VAULT_ACTIVITY_LIMIT } from '../lib/local/vault.ts';
import { pdfBytes } from './helpers/documents.mjs';

test('기본 거래일은 한국 날짜: UTC 로 전날인 자정~오전 9시에도 오늘을 쓴다', () => {
  // 2026-10-04 00:30 KST == 2026-10-03 15:30 UTC
  assert.equal(seoulDay(Date.parse('2026-10-03T15:30:00Z')), '2026-10-04');
  assert.equal(seoulDay(Date.parse('2026-10-03T14:59:59Z')), '2026-10-03');
  assert.equal(shiftDay('2026-12-15', 30), '2027-01-14');
  assert.equal(shiftDay('2028-02-28', 1), '2028-02-29');
  assert.equal(shiftDay('2026-02-30', 30), '2026-02-30', '존재하지 않는 날짜는 바꾸지 않는다');
  assert.equal(daysBetween('2026-09-20', '2026-10-20'), 30);
  assert.equal(daysBetween('2026-10-20', '2026-09-20'), -30);
  assert.equal(daysBetween('bad', '2026-09-20'), null);
});

test('사업자등록번호 검증번호: 하이픈을 허용하고 잘못된 번호를 거부한다', () => {
  for (const valid of ['9992223331', '888-11-12222', '1234567891', '2018123454']) assert.ok(isValidBusinessRegistrationNumber(valid), valid);
  for (const invalid of ['9992223332', '0000000001', '123456789', '12345678901', '']) assert.ok(!isValidBusinessRegistrationNumber(invalid), invalid);
});

test('거래 목록 CSV: 엑셀용 BOM, 서버 최소정보만, 수식으로 실행될 칸 차단', () => {
  const ours = randomUUID();
  const event = {
    id: randomUUID(), supplier_id: ours, buyer_id: randomUUID(), supplier_number: '8881112222', buyer_number: '9992223331',
    amount: '1234.5000', delivered_on: '2026-09-20', due_on: '2026-10-20', previous_id: null, reason_code: 'initial',
    document_hash: 'a'.repeat(64), evidence_hashes: ['b'.repeat(64)], created_by: randomUUID(), created_at: '2026-09-20T00:00:00Z', event_hash: 'c'.repeat(64),
  };
  const purchase = { ...event, id: randomUUID(), supplier_id: randomUUID(), buyer_id: ours, reason_code: 'correction', evidence_hashes: [] };
  const decisions = new Map([[event.id, { event_id: event.id, decision: 'disputed', reason_code: '=HYPERLINK("x")', decided_at: '2026-09-21T01:02:03Z', actor_id: randomUUID() }]]);
  const csv = deliveryListCsv([event, purchase], decisions, ours);
  assert.ok(csv.startsWith('﻿거래번호,구분,'));
  const lines = csv.slice(1).trimEnd().split('\r\n');
  assert.equal(lines.length, 3);
  assert.ok(lines[1].includes(',매출,8881112222,9992223331,1234.5000,2026-09-20,2026-10-20,처음,문제 있음,'));
  assert.ok(lines[1].includes(`"'=HYPERLINK(""x"")"`), '알 수 없는 사유 코드도 수식으로 실행되지 않는다');
  assert.ok(lines[2].includes(',매입,') && lines[2].includes(',고침,확인 전,,,0'));
  for (const hash of [event.document_hash, event.event_hash]) assert.ok(!csv.includes(hash), '목록 CSV 에는 검증용 해시를 넣지 않는다');
});

test('확인 요청 문구: 서버 최소정보와 확인 화면 주소만 담는다 (iOS 와 같은 문구)', () => {
  const event = {
    id: randomUUID(), supplier_id: randomUUID(), buyer_id: randomUUID(), supplier_number: '8881112222', buyer_number: '9992223331',
    amount: '1234567.5000', delivered_on: '2026-09-05', due_on: '2026-10-05', previous_id: null, reason_code: 'initial',
    document_hash: 'a'.repeat(64), evidence_hashes: ['b'.repeat(64)], created_by: randomUUID(), created_at: '2026-09-05T00:00:00Z', event_hash: 'c'.repeat(64),
  };
  const text = confirmationRequestText(event, '(주)한빛정밀', 'https://napum-erp.vercel.app');
  assert.equal(text, [
    '[모아크] (주)한빛정밀(888-11-12222)에서 보낸 납품 기록을 확인해 주세요.',
    '2026년 9월 5일 납품 · 1,234,567.5원',
    'https://napum-erp.vercel.app/deliveries?confirmation=pending',
    '로그인한 뒤 ‘거래 확인’에서 맞는지 눌러 주세요.',
  ].join('\n'));
  for (const hidden of [event.id, event.buyer_number, event.document_hash, event.created_by]) assert.ok(!text.includes(hidden));
});

test('보관함 저장: 새 원본만 검증해 봉인하고, 작업 기록 상한을 넘기면 저장을 거부한다', async () => {
  const company = randomUUID(), namespace = `${company}:${randomUUID()}`, password = 'a-helpers-test-passphrase-2026!';
  const initial = await createVault(company, password);
  const original = await readAttachment(new File([pdfBytes], 'contract.pdf'));
  const first = await saveStoredVault(namespace, { ...initial.data, documents: [original] }, initial, null);

  // 해시와 내용이 다른 새 원본은 저장하지 않는다(기기 자료도 그대로).
  const forged = { ...original, id: randomUUID(), name: 'forged.pdf', hash: 'f'.repeat(64) };
  await assert.rejects(() => saveStoredVault(namespace, { ...first.vault.data, documents: [original, forged] }, first.vault, 0));
  assert.equal((await loadEnvelope(namespace)).revision, 0);

  // 이미 저장한 원본은 다시 해싱하지 않고 그대로 유지한다.
  const item = { id: randomUUID(), name: 'item', code: '', unit: 'EA', spec: '' };
  const second = await saveStoredVault(namespace, { ...first.vault.data, items: [item] }, first.vault, 0);
  assert.equal(second.vault.envelope.revision, 1);
  assert.deepEqual((await openStoredVault(namespace, company, password)).data.documents, [original]);

  const at = new Date().toISOString();
  const full = Array.from({ length: VAULT_ACTIVITY_LIMIT }, () => ({ at, action: 'item.created' }));
  await assert.rejects(() => saveStoredVault(namespace, { ...second.vault.data, activity: [...full, { at, action: 'one-too-many' }] }, second.vault, 1));
  const trimmed = await saveStoredVault(namespace, { ...second.vault.data, activity: [...full, { at, action: 'latest' }].slice(-VAULT_ACTIVITY_LIMIT) }, second.vault, 1);
  assert.equal(trimmed.vault.data.activity.at(-1).action, 'latest');
});

test('한 번에 확인: 받은 거래 중 아직 확인하지 않은 것만, 최대 50건', () => {
  const ours = randomUUID();
  const make = (buyer) => ({ id: randomUUID(), supplier_id: randomUUID(), buyer_id: buyer, supplier_number: '8881112222', buyer_number: '9992223331',
    amount: '1.0000', delivered_on: '2026-09-01', due_on: '2026-10-01', previous_id: null, reason_code: 'initial', document_hash: 'a'.repeat(64),
    evidence_hashes: [], created_by: randomUUID(), created_at: '2026-09-01T00:00:00Z', event_hash: 'b'.repeat(64) });
  const received = make(ours), decided = make(ours), sent = make(randomUUID());
  const decisions = new Map([[decided.id, { event_id: decided.id, decision: 'confirmed', reason_code: 'accepted', decided_at: '2026-09-02T00:00:00Z', actor_id: randomUUID() }]]);
  assert.deepEqual(bulkConfirmable([received, decided, sent], decisions, ours).map(event => event.id), [received.id]);
  assert.equal(bulkConfirmable(Array.from({ length: 70 }, () => make(ours)), new Map(), ours).length, BULK_CONFIRM_LIMIT);
});
