import { isValidBusinessRegistrationNumber } from '../business-number.ts';
import type { VaultData } from './vault.ts';

/**
 * 품목·거래처 고치기·지우기 규칙.
 *
 * 상대 회사에 보낸 거래의 증빙값(documentHash)은 그 거래의 품목·거래처 전체를 담아 만든다(vault.ts publicRecord).
 * 보낸 뒤에 품목·거래처를 고치면 기기 기록으로 다시 계산한 값이 서버에 남은 값과 달라져 '상대방이 확인한 기록'을
 * 증명할 수 없게 된다. 그래서
 *   - 보낸 거래가 쓰는 품목·거래처는 고치지도 지우지도 않는다(새로 등록해 쓴다).
 *   - 보내지 않은 거래만 쓰면 고칠 수 있다(보낼 때 새 내용으로 계산한다). 지우면 그 거래가 품목을 잃으므로 지우지 않는다.
 *   - 어떤 거래도 쓰지 않으면 고치고 지울 수 있다.
 * iOS(VaultSession.updateItem 등)도 같은 규칙을 쓴다.
 */
export type MasterKind = 'item' | 'partner';
export interface MasterUsage { transactions: number; published: number; orders?: number; editable: boolean; removable: boolean }

export function masterUsage(data: VaultData, kind: MasterKind, id: string): MasterUsage {
  const used = data.transactions.filter(transaction => (kind === 'item' ? transaction.itemId : transaction.partnerId) === id);
  const published = used.filter(transaction => transaction.published).length;
  const orders = (data.orders ?? []).filter(order => (kind === 'item' ? order.itemId : order.partnerId) === id).length;
  return { transactions: used.length, published, ...(orders ? { orders } : {}), editable: published === 0, removable: used.length === 0 && orders === 0 };
}

export function lockedReason(usage: MasterUsage): string {
  if (usage.published) return '상대 회사에 보낸 거래가 쓰고 있어서 고치거나 지울 수 없어요. 보낸 기록의 증빙값이 바뀌지 않게 하기 위해서예요. 바뀐 내용은 새로 등록해 주세요.';
  if (usage.transactions) return '거래가 쓰고 있어서 지울 수 없어요. 내용은 고칠 수 있어요.';
  if (usage.orders) return '발주 기록이 쓰고 있어서 지울 수 없어요. 내용은 고칠 수 있어요.';
  return '';
}

const text = (value: string) => value.trim();

export function updateItem(data: VaultData, id: string, input: { name: string; code: string; unit: string; spec: string }): VaultData {
  const usage = masterUsage(data, 'item', id);
  if (!data.items.some(item => item.id === id)) throw new Error('품목을 찾지 못했어요.');
  if (!usage.editable) throw new Error(lockedReason(usage));
  const name = text(input.name);
  if (!name) throw new Error('품목명을 입력해 주세요.');
  return { ...data, items: data.items.map(item => item.id === id ? { id, name, code: text(input.code), unit: text(input.unit), spec: text(input.spec) } : item) };
}

export function updatePartner(data: VaultData, id: string, input: { name: string; businessNumber: string; contact: string; terms: string }): VaultData {
  const usage = masterUsage(data, 'partner', id);
  if (!data.partners.some(partner => partner.id === id)) throw new Error('거래처를 찾지 못했어요.');
  if (!usage.editable) throw new Error(lockedReason(usage));
  const name = text(input.name);
  if (!name) throw new Error('거래처명을 입력해 주세요.');
  // 000-00-00000 처럼 붙여 넣어도 숫자만 저장한다. 비워 두면 번호 없음(납품 기록 불가)으로 남는다.
  const businessNumber = input.businessNumber.replace(/\D/g, '');
  if (businessNumber && !isValidBusinessRegistrationNumber(businessNumber)) throw new Error('사업자등록번호 10자리를 다시 확인해 주세요.');
  const duplicate = businessNumber ? data.partners.find(partner => partner.id !== id && partner.businessNumber === businessNumber) : undefined;
  if (duplicate) throw new Error(`이미 ‘${duplicate.name}’(으)로 등록된 번호예요.`);
  return { ...data, partners: data.partners.map(partner => partner.id === id ? { id, name, businessNumber, contact: text(input.contact), terms: text(input.terms) } : partner) };
}

export function removeMaster(data: VaultData, kind: MasterKind, id: string): VaultData {
  const usage = masterUsage(data, kind, id);
  if (!usage.removable) throw new Error(lockedReason(usage));
  if (kind === 'item') {
    if (!data.items.some(item => item.id === id)) throw new Error('품목을 찾지 못했어요.');
    return { ...data, items: data.items.filter(item => item.id !== id) };
  }
  if (!data.partners.some(partner => partner.id === id)) throw new Error('거래처를 찾지 못했어요.');
  return { ...data, partners: data.partners.filter(partner => partner.id !== id) };
}
