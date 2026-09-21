import { z } from 'zod';

const uuid = z.uuid();
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const date = z.iso.date();
export const money = z.string().regex(/^(0|[1-9]\d{0,19})(\.\d{1,4})?$/);
export const recordSchema = z.strictObject({
  id: uuid, buyerNumber: z.string().regex(/^\d{10}$/), amount: money,
  deliveredOn: date, dueOn: date, previousId: uuid.nullable(),
  reasonCode: z.enum(['initial', 'correction', 'cancellation']),
  documentHash: hash, evidenceHashes: z.array(hash).max(20),
}).refine(v => v.dueOn >= v.deliveredOn, '만기일은 납품일 이후여야 합니다.');
export const operationSchemas = {
  state: z.strictObject({}),
  record: recordSchema,
  decide: z.strictObject({ eventId: uuid, decision: z.enum(['confirmed', 'disputed']), reasonCode: z.enum(['accepted', 'amount', 'date', 'not_received', 'other']) }),
  grant: z.strictObject({ eventId: uuid, recipientNumber: z.string().regex(/^\d{10}$/), hours: z.number().int().min(1).max(168), consentVersion: z.literal('2026-09-20') }),
  revoke: z.strictObject({ grantId: uuid }),
  read_grant: z.strictObject({ grantId: uuid }),
  export_grant: z.strictObject({ grantId: uuid }),
  audit: z.strictObject({ beforeId: z.string().regex(/^\d+$/).optional() }),
  members: z.strictObject({}),
  member_access: z.strictObject({ userId: uuid, role: z.enum(['admin', 'staff']), active: z.boolean() }),
  client_event: z.strictObject({ action: z.enum(['vault.unlocked', 'vault.backup', 'vault.restored', 'vault.download', 'session.started', 'session.ended']) }),
  legacy_export: z.strictObject({}),
  legacy_receipt: z.strictObject({ exportId: uuid, payloadHash: hash, backupHash: hash }),
};
export type Operation = keyof typeof operationSchemas;
export type PublicRecord = z.infer<typeof recordSchema>;
/** Format the exact database decimal without a Number conversion. */
export function formatRecordAmount(value:string):string {
  if(!money.safeParse(value).success)return '-';
  const [whole,fraction='']=value.split('.');const decimal=fraction.replace(/0+$/,'');
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g,',')}${decimal?'.'+decimal:''}원`;
}
export interface LedgerEvent {
  id: string; supplier_id: string; buyer_id: string; supplier_number: string; buyer_number: string;
  amount: string; delivered_on: string; due_on: string; previous_id: string | null;
  reason_code: 'initial' | 'correction' | 'cancellation'; document_hash: string;
  evidence_hashes: string[]; created_by: string; created_at: string; event_hash: string;
}
export interface Decision { event_id: string; decision: 'confirmed' | 'disputed'; reason_code: string; decided_at: string; actor_id: string }
export interface Grant { id: string; event_id: string; supplier_id: string; recipient_id: string; expires_at: string; revoked: boolean }
export interface WorkspaceState { events: LedgerEvent[]; decisions: Decision[]; grants: Grant[] }
export interface Member { id: string; name: string; email: string; role: 'admin' | 'staff'; is_active: boolean }
export interface SecurityEvent { id: number; action: string; actor_id: string; resource_id: string | null; occurred_at: string; event_hash: string; previous_hash: string }

/** Fixed-point multiplication: never send binary floating-point money to the DB. */
export function multiplyMoney(quantity: string, price: string): string {
  const scaled = (s: string) => {
    if (!/^(0|[1-9]\d{0,15})(\.\d{1,4})?$/.test(s)) throw new Error('수량과 단가는 소수점 4자리까지 입력해 주세요.');
    const [whole, frac = ''] = s.split('.');
    return BigInt(whole) * 10000n + BigInt(frac.padEnd(4, '0'));
  };
  const amount = (scaled(quantity) * scaled(price) + 5000n) / 10000n;
  return `${amount / 10000n}.${String(amount % 10000n).padStart(4, '0')}`;
}
