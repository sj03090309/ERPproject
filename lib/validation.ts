import { z } from 'zod';
import { fail, ok, type ActionResult } from '@/lib/errors';

// 숫자 제약 ------------------------------------------------------------------
// DB 컬럼이 numeric(18,4) 이므로 정수부 14자리 / 소수부 4자리로 제한한다.
const NUMERIC_18_4_MAX = 99_999_999_999_999;

function hasAtMostFourDecimals(value: number): boolean {
  const text = value.toString();
  if (text.includes('e') || text.includes('E')) return false;
  const fraction = text.split('.')[1] ?? '';
  return fraction.length <= 4;
}

const decimalNumber = (label: string) =>
  z
    .number()
    .finite(`${label}은(는) 유한한 숫자여야 합니다`)
    .max(NUMERIC_18_4_MAX, `${label}이(가) 허용 범위를 초과했습니다`)
    .refine(hasAtMostFourDecimals, `${label}은(는) 소수점 4자리까지만 입력할 수 있습니다`);

export const quantitySchema = decimalNumber('수량').refine(
  (value) => value > 0,
  '수량은 0 보다 커야 합니다',
);
export const unitPriceSchema = decimalNumber('단가').refine(
  (value) => value >= 0,
  '단가는 0 이상이어야 합니다',
);
export const safetyStockSchema = decimalNumber('안전재고').refine(
  (value) => value >= 0,
  '안전재고는 0 이상이어야 합니다',
);

// 사업자등록번호 --------------------------------------------------------------
const BRN_WEIGHTS = [1, 3, 7, 1, 3, 7, 1, 3, 5];

/** 국세청 사업자등록번호 체크디짓 검증 */
export function isValidBusinessRegistrationNumber(value: string): boolean {
  const digits = value.replace(/\D/g, '');
  if (!/^\d{10}$/.test(digits)) return false;

  const numbers = [...digits].map(Number);
  let sum = 0;
  for (let index = 0; index < 9; index += 1) {
    sum += numbers[index] * BRN_WEIGHTS[index];
  }
  sum += Math.floor((numbers[8] * 5) / 10);

  return (10 - (sum % 10)) % 10 === numbers[9];
}

export const businessRegistrationNumberSchema = z
  .string()
  .transform((value) => value.replace(/\D/g, ''))
  .refine((value) => /^\d{10}$/.test(value), '사업자등록번호는 숫자 10자리여야 합니다')
  .refine(isValidBusinessRegistrationNumber, '유효하지 않은 사업자등록번호입니다');

// 공통 필드 ------------------------------------------------------------------
const requiredText = (label: string, max = 200) =>
  z.string().trim().min(1, `${label}을(를) 입력해 주세요`).max(max, `${label}이(가) 너무 깁니다`);

/** 빈 문자열은 null 로, 미지정(undefined)은 그대로 둔다 (PATCH 시 무시되도록) */
const optionalText = (max = 500) =>
  z
    .string()
    .trim()
    .max(max, `입력값이 너무 깁니다 (최대 ${max}자)`)
    .transform((value) => (value.length === 0 ? null : value))
    .nullish();

const optionalPhone = z
  .string()
  .trim()
  .transform((value) => (value.length === 0 ? null : value))
  .refine(
    (value) => value === null || /^[0-9+\-()\s]{7,20}$/.test(value),
    '연락처 형식이 올바르지 않습니다',
  )
  .nullish();

// DB CHECK 제약과 동일한 패턴을 사용한다
const optionalEmail = z
  .string()
  .trim()
  .transform((value) => (value.length === 0 ? null : value))
  .refine(
    (value) => value === null || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value),
    '이메일 형식이 올바르지 않습니다',
  )
  .nullish();

/**
 * 검색어는 PostgREST 필터 문자열(`or=(a.ilike.%x%,b.ilike.%x%)`)에 보간되므로
 * 구분자·와일드카드 문자를 제거한다. (테넌트 격리는 RLS 가 담당하지만,
 * 필터 구문 자체가 조작되는 것은 입력 단계에서 막는다.)
 */
const searchText = z
  .string()
  .trim()
  .max(100, '검색어가 너무 깁니다')
  .transform((value) => {
    const cleaned = value
      .replace(/[,.()%*:\\"'`]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return cleaned.length > 0 ? cleaned : undefined;
  })
  .optional();

const dateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, '일자는 YYYY-MM-DD 형식이어야 합니다')
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }, '존재하지 않는 날짜입니다');

