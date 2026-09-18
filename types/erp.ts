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
export type DataHash = Tables<'data_hashes'>;
export type AccessRequest = Tables<'access_requests'>;
export type ReceivableSummary = Tables<'receivable_summary'>;
export type EvidenceTransfer = Tables<'evidence_transfers'>;
export type UserInvitation = Tables<'user_invitations'>;
export type TaxInvoice = Tables<'tax_invoices'>;
export type TaxInvoiceMatch = Tables<'tax_invoice_matches'>;

/** 수신함 행 (get_evidence_inbox). 만료 후에는 봉인 키·경로가 비어 온다. */
export type EvidenceInboxRow =
  Database['public']['Functions']['get_evidence_inbox']['Returns'][number];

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
export type HashDataType = Enums['hash_data_type'];
export type HashSourceType = Enums['hash_source_type'];
export type AccessRequestStatus = Enums['access_request_status'];
export type TaxInvoiceRole = Enums['tax_invoice_role'];

/**
 * 금융기관에 공개되는 최소 집합 (get_approved_evidence 반환 행).
 * 수량·단가·품목은 포함되지 않는다 — amount 와 quantity 를 함께 주면 단가가 드러난다.
 */
export type ApprovedEvidenceRow =
  Database['public']['Functions']['get_approved_evidence']['Returns'][number];

/** scope 컬럼(jsonb)의 약속된 구조 */
export interface AccessScope {
  transaction_ids: string[];
}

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
