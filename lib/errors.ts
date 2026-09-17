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
};

/** SQLSTATE → 도메인 오류 (토큰 매칭 실패 시 폴백) */
const SQLSTATE_MAP: Record<string, { code: ErrorCode; message: string }> = {
  '42501': { code: 'FORBIDDEN', message: '해당 작업에 대한 권한이 없습니다.' },
  '23505': { code: 'DUPLICATE', message: '이미 존재하는 데이터입니다.' },
  '23503': { code: 'NOT_FOUND', message: '참조 대상을 찾을 수 없습니다.' },
  '23514': { code: 'VALIDATION_FAILED', message: '입력값이 제약 조건을 만족하지 않습니다.' },
  '22023': { code: 'VALIDATION_FAILED', message: '입력값이 올바르지 않습니다.' },
  '22P02': { code: 'VALIDATION_FAILED', message: '입력 형식이 올바르지 않습니다.' },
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
    cause: sqlstate ?? (message || undefined),
  };
}