/**
 * 개업일자. 국세청 진위확인의 필수 입력값이다.
 * 상한은 DB 의 bootstrap_company_and_owner 와 같은 기준(UTC 오늘)을 쓴다.
 * 두 곳이 어긋나면 사용자가 이해할 수 없는 지점에서 거절당한다.
 */
const businessStartDate = dateString
  .refine((value) => value >= '1948-01-01', '개업일자가 올바르지 않습니다')
  .refine(
    (value) => value <= new Date().toISOString().slice(0, 10),
    '개업일자는 미래일 수 없습니다',
  );

export const partnerTypeSchema = z.enum(['vendor', 'customer', 'both']);
export const paymentMethodSchema = z.enum(['cash', 'promissory_note', 'win_win_payment', 'other']);
export const itemTypeSchema = z.enum(['raw_material', 'wip', 'finished_goods']);
export const verificationStatusSchema = z.enum(['unverified', 'pending', 'verified']);
export const confirmationStatusSchema = z.enum(['pending', 'confirmed', 'disputed']);

export const companyTypeSchema = z.enum(['supplier', 'buyer', 'financial_institution']);

// 인증 · 온보딩 ---------------------------------------------------------------
const emailField = z
  .string()
  .trim()
  .refine((value) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value), '이메일 형식이 올바르지 않습니다');

/**
 * 로그인용. 기존 비밀번호를 거부하면 안 되므로 형식만 느슨하게 본다.
 * 실제 정책 판정은 Supabase Auth 가 한다.
 */
export const credentialsSchema = z.object({
  email: emailField,
  password: z.string().min(1, '비밀번호를 입력해 주세요').max(200),
});

