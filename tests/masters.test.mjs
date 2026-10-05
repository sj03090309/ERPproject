import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { masterUsage, removeMaster, updateItem, updatePartner } from '../lib/local/masters.ts';
import { emptyVault } from '../lib/local/vault.ts';

function ledger() {
  const data = emptyVault(randomUUID());
  const sold = { id: randomUUID(), name: '브레이크 패드', code: 'BP-1', unit: 'EA', spec: '' };
  const draft = { id: randomUUID(), name: '볼트', code: '', unit: 'EA', spec: '' };
  const unused = { id: randomUUID(), name: '오타 품목', code: '', unit: 'EA', spec: '' };
  const buyer = { id: randomUUID(), name: '대성모빌리티', businessNumber: '9992223331', contact: '', terms: '' };
  const other = { id: randomUUID(), name: '한빛', businessNumber: '8881112222', contact: '', terms: '' };
  const tx = (itemId, published) => ({ id: randomUUID(), itemId, partnerId: buyer.id, kind: 'outbound', quantity: '1', unitPrice: '100', date: '2026-10-05',
    dueDate: '2026-11-04', memo: '', reason: '', previousId: null, reasonCode: 'initial', nonce: 'n', attachments: [], createdAt: new Date().toISOString(), published });
  return { data: { ...data, items: [sold, draft, unused], partners: [buyer, other], transactions: [tx(sold.id, true), tx(draft.id, false)] }, sold, draft, unused, buyer, other };
}

test('품목: 보낸 거래가 쓰면 막고, 보내지 않은 거래만 쓰면 고치기만, 안 쓰면 고치기·지우기', () => {
  const { data, sold, draft, unused } = ledger();
  assert.deepEqual(masterUsage(data, 'item', sold.id), { transactions: 1, published: 1, editable: false, removable: false });
  assert.throws(() => updateItem(data, sold.id, { name: '새 이름', code: '', unit: 'EA', spec: '' }), /보낸 거래가 쓰고 있어서/);
  assert.throws(() => removeMaster(data, 'item', sold.id), /보낸 거래가 쓰고 있어서/);

  const edited = updateItem(data, draft.id, { name: '  육각 볼트 ', code: 'B-8', unit: 'EA', spec: 'M8' });
  assert.deepEqual(edited.items.find(item => item.id === draft.id), { id: draft.id, name: '육각 볼트', code: 'B-8', unit: 'EA', spec: 'M8' });
  assert.throws(() => removeMaster(data, 'item', draft.id), /지울 수 없어요. 내용은 고칠 수 있어요/);
  assert.throws(() => updateItem(data, draft.id, { name: '  ', code: '', unit: '', spec: '' }), /품목명을 입력/);

  const removed = removeMaster(data, 'item', unused.id);
  assert.equal(removed.items.length, 2);
  assert.equal(data.items.length, 3, '원래 장부는 바꾸지 않는다');
});

test('거래처: 번호 검증·중복을 확인하고, 보낸 거래 상대는 고치지 않는다', () => {
  const { data, buyer, other } = ledger();
  assert.throws(() => updatePartner(data, buyer.id, { name: '대성', businessNumber: '9992223331', contact: 'x', terms: '' }), /보낸 거래가 쓰고 있어서/);
  assert.throws(() => updatePartner(data, other.id, { name: '한빛', businessNumber: '999-22-23332', contact: '', terms: '' }), /10자리를 다시 확인/);
  assert.throws(() => updatePartner(data, other.id, { name: '한빛', businessNumber: '999-22-23331', contact: '', terms: '' }), /이미 ‘대성모빌리티’/);
  const edited = updatePartner(data, other.id, { name: '한빛정밀', businessNumber: '888-11-12222', contact: '010', terms: '월말 60일' });
  assert.deepEqual(edited.partners.find(partner => partner.id === other.id), { id: other.id, name: '한빛정밀', businessNumber: '8881112222', contact: '010', terms: '월말 60일' });
  assert.equal(removeMaster(data, 'partner', other.id).partners.length, 1);
  assert.throws(() => removeMaster(data, 'partner', buyer.id));
});
