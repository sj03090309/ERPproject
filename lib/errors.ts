/**
 * 서버 액션의 단일 결과 형태와 DB 오류 → 도메인 오류 매핑.
 *
 * DB 함수는 'error_token: 사람이 읽는 메시지' 형태로 예외를 던진다.
 * PostgREST 는 이를 PostgrestError.message 로 그대로 전달하므로,
 * 앞쪽 토큰을 도메인 오류 코드로 환원한다.
 */

export type ErrorCode =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'TENANT_MISMATCH'
  | 'VALIDATION_FAILED'
  | 'NOT_FOUND'
  | 'DUPLICATE'
  | 'INSUFFICIENT_STOCK'
  | 'ALREADY_RESOLVED'
  | 'IMMUTABLE_RECORD'
  | 'HASH_MISMATCH'
  | 'ACCESS_EXPIRED'
  | 'ACCESS_NOT_APPROVED'
  | 'CRYPTO_FAILED'
  | 'RATE_LIMITED'
  | 'UNEXPECTED';

export interface ActionError {
  code: ErrorCode;
  message: string;
  /** 필드별 검증 오류 (zod) */
  fieldErrors?: Record<string, string[]>;
  /** 디버깅용 원본 식별자 (SQLSTATE 등) */
  cause?: string;
}

export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: ActionError };

export function ok<T>(data: T): ActionResult<T> {
  return { ok: true, data };
}

export function fail(
  code: ErrorCode,
  message: string,
  extra?: Pick<ActionError, 'fieldErrors' | 'cause'>,
): ActionResult<never> {
  return { ok: false, error: { code, message, ...extra } };
}