// Supabase Auth 의 Email 프로바이더 정책(최소 길이 + 대소문자·숫자·기호)과 맞춘 값.
// 대시보드 정책을 바꾸면 이 상수도 함께 조정해야 한다.
export const PASSWORD_MIN_LENGTH = 8;
const PASSWORD_SYMBOLS = /[!@#$%^&*()_+\-=[\]{};'\\:"|<>?,./`~]/;

/** 회원가입용. 서버에 다녀오기 전에 같은 기준으로 먼저 걸러 준다. */
export const signUpSchema = z.object({
  email: emailField,
  password: z
    .string()
    .min(PASSWORD_MIN_LENGTH, `비밀번호는 ${PASSWORD_MIN_LENGTH}자 이상이어야 합니다`)
    .max(200)
    .refine((value) => /[a-z]/.test(value), '소문자를 포함해야 합니다')
    .refine((value) => /[A-Z]/.test(value), '대문자를 포함해야 합니다')
    .refine((value) => /\d/.test(value), '숫자를 포함해야 합니다')
    .refine((value) => PASSWORD_SYMBOLS.test(value), '기호를 포함해야 합니다'),
});

export const emailOnlySchema = z.object({
  email: emailField,
});

/** 재설정 시에도 가입과 같은 강도를 요구한다 */
export const newPasswordSchema = z.object({
  password: signUpSchema.shape.password,
});

export const bootstrapCompanySchema = z.object({
  businessRegistrationNumber: businessRegistrationNumberSchema,
  name: requiredText('기업명'),
  /** 국세청 진위확인은 사업자등록번호 · 개업일자 · 대표자명 세 값이 모두 맞아야 통과한다 */
  representativeName: requiredText('대표자명', 100),
  businessStartDate,
  companyType: companyTypeSchema,
  userName: requiredText('담당자명', 100),
  tier: z.number().int().min(1).max(5).nullish(),
  industry: optionalText(100),
  address: optionalText(),
});

// 세금계산서 -----------------------------------------------------------------
export const taxInvoiceRoleSchema = z.enum(['supplier', 'buyer']);

/**
 * 국세청 승인번호: 24자리 = 작성연월일(8) + 시스템사업자 표준인증번호(8) + 발급일련번호(8).
 * 하이픈이 섞여 들어오는 일이 잦아 숫자만 남긴다.
 */
export const ntsApprovalNumberSchema = z
  .string()
  .transform((value) => value.replace(/\D/g, ''))
  .refine((value) => /^\d{24}$/.test(value), '국세청 승인번호는 숫자 24자리여야 합니다');

export const registerTaxInvoiceSchema = z
  .object({
    role: taxInvoiceRoleSchema,
    ntsApprovalNumber: ntsApprovalNumberSchema,
    issueDate: dateString,
    supplierBusinessNumber: businessRegistrationNumberSchema,
    buyerBusinessNumber: businessRegistrationNumberSchema,
    supplyAmount: decimalNumber('공급가액').refine((v) => v > 0, '공급가액은 0 보다 커야 합니다'),
    taxAmount: decimalNumber('세액')
      .refine((v) => v >= 0, '세액은 0 이상이어야 합니다')
      .default(0),
  })
  .refine(
    (v) => v.supplierBusinessNumber !== v.buyerBusinessNumber,
    { message: '공급자와 공급받는자가 같을 수 없습니다', path: ['buyerBusinessNumber'] },
  )
  .refine(
    // 승인번호 앞 8자리는 작성연월일이다. 여기서 걸러 주지 않으면
    // DB 제약에 걸려 원인을 알기 어려운 오류가 난다.
    (v) => v.ntsApprovalNumber.slice(0, 8) === v.issueDate.replace(/-/g, ''),
    { message: '승인번호 앞 8자리가 작성일자와 다릅니다', path: ['ntsApprovalNumber'] },
  );

export const listTaxInvoicesSchema = z.object({
  role: taxInvoiceRoleSchema.optional(),
  limit: z.number().int().min(1).max(200).default(100),
  offset: z.number().int().min(0).default(0),
});

export const taxInvoiceIdSchema = z.object({
  id: z.uuid('세금계산서 식별자 형식이 올바르지 않습니다'),
});

// 거래처 ---------------------------------------------------------------------
export const createPartnerSchema = z.object({
  name: requiredText('거래처명'),
  partnerType: partnerTypeSchema,
  /** 상대가 플랫폼 가입 기업이면 해당 companies.id */
  partnerCompanyId: z.uuid('기업 식별자 형식이 올바르지 않습니다').nullish(),
  businessRegistrationNumber: businessRegistrationNumberSchema.nullish(),
  representativeName: optionalText(100),
  industry: optionalText(100),
  address: optionalText(),
  contactName: optionalText(100),
  contactPhone: optionalPhone,
  contactEmail: optionalEmail,
  paymentMethod: paymentMethodSchema.default('cash'),
  paymentTermDays: z
    .number()
    .int('결제 기일은 정수여야 합니다')
    .min(0, '결제 기일은 0 이상이어야 합니다')
    .max(365, '결제 기일은 365일 이내여야 합니다')
    .default(60),
});

/**
 * 부분 수정용. 값을 주지 않으면 변경하지 않고, null 을 주면 해당 항목을 비운다.
 * verification_status 는 여기서 다루지 않는다(상대 기업 확인 절차 전용 RPC).
 */
export const updatePartnerSchema = z.object({
  id: z.uuid('거래처 식별자 형식이 올바르지 않습니다'),
  name: requiredText('거래처명').optional(),
  partnerType: partnerTypeSchema.optional(),
  partnerCompanyId: z.uuid('기업 식별자 형식이 올바르지 않습니다').nullable().optional(),
  businessRegistrationNumber: businessRegistrationNumberSchema.nullable().optional(),
  representativeName: optionalText(100),
  industry: optionalText(100),
  address: optionalText(),
  contactName: optionalText(100),
  contactPhone: optionalPhone,
  contactEmail: optionalEmail,
  paymentMethod: paymentMethodSchema.optional(),
  paymentTermDays: z.number().int().min(0).max(365).optional(),
});

export const listPartnersSchema = z.object({
  partnerType: partnerTypeSchema.optional(),
  verificationStatus: verificationStatusSchema.optional(),
  search: searchText,
  limit: z.number().int().min(1).max(200).default(50),
  offset: z.number().int().min(0).default(0),
});

export const partnerIdSchema = z.object({
  partnerId: z.uuid('거래처 식별자 형식이 올바르지 않습니다'),
});

export const respondPartnerVerificationSchema = partnerIdSchema.extend({
  decision: z.enum(['confirm', 'reject']),
});

// 품목 -----------------------------------------------------------------------
export const createItemSchema = z.object({
  itemCode: requiredText('품목코드', 50),
  name: requiredText('품목명'),
  spec: optionalText(200),
  unit: z.string().trim().min(1, '단위를 입력해 주세요').max(20).default('EA'),
  itemType: itemTypeSchema,
  safetyStock: safetyStockSchema.default(0),
});

export const itemIdSchema = z.object({
  id: z.uuid('품목 식별자 형식이 올바르지 않습니다'),
});

/** 부분 수정. 값을 주지 않으면 변경하지 않는다. 품목코드는 원장 참조의 기준이라 바꾸지 않는다. */
export const updateItemSchema = itemIdSchema.extend({
  name: requiredText('품목명').optional(),
  spec: optionalText(200),
  unit: z.string().trim().min(1, '단위를 입력해 주세요').max(20).optional(),
  itemType: itemTypeSchema.optional(),
  safetyStock: safetyStockSchema.optional(),
});

export const listItemsSchema = z.object({
  itemType: itemTypeSchema.optional(),
  search: searchText,
  limit: z.number().int().min(1).max(200).default(50),
  offset: z.number().int().min(0).default(0),
});

// 입출고 ---------------------------------------------------------------------
const transactionBaseSchema = z.object({
  itemId: z.uuid('품목 식별자 형식이 올바르지 않습니다'),
  partnerId: z.uuid('거래처 식별자 형식이 올바르지 않습니다'),
  quantity: quantitySchema,
  unitPrice: unitPriceSchema,
  transactionDate: dateString,
  lotNumber: optionalText(50),
  warehouse: optionalText(50),
  statementNo: optionalText(50),
  purchaseOrderNo: optionalText(50),
  taxInvoiceNo: optionalText(50),
});

export const recordInboundSchema = transactionBaseSchema;
export const recordOutboundSchema = transactionBaseSchema;

export const getInventoryBalanceSchema = z.object({
  itemId: z.uuid('품목 식별자 형식이 올바르지 않습니다').optional(),
  itemType: itemTypeSchema.optional(),
  search: searchText,
  includeHistory: z.boolean().default(false),
  historyLimit: z.number().int().min(1).max(200).default(50),
});

// 납품 확인 ------------------------------------------------------------------
export const confirmDeliverySchema = z
  .object({
    confirmationId: z.uuid('확인 요청 식별자 형식이 올바르지 않습니다'),
    decision: z.enum(['confirm', 'dispute']),
    disputeReason: z.string().trim().max(500).optional(),
  })
  .refine((value) => value.decision !== 'dispute' || (value.disputeReason?.length ?? 0) > 0, {
    message: '이의제기 사유를 입력해 주세요',
    path: ['disputeReason'],
  });

export const listDeliveryConfirmationsSchema = z.object({
  /**
   * 하나 또는 여러 상태. 이의제기는 확인과 함께 '처리 완료'로 묶어 보여줘야 한다 —
   * 자기가 한 처리인데 목록에서 사라지면 기록이 없는 것처럼 보인다.
   */
  status: z
    .union([confirmationStatusSchema, z.array(confirmationStatusSchema).min(1)])
    .default('pending'),
  limit: z.number().int().min(1).max(200).default(50),
  offset: z.number().int().min(0).default(0),
});

// 증빙·보안 (Part 2) ---------------------------------------------------------
export const hashDataTypeSchema = z.enum([
  'tax_invoice',
  'transaction_statement',
  'promissory_note',
  'purchase_order',
  'inventory_record',
]);

export const hashSourceTypeSchema = z.enum(['inventory_transaction', 'delivery_confirmation']);

export const accessRequestStatusSchema = z.enum(['PENDING', 'APPROVED', 'REJECTED', 'EXPIRED']);

const sha256HexSchema = z
  .string()
  .trim()
  .transform((value) => value.toLowerCase())
  .refine((value) => /^[0-9a-f]{64}$/.test(value), 'SHA-256 해시는 16진수 64자여야 합니다');

/** evidence 버킷 경로 규칙: <company_id>/<data_type>/<uuid>.enc */
const storagePathSchema = z
  .string()
  .trim()
  .max(500)
  .refine(
    (value) =>
      /^[0-9a-fA-F-]{36}\/(tax_invoice|transaction_statement|promissory_note|purchase_order|inventory_record)\/[A-Za-z0-9._-]+\.enc$/.test(
        value,
      ),
    '저장 경로 형식이 올바르지 않습니다',
  )
  .nullish();

export const registerDataHashSchema = z.object({
  dataType: hashDataTypeSchema,
  sourceType: hashSourceTypeSchema,
  sourceId: z.uuid('원본 식별자 형식이 올바르지 않습니다'),
  hashValue: sha256HexSchema,
  storagePath: storagePathSchema,
});

export const listDataHashesSchema = z.object({
  dataType: hashDataTypeSchema.optional(),
  sourceType: hashSourceTypeSchema.optional(),
  sourceId: z.uuid().optional(),
  limit: z.number().int().min(1).max(200).default(50),
  offset: z.number().int().min(0).default(0),
});

export const requestDataAccessSchema = z.object({
  targetCompanyId: z.uuid('기업 식별자 형식이 올바르지 않습니다'),
  transactionIds: z
    .array(z.uuid('거래 식별자 형식이 올바르지 않습니다'))
    .min(1, '열람 대상 거래를 1건 이상 지정해 주세요')
    .max(500, '한 번에 최대 500건까지 요청할 수 있습니다'),
  purpose: requiredText('심사 목적', 500),
});

export const resolveDataAccessSchema = z.object({
  accessRequestId: z.uuid('열람 요청 식별자 형식이 올바르지 않습니다'),
  decision: z.enum(['approve', 'reject']),
  expiresInHours: z
    .number()
    .int('열람 기간은 정수 시간이어야 합니다')
    .min(1, '열람 기간은 1시간 이상이어야 합니다')
    .max(720, '열람 기간은 30일(720시간) 이내여야 합니다')
    .default(72),
});

export const listAccessRequestsSchema = z.object({
  status: accessRequestStatusSchema.optional(),
  limit: z.number().int().min(1).max(200).default(50),
  offset: z.number().int().min(0).default(0),
});

export const accessRequestIdSchema = z.object({
  accessRequestId: z.uuid('열람 요청 식별자 형식이 올바르지 않습니다'),
});

export const userRoleSchema = z.enum(['admin', 'staff']);

// 직원 초대 ------------------------------------------------------------------
export const inviteUserSchema = z.object({
  email: emailField,
  role: userRoleSchema.default('staff'),
});

export const invitationIdSchema = z.object({
  invitationId: z.uuid('초대 식별자 형식이 올바르지 않습니다'),
});

export const acceptInvitationSchema = invitationIdSchema.extend({
  userName: requiredText('담당자명', 100),
});

// 키 자료 · 봉인 전달 ---------------------------------------------------------
const UUID_SEGMENT = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const TRANSFER_PATH = new RegExp(`^${UUID_SEGMENT}/${UUID_SEGMENT}/[A-Za-z0-9._-]+\\.sealed$`);

const base64Text = (label: string, max = 4096) =>
  z
    .string()
    .trim()
    .min(1, `${label}을(를) 입력해 주세요`)
    .max(max, `${label}이(가) 너무 깁니다`)
    .refine((value) => /^[A-Za-z0-9+/]+={0,2}$/.test(value), `${label} 형식이 올바르지 않습니다`);

export const setEncryptionSaltSchema = z.object({
  salt: base64Text('salt', 128).refine(
    (value) => value.length >= 16,
    'salt 길이가 부족합니다',
  ),
});

/** 공개키만 허용한다. 비밀키 성분이 섞여 있으면 거부한다(실수 방지). */
const publicKeyJwkSchema = z
  .record(z.string(), z.unknown())
  .refine(
    (jwk) => jwk.kty === 'RSA' && typeof jwk.n === 'string' && typeof jwk.e === 'string',
    'RSA 공개키(JWK)가 아닙니다',
  )
  .refine(
    (jwk) => !['d', 'p', 'q', 'dp', 'dq', 'qi'].some((key) => key in jwk),
    '비밀키 성분이 포함된 JWK 는 등록할 수 없습니다',
  );

export const registerPublicKeySchema = z.object({
  publicKeyJwk: publicKeyJwkSchema,
});

export const sealEvidenceTransferSchema = z.object({
  accessRequestId: z.uuid('열람 요청 식별자 형식이 올바르지 않습니다'),
  dataHashId: z.uuid('증빙 식별자 형식이 올바르지 않습니다'),
  storagePath: z
    .string()
    .trim()
    .refine((value) => TRANSFER_PATH.test(value), '전달 경로 형식이 올바르지 않습니다'),
  wrappedKey: base64Text('봉인 키'),
  iv: base64Text('IV', 64),
  byteSize: z
    .number()
    .int('파일 크기는 정수여야 합니다')
    .positive('빈 파일은 전달할 수 없습니다')
    .max(50 * 1024 * 1024, '전달 가능한 최대 크기는 50MB 입니다'),
});

export const recordTransferVerificationSchema = z.object({
  transferId: z.uuid('전달 식별자 형식이 올바르지 않습니다'),
  computedHash: sha256HexSchema,
});

// 감사 로그 ------------------------------------------------------------------
export const listAuditLogsSchema = z.object({
  action: z
    .enum([
      'partner.verification_requested',
      'partner.verification_confirmed',
      'inventory.inbound_recorded',
      'inventory.outbound_recorded',
      'delivery.confirmation_requested',
      'delivery.confirmed',
      'delivery.disputed',
      'hash.registered',
      'access.requested',
      'access.approved',
      'access.rejected',
      'access.expired',
      'verification.succeeded',
      'verification.failed',
      'data.transmitted',
    ])
    .optional(),
  limit: z.number().int().min(1).max(200).default(100),
  offset: z.number().int().min(0).default(0),
});

// 검증 실행 헬퍼 --------------------------------------------------------------
export function parseInput<S extends z.ZodType>(
  schema: S,
  input: unknown,
): ActionResult<z.output<S>> {
  const result = schema.safeParse(input);
  if (result.success) {
    return ok(result.data);
  }

  const flattened = z.flattenError(result.error);
  return fail('VALIDATION_FAILED', flattened.formErrors[0] ?? '입력값을 확인해 주세요.', {
    fieldErrors: flattened.fieldErrors as Record<string, string[]>,
  });
}

// 페이로드 타입 --------------------------------------------------------------
export type CredentialsInput = z.input<typeof credentialsSchema>;
export type SignUpInput = z.input<typeof signUpSchema>;
export type BootstrapCompanyInput = z.input<typeof bootstrapCompanySchema>;
export type EmailOnlyInput = z.input<typeof emailOnlySchema>;
export type NewPasswordInput = z.input<typeof newPasswordSchema>;
export type RegisterTaxInvoiceInput = z.input<typeof registerTaxInvoiceSchema>;
export type ListTaxInvoicesInput = z.input<typeof listTaxInvoicesSchema>;
export type TaxInvoiceIdInput = z.input<typeof taxInvoiceIdSchema>;
export type CreatePartnerInput = z.input<typeof createPartnerSchema>;
export type UpdatePartnerInput = z.input<typeof updatePartnerSchema>;
export type ListPartnersInput = z.input<typeof listPartnersSchema>;
export type PartnerIdInput = z.input<typeof partnerIdSchema>;
export type RespondPartnerVerificationInput = z.input<typeof respondPartnerVerificationSchema>;
export type CreateItemInput = z.input<typeof createItemSchema>;
export type UpdateItemInput = z.input<typeof updateItemSchema>;
export type ItemIdInput = z.input<typeof itemIdSchema>;
export type ListItemsInput = z.input<typeof listItemsSchema>;
export type RecordInboundInput = z.input<typeof recordInboundSchema>;
export type RecordOutboundInput = z.input<typeof recordOutboundSchema>;
export type GetInventoryBalanceInput = z.input<typeof getInventoryBalanceSchema>;
export type ConfirmDeliveryInput = z.input<typeof confirmDeliverySchema>;
export type ListDeliveryConfirmationsInput = z.input<typeof listDeliveryConfirmationsSchema>;
export type RegisterDataHashInput = z.input<typeof registerDataHashSchema>;
export type ListDataHashesInput = z.input<typeof listDataHashesSchema>;
export type RequestDataAccessInput = z.input<typeof requestDataAccessSchema>;
export type ResolveDataAccessInput = z.input<typeof resolveDataAccessSchema>;
export type ListAccessRequestsInput = z.input<typeof listAccessRequestsSchema>;
export type AccessRequestIdInput = z.input<typeof accessRequestIdSchema>;
export type SetEncryptionSaltInput = z.input<typeof setEncryptionSaltSchema>;
export type RegisterPublicKeyInput = z.input<typeof registerPublicKeySchema>;
export type SealEvidenceTransferInput = z.input<typeof sealEvidenceTransferSchema>;
export type RecordTransferVerificationInput = z.input<typeof recordTransferVerificationSchema>;
export type ListAuditLogsInput = z.input<typeof listAuditLogsSchema>;
export type InviteUserInput = z.input<typeof inviteUserSchema>;
export type InvitationIdInput = z.input<typeof invitationIdSchema>;
export type AcceptInvitationInput = z.input<typeof acceptInvitationSchema>;
