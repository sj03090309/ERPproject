import type { Database, Tables } from '@/types/database';

// DB 행 타입 별칭 ------------------------------------------------------------
export type Company = Tables<'companies'>;
export type User = Tables<'users'>;
export type Partner = Tables<'partners'>;
export type Item = Tables<'items'>;
export type InventoryTransaction = Tables<'inventory_transactions'>;
export type DeliveryConfirmation = Tables<'delivery_confirmations'>;
export type AuditLog = Tables<'audit_logs'>;
export type InventoryBalance = Tables<'inventory_balances'>;

// 열거형 별칭 ---------------------------------------------------------------
type Enums = Database['public']['Enums'];

export type CompanyType = Enums['company_type'];
export type UserRole = Enums['user_role'];
export type PartnerType = Enums['partner_type'];
export type PaymentMethod = Enums['payment_method'];
export type VerificationStatus = Enums['verification_status'];
export type ItemType = Enums['item_type'];
export type TransactionType = Enums['transaction_type'];
export type ConfirmationStatus = Enums['confirmation_status'];
export type ConfirmationMethod = Enums['confirmation_method'];
export type AuditAction = Enums['audit_action'];

// 조회 결과 조합 타입 --------------------------------------------------------

/** 거래처 정보를 함께 담은 원장 행 */
export interface InventoryTransactionWithRelations extends InventoryTransaction {
  item: Pick<Item, 'id' | 'item_code' | 'name' | 'unit'> | null;
  partner: Pick<Partner, 'id' | 'name' | 'verification_status'> | null;
  delivery_confirmation: Pick<
    DeliveryConfirmation,
    'id' | 'status' | 'confirmation_method' | 'confirmed_at' | 'dispute_reason'
  > | null;
}

/** 확인 대기 목록 행 (확인 요청을 받은 쪽에서 조회) */
export interface PendingDeliveryConfirmation extends DeliveryConfirmation {
  inventory_transaction: Pick<
    InventoryTransaction,
    | 'id'
    | 'company_id'
    | 'quantity'
    | 'unit_price'
    | 'amount'
    | 'transaction_date'
    | 'statement_no'
    | 'purchase_order_no'
    | 'tax_invoice_no'
  > | null;
}