/** DB 예외 토큰 → 도메인 오류 */
const TOKEN_MAP: Record<string, { code: ErrorCode; message: string }> = {
  not_authenticated: { code: 'UNAUTHENTICATED', message: '로그인이 필요합니다.' },
  tenant_mismatch: { code: 'TENANT_MISMATCH', message: '해당 데이터에 대한 권한이 없습니다.' },

  item_not_found: { code: 'NOT_FOUND', message: '품목을 찾을 수 없습니다.' },
  partner_not_found: { code: 'NOT_FOUND', message: '거래처를 찾을 수 없습니다.' },
  confirmation_not_found: { code: 'NOT_FOUND', message: '확인 요청을 찾을 수 없습니다.' },
  transaction_not_found: { code: 'NOT_FOUND', message: '거래 기록을 찾을 수 없습니다.' },

  insufficient_stock: { code: 'INSUFFICIENT_STOCK', message: '재고가 부족합니다.' },

  invalid_quantity: { code: 'VALIDATION_FAILED', message: '수량이 올바르지 않습니다.' },
  invalid_unit_price: { code: 'VALIDATION_FAILED', message: '단가가 올바르지 않습니다.' },
  invalid_transaction_date: { code: 'VALIDATION_FAILED', message: '거래 일자가 올바르지 않습니다.' },
  invalid_decision: { code: 'VALIDATION_FAILED', message: '처리 구분이 올바르지 않습니다.' },
  invalid_business_registration_number: {
    code: 'VALIDATION_FAILED',
    message: '사업자등록번호가 올바르지 않습니다.',
  },
  dispute_reason_required: { code: 'VALIDATION_FAILED', message: '이의제기 사유를 입력해야 합니다.' },
  partner_not_vendor: { code: 'VALIDATION_FAILED', message: '매입처로 등록된 거래처가 아닙니다.' },
  partner_not_customer: { code: 'VALIDATION_FAILED', message: '매출처로 등록된 거래처가 아닙니다.' },
  partner_not_on_platform: {
    code: 'VALIDATION_FAILED',
    message: '플랫폼에 가입되지 않은 거래처는 거래관계 확인을 요청할 수 없습니다.',
  },

  confirmation_already_resolved: {
    code: 'ALREADY_RESOLVED',
    message: '이미 처리된 확인 요청입니다.',
  },
  partner_already_verified: { code: 'ALREADY_RESOLVED', message: '이미 확인된 거래처입니다.' },
  verification_not_requested: { code: 'ALREADY_RESOLVED', message: '확인 요청 상태가 아닙니다.' },

  confirmed_delivery_is_immutable: {
    code: 'IMMUTABLE_RECORD',
    message: '상대방이 확인한 납품 기록은 수정·삭제할 수 없습니다.',
  },
  immutable_ledger_fields: {
    code: 'IMMUTABLE_RECORD',
    message: '원장의 식별·귀속 필드는 변경할 수 없습니다.',
  },
  immutable_company_type: {
    code: 'FORBIDDEN',
    message: '기업 유형은 변경할 수 없습니다.',
  },
  immutable_business_registration_number: {
    code: 'FORBIDDEN',
    message: '사업자등록번호는 변경할 수 없습니다.',
  },
  immutable_user_tenant: { code: 'FORBIDDEN', message: '사용자의 소속 기업은 변경할 수 없습니다.' },
  immutable_confirmation_link: {
    code: 'FORBIDDEN',
    message: '확인 대상과 주체는 변경할 수 없습니다.',
  },
  immutable_partner_owner: { code: 'FORBIDDEN', message: '거래처의 소유 테넌트는 변경할 수 없습니다.' },
  audit_logs_is_append_only: {
    code: 'FORBIDDEN',
    message: '감사 로그는 수정·삭제할 수 없습니다.',
  },
  self_confirmation_not_allowed: {
    code: 'FORBIDDEN',
    message: '납품 기록 소유 기업은 스스로 확인할 수 없습니다.',
  },
  verification_requires_counterparty: {
    code: 'FORBIDDEN',
    message: '거래관계 확인은 상대 기업만 수행할 수 있습니다.',
  },
  counterparty_may_only_update_verification: {
    code: 'FORBIDDEN',
    message: '상대 기업은 확인 상태만 변경할 수 있습니다.',
  },
  self_role_escalation_not_allowed: {
    code: 'FORBIDDEN',
    message: '본인 권한은 스스로 변경할 수 없습니다.',
  },
  user_already_provisioned: { code: 'DUPLICATE', message: '이미 소속 기업이 있는 사용자입니다.' },
  company_already_registered: { code: 'DUPLICATE', message: '이미 등록된 사업자등록번호입니다.' },

  // Part 2 (증빙·보안)
  hash_mismatch: {
    code: 'HASH_MISMATCH',
    message: '원본의 해시값이 등록된 값과 일치하지 않습니다.',
  },
  access_not_approved: { code: 'ACCESS_NOT_APPROVED', message: '승인되지 않은 열람 요청입니다.' },
  access_expired: { code: 'ACCESS_EXPIRED', message: '열람 권한이 만료되었습니다.' },
  access_request_not_found: { code: 'NOT_FOUND', message: '열람 요청을 찾을 수 없습니다.' },
  access_already_resolved: { code: 'ALREADY_RESOLVED', message: '이미 처리된 열람 요청입니다.' },
  data_hash_not_found: { code: 'NOT_FOUND', message: '등록된 증빙 해시를 찾을 수 없습니다.' },
  source_not_found: { code: 'NOT_FOUND', message: '증빙의 근거가 되는 기록을 찾을 수 없습니다.' },
  invalid_hash_value: { code: 'VALIDATION_FAILED', message: '해시값 형식이 올바르지 않습니다.' },
  invalid_scope: { code: 'VALIDATION_FAILED', message: '열람 범위가 올바르지 않습니다.' },
  purpose_required: { code: 'VALIDATION_FAILED', message: '심사 목적을 입력해야 합니다.' },
  invalid_expiry: { code: 'VALIDATION_FAILED', message: '열람 기간이 올바르지 않습니다.' },
  not_yet_expired: { code: 'VALIDATION_FAILED', message: '아직 만료되지 않은 요청입니다.' },
  invalid_target_company: {
    code: 'VALIDATION_FAILED',
    message: '금융기관을 열람 대상으로 지정할 수 없습니다.',
  },
  invalid_status_transition: {
    code: 'VALIDATION_FAILED',
    message: '허용되지 않은 상태 변경입니다.',
  },
  request_must_start_pending: {
    code: 'VALIDATION_FAILED',
    message: '열람 요청은 대기 상태로만 생성할 수 있습니다.',
  },
  partner_must_start_unverified: {
    code: 'VALIDATION_FAILED',
    message: '거래처는 미확인 상태로만 생성할 수 있습니다.',
  },
  confirmation_must_start_pending: {
    code: 'VALIDATION_FAILED',
    message: '확인 요청은 대기 상태로만 생성할 수 있습니다.',
  },
  scope_transaction_not_owned: {
    code: 'FORBIDDEN',
    message: '열람 범위에 대상 기업의 납품 기록이 아닌 항목이 있습니다.',
  },
  source_out_of_scope: {
    code: 'FORBIDDEN',
    message: '승인된 열람 범위에 포함되지 않은 증빙입니다.',
  },
  requester_must_be_financial_institution: {
    code: 'FORBIDDEN',
    message: '열람 요청은 금융기관만 생성할 수 있습니다.',
  },
  storage_path_tenant_mismatch: {
    code: 'FORBIDDEN',
    message: '저장 경로는 자사 프리픽스로 시작해야 합니다.',
  },
  data_hashes_is_append_only: {
    code: 'FORBIDDEN',
    message: '증빙 해시는 수정·삭제할 수 없습니다.',
  },
  immutable_access_request: {
    code: 'FORBIDDEN',
    message: '열람 요청의 주체·대상·범위는 변경할 수 없습니다.',
  },
  verification_required: {
    code: 'FORBIDDEN',
    message: '해시 검증에 성공한 기록이 없으면 전송할 수 없습니다.',
  },
  hashed_evidence_is_immutable: {
    code: 'IMMUTABLE_RECORD',
    message: '증빙 해시가 등록된 거래 기록은 변경할 수 없습니다.',
  },

  // 키 자료 · 봉인 전달
  admin_required: { code: 'FORBIDDEN', message: '관리자만 수행할 수 있는 작업입니다.' },
  invalid_salt: { code: 'VALIDATION_FAILED', message: 'salt 형식이 올바르지 않습니다.' },
  invalid_public_key: { code: 'VALIDATION_FAILED', message: 'RSA 공개키(JWK)가 아닙니다.' },
  private_key_rejected: {
    code: 'FORBIDDEN',
    message: '비밀키가 포함된 키는 등록할 수 없습니다. 공개키만 등록해 주세요.',
  },
  immutable_encryption_salt: {
    code: 'IMMUTABLE_RECORD',
    message: '암호화 salt 는 변경할 수 없습니다. 기존 증빙을 열 수 없게 됩니다.',
  },
  transfer_not_found: { code: 'NOT_FOUND', message: '전달 기록을 찾을 수 없습니다.' },
  transfer_direction_mismatch: {
    code: 'FORBIDDEN',
    message: '해당 열람 요청의 당사자가 아닙니다.',
  },
  transfer_already_verified: {
    code: 'ALREADY_RESOLVED',
    message: '이미 검증 결과가 기록된 전달입니다.',
  },
  transfer_is_append_only: {
    code: 'FORBIDDEN',
    message: '전달 기록은 삭제할 수 없습니다.',
  },
  immutable_transfer: {
    code: 'IMMUTABLE_RECORD',
    message: '전달 기록의 내용은 변경할 수 없습니다.',
  },
  recipient_key_missing: {
    code: 'VALIDATION_FAILED',
    message: '수신 기업이 아직 공개키를 등록하지 않았습니다.',
  },
  recipient_key_changed: {
    code: 'VALIDATION_FAILED',
    message: '수신 기업의 공개키가 변경되었습니다. 다시 봉인해 주세요.',
  },
  storage_path_mismatch: {
    code: 'FORBIDDEN',
    message: '전달 경로 규칙에 맞지 않습니다.',
  },

  // 사업자등록 진위확인
  business_verification_required: {
    code: 'FORBIDDEN',
    message: '국세청 사업자등록 진위확인을 통과해야 기업을 등록할 수 있습니다.',
  },
  business_verification_expired: {
    code: 'VALIDATION_FAILED',
    message: '진위확인 결과가 만료되었습니다. 다시 등록을 시도해 주세요.',
  },
  invalid_business_start_date: {
    code: 'VALIDATION_FAILED',
    message: '개업일자가 올바르지 않습니다.',
  },
  verification_rate_limited: {
    code: 'RATE_LIMITED',
    message: '진위확인 시도가 너무 많습니다. 1시간 후에 다시 시도해 주세요.',
  },
  verification_secret_missing: {
    code: 'UNEXPECTED',
    message: '진위확인 설정이 완료되지 않았습니다. 운영자에게 문의해 주세요.',
  },
  verification_attempts_is_append_only: {
    code: 'FORBIDDEN',
    message: '진위확인 기록은 수정·삭제할 수 없습니다.',
  },
  immutable_business_verification: {
    code: 'IMMUTABLE_RECORD',
    message: '사업자 진위확인 기록은 변경할 수 없습니다.',
  },
  immutable_business_start_date: {
    code: 'IMMUTABLE_RECORD',
    message: '개업일자는 변경할 수 없습니다.',
  },

  // 거래처·품목 정리
  lookup_rate_limited: {
    code: 'RATE_LIMITED',
    message: '거래처 조회가 너무 많습니다. 잠시 후 다시 시도해 주세요.',
  },
  item_in_use: {
    code: 'VALIDATION_FAILED',
    message: '입출고 기록이 있는 품목은 삭제할 수 없습니다. 원장의 근거가 사라지기 때문입니다.',
  },
  partner_in_use: {
    code: 'VALIDATION_FAILED',
    message: '거래 기록이 있는 거래처는 삭제할 수 없습니다. 원장의 근거가 사라지기 때문입니다.',
  },
  immutable_tax_invoice_match: {
    code: 'IMMUTABLE_RECORD',
    message: '세금계산서 연결은 변경·삭제할 수 없습니다.',
  },

  // 세금계산서 대조
  invalid_approval_number: {
    code: 'VALIDATION_FAILED',
    message: '국세청 승인번호는 숫자 24자리여야 합니다.',
  },
  approval_number_date_mismatch: {
    code: 'VALIDATION_FAILED',
    message: '승인번호 앞 8자리가 작성일자와 다릅니다. 사업자등록증이 아니라 세금계산서를 보고 입력해 주세요.',
  },
  tax_invoice_role_mismatch: {
    code: 'FORBIDDEN',
    message: '매출세금계산서의 공급자와 매입세금계산서의 공급받는자는 자사여야 합니다.',
  },
  tax_invoice_is_evidence: {
    code: 'IMMUTABLE_RECORD',
    message: '대조가 끝난 세금계산서는 삭제할 수 없습니다.',
  },
  tax_invoice_already_matched: {
    code: 'ALREADY_RESOLVED',
    message: '이미 대조된 세금계산서입니다.',
  },
  immutable_tax_invoice: {
    code: 'IMMUTABLE_RECORD',
    message: '세금계산서 내용은 변경할 수 없습니다.',
  },

  // 직원 초대
  invitation_not_found: { code: 'NOT_FOUND', message: '초대를 찾을 수 없습니다.' },
  invitation_expired: { code: 'ACCESS_EXPIRED', message: '초대가 만료되었습니다.' },
  invitation_already_resolved: {
    code: 'ALREADY_RESOLVED',
    message: '이미 처리된 초대입니다.',
  },
  invitation_email_mismatch: {
    code: 'FORBIDDEN',
    message: '초대받은 이메일과 로그인 계정이 다릅니다.',
  },
  immutable_invitation: {
    code: 'IMMUTABLE_RECORD',
    message: '초대의 대상과 발신자는 변경할 수 없습니다.',
  },
  user_already_member: { code: 'DUPLICATE', message: '이미 이 기업에 속한 사용자입니다.' },
  invalid_email: { code: 'VALIDATION_FAILED', message: '이메일 형식이 올바르지 않습니다.' },
  invalid_user_name: { code: 'VALIDATION_FAILED', message: '담당자명을 입력해 주세요.' },
  platform_admin_required: { code: 'FORBIDDEN', message: '플랫폼 관리자만 수행할 수 있습니다.' },
  platform_admin_tenant_conflict: {
    code: 'FORBIDDEN',
    message: '플랫폼 관리자 계정은 고객사 계정과 함께 사용할 수 없습니다.',
  },
  invalid_institution_review: {
    code: 'VALIDATION_FAILED',
    message: '심사 결정과 내부 확인번호를 확인해 주세요.',
  },
  institution_not_found: { code: 'NOT_FOUND', message: '금융기관 신청 정보를 찾을 수 없습니다.' },
  institution_business_verification_required: {
    code: 'FORBIDDEN',
    message: '국세청 진위확인이 완료된 금융기관만 승인할 수 있습니다.',
  },
  institution_not_approved: {
    code: 'FORBIDDEN',
    message: '승인된 금융기관이 아닙니다.',
  },
  platform_admin_not_found: { code: 'NOT_FOUND', message: '플랫폼 관리자 계정을 찾을 수 없습니다.' },
  platform_admin_self_disable: {
    code: 'FORBIDDEN',
    message: '현재 로그인한 관리자 계정은 스스로 중지할 수 없습니다.',
  },
  last_platform_admin_required: {
    code: 'FORBIDDEN',
    message: '활성 플랫폼 관리자는 최소 1명 필요합니다.',
  },
  invalid_platform_admin_change: {
    code: 'VALIDATION_FAILED',
    message: '관리자 상태 변경값이 올바르지 않습니다.',
  },
  invalid_incident_target: {
    code: 'VALIDATION_FAILED',
    message: '사업자등록번호와 사건번호를 확인해 주세요.',
  },
  invalid_incident_change: {
    code: 'VALIDATION_FAILED',
    message: '사고 대응 사유, 사건번호와 확인 항목을 점검해 주세요.',
  },
  incident_target_not_found: {
    code: 'NOT_FOUND',
    message: '사고 대응 대상 회사를 찾을 수 없습니다.',
  },
  incident_user_not_found: {
    code: 'NOT_FOUND',
    message: '사고 대응 대상 계정을 찾을 수 없습니다.',
  },
  incident_state_unchanged: {
    code: 'ALREADY_RESOLVED',
    message: '이미 같은 접근 상태입니다. 최신 상태를 다시 확인해 주세요.',
  },
  invalid_lockdown_change: {
    code: 'VALIDATION_FAILED',
    message: '전체 중지 사유·사건번호·고객 안내 문구(5~200자)를 확인해 주세요.',
  },
  invalid_member_directory: { code: 'VALIDATION_FAILED', message: '회원 목록 조건을 확인해 주세요.' },
  invalid_member_reveal: { code: 'VALIDATION_FAILED', message: '열람 사유와 문의·사건번호를 확인해 주세요.' },
  invalid_platform_notice: {
    code: 'VALIDATION_FAILED',
    message: '공지는 한 줄 5~200자, 종료 시각은 5분 뒤부터 30일 안이어야 합니다.',
  },
};

