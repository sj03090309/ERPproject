/** 장부의 '지금 유효한' 납품과 가져온 거래 줄. 수금 현황과 발주 대조가 같은 규칙으로 고른다. */
import type { VaultData, LocalTransaction } from './vault.ts';
import type { ImportBatch, ImportRow } from './import-schema.ts';

/** previousId 를 따라 만든 '이 기록이 대신한 ID 들'. 고친 뒤에도 예전 ID 로 적어 둔 수금·연결이 이어진다. */
export function lineageOf(id: string, previousOf: Map<string, string | null>): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (let cursor: string | null | undefined = id; cursor && !seen.has(cursor); cursor = previousOf.get(cursor)) {
    seen.add(cursor);
    ids.push(cursor);
  }
  return ids;
}

export interface CurrentDelivery { transaction: LocalTransaction; lineage: string[] }
/** 고치거나 취소되지 않은 납품. */
export function currentDeliveries(data: VaultData): CurrentDelivery[] {
  const previousOf = new Map(data.transactions.map(t => [t.id, t.previousId]));
  const superseded = new Set(data.transactions.flatMap(t => t.previousId ? [t.previousId] : []));
  return data.transactions
    .filter(t => t.kind === 'outbound' && !superseded.has(t.id) && t.reasonCode !== 'cancellation')
    .map(transaction => ({ transaction, lineage: lineageOf(transaction.id, previousOf) }));
}

export interface CurrentImportRow { batch: ImportBatch; row: ImportRow & { record: NonNullable<ImportRow['record']> }; lineage: string[] }
/** 고치거나 취소되지 않은 가져온 거래 줄. 문제가 있어 막힌(blocked) 줄은 빼고, '빼 둔(held)' 줄은 포함한다. */
export function currentImportRows(data: VaultData): CurrentImportRow[] {
  // 빼 둔 정정·취소 줄은 보내지 않기로 한 것이라 원래 거래가 그대로 유효하다.
  const rows = data.imports.flatMap(batch => batch.rows.flatMap(row => row.record && row.status !== 'blocked' && !(row.status === 'held' && row.record.previousId) ? [{ batch, row: row as CurrentImportRow['row'] }] : []));
  const previousOf = new Map(rows.map(({ row }) => [row.record.id, row.record.previousId]));
  const superseded = new Set(rows.flatMap(({ row }) => row.record.previousId ? [row.record.previousId] : []));
  return rows
    .filter(({ row }) => !superseded.has(row.record.id) && row.record.reasonCode !== 'cancellation')
    .map(entry => ({ ...entry, lineage: lineageOf(entry.row.record.id, previousOf) }));
}