/** SQLSTATE → 도메인 오류 (토큰 매칭 실패 시 폴백) */
const SQLSTATE_MAP: Record<string, { code: ErrorCode; message: string }> = {
  '42501': { code: 'FORBIDDEN', message: '해당 작업에 대한 권한이 없습니다.' },
  '23505': { code: 'DUPLICATE', message: '이미 존재하는 데이터입니다.' },
  '23503': { code: 'NOT_FOUND', message: '참조 대상을 찾을 수 없습니다.' },
  '23514': { code: 'VALIDATION_FAILED', message: '입력값이 제약 조건을 만족하지 않습니다.' },
  '22023': { code: 'VALIDATION_FAILED', message: '입력값이 올바르지 않습니다.' },
  '22P02': { code: 'VALIDATION_FAILED', message: '입력 형식이 올바르지 않습니다.' },
  '53400': { code: 'RATE_LIMITED', message: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' },
  PGRST116: { code: 'NOT_FOUND', message: '데이터를 찾을 수 없습니다.' },
  PGRST301: { code: 'UNAUTHENTICATED', message: '세션이 만료되었습니다. 다시 로그인해 주세요.' },
};

interface MaybePostgrestError {
  message?: unknown;
  code?: unknown;
  details?: unknown;
}

export function toActionError(error: unknown): ActionError {
  const raw = (error ?? {}) as MaybePostgrestError;
  const message = typeof raw.message === 'string' ? raw.message : '';
  const sqlstate = typeof raw.code === 'string' ? raw.code : undefined;

  const token = message.split(':', 1)[0]?.trim();
  const byToken = token ? TOKEN_MAP[token] : undefined;
  if (byToken) {
    return { ...byToken, cause: sqlstate ?? token };
  }

  if (sqlstate) {
    const bySqlstate = SQLSTATE_MAP[sqlstate];
    if (bySqlstate) {
      return { ...bySqlstate, cause: sqlstate };
    }
  }

  return {
    code: 'UNEXPECTED',
    message: '요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.',
    cause: sqlstate,
  };
}
