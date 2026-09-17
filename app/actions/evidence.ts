'use server';

import { resolveActionContext } from '@/lib/auth';
import { base64ToBytes, sha256Hex, CryptoError } from '@/lib/crypto';
import { fail, ok, toActionError, type ActionResult } from '@/lib/errors';
import {
  accessRequestIdSchema,
  listAccessRequestsSchema,
  listDataHashesSchema,
  parseInput,
  registerDataHashSchema,
  requestDataAccessSchema,
  resolveDataAccessSchema,
  verifyAndShareDataSchema,
  type AccessRequestIdInput,
  type ListAccessRequestsInput,
  type ListDataHashesInput,
  type RegisterDataHashInput,
  type RequestDataAccessInput,
  type ResolveDataAccessInput,
  type VerifyAndShareDataInput,
} from '@/lib/validation';
import type {
  AccessRequest,
  ApprovedEvidenceRow,
  DataHash,
  HashDataType,
} from '@/types/erp';

/**
 * 해시 커밋먼트 등록.
 * 클라이언트가 브라우저에서 암호화·해싱을 끝낸 뒤, 해시값과 블롭 경로만 보낸다.
 * 서버는 평문도 키도 받지 않는다.
 */
export async function registerDataHash(
  input: RegisterDataHashInput,
): Promise<ActionResult<DataHash>> {
  const parsed = parseInput(registerDataHashSchema, input);
  if (!parsed.ok) return parsed;

  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, companyId, request } = context.data;
  const values = parsed.data;

  // 저장 경로의 테넌트 프리픽스는 DB 트리거도 검증하지만, 여기서 먼저 걸러 낸다
  if (values.storagePath && !values.storagePath.startsWith(`${companyId}/`)) {
    return fail('FORBIDDEN', '저장 경로는 자사 프리픽스로 시작해야 합니다.');
  }

  const { data, error } = await supabase.rpc('register_data_hash', {
    p_data_type: values.dataType,
    p_source_type: values.sourceType,
    p_source_id: values.sourceId,
    p_hash_value: values.hashValue,
    p_storage_path: values.storagePath ?? undefined,
    p_ip_address: request.ipAddress ?? undefined,
    p_user_agent: request.userAgent ?? undefined,
  });

  if (error) return { ok: false, error: toActionError(error) };
  return ok(data as DataHash);
}

export async function listDataHashes(
  input: ListDataHashesInput = {},
): Promise<ActionResult<{ rows: DataHash[]; total: number }>> {
  const parsed = parseInput(listDataHashesSchema, input);
  if (!parsed.ok) return parsed;

  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, companyId } = context.data;
  const { dataType, sourceType, sourceId, limit, offset } = parsed.data;

  let query = supabase
    .from('data_hashes')
    .select('*', { count: 'exact' })
    .eq('company_id', companyId)
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1);

  if (dataType) query = query.eq('data_type', dataType);
  if (sourceType) query = query.eq('source_type', sourceType);
  if (sourceId) query = query.eq('source_id', sourceId);

  const { data, error, count } = await query;
  if (error) return { ok: false, error: toActionError(error) };

  return ok({ rows: data ?? [], total: count ?? 0 });
}

/** 금융기관이 특정 기업의 특정 거래 범위 열람을 요청한다. */
export async function requestDataAccess(
  input: RequestDataAccessInput,
): Promise<ActionResult<AccessRequest>> {
  const parsed = parseInput(requestDataAccessSchema, input);
  if (!parsed.ok) return parsed;

  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, companyId, companyType, request } = context.data;
  const values = parsed.data;

  if (companyType !== 'financial_institution') {
    return fail('FORBIDDEN', '열람 요청은 금융기관만 생성할 수 있습니다.');
  }

  if (values.targetCompanyId === companyId) {
    return fail('VALIDATION_FAILED', '자사를 열람 대상으로 지정할 수 없습니다.');
  }

  const { data, error } = await supabase.rpc('request_data_access', {
    p_target_company_id: values.targetCompanyId,
    p_transaction_ids: values.transactionIds,
    p_purpose: values.purpose,
    p_ip_address: request.ipAddress ?? undefined,
    p_user_agent: request.userAgent ?? undefined,
  });

  if (error) return { ok: false, error: toActionError(error) };
  return ok(data as AccessRequest);
}

/** 협력사가 열람 요청을 승인/거부한다. 승인 시에만 만료 시각이 부여된다. */
export async function resolveDataAccess(
  input: ResolveDataAccessInput,
): Promise<ActionResult<AccessRequest>> {
  const parsed = parseInput(resolveDataAccessSchema, input);
  if (!parsed.ok) return parsed;

  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, request } = context.data;
  const values = parsed.data;

  const { data, error } = await supabase.rpc('resolve_data_access', {
    p_access_request_id: values.accessRequestId,
    p_decision: values.decision,
    p_expires_in_hours: values.expiresInHours,
    p_ip_address: request.ipAddress ?? undefined,
    p_user_agent: request.userAgent ?? undefined,
  });

  if (error) return { ok: false, error: toActionError(error) };
  return ok(data as AccessRequest);
}

/**
 * 열람 요청 목록.
 * 금융기관은 자신이 요청한 건을, 그 외 기업은 자신을 대상으로 한 건을 본다.
 */
export async function listAccessRequests(
  input: ListAccessRequestsInput = {},
): Promise<ActionResult<{ rows: AccessRequest[]; total: number }>> {
  const parsed = parseInput(listAccessRequestsSchema, input);
  if (!parsed.ok) return parsed;

  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, companyId, companyType } = context.data;
  const { status, limit, offset } = parsed.data;

  let query = supabase
    .from('access_requests')
    .select('*', { count: 'exact' })
    .order('requested_at', { ascending: false })
    .range(offset, offset + limit - 1);

  query =
    companyType === 'financial_institution'
      ? query.eq('requester_id', companyId)
      : query.eq('target_company_id', companyId);

  if (status) query = query.eq('status', status);

  const { data, error, count } = await query;
  if (error) return { ok: false, error: toActionError(error) };

  return ok({ rows: data ?? [], total: count ?? 0 });
}

/**
 * 금융기관이 승인된 범위의 증빙 요약을 조회한다.
 * 반환 컬럼은 DB 함수가 화이트리스트로 고정한다(수량·단가·품목 비공개).
 */
export async function getApprovedEvidence(
  input: AccessRequestIdInput,
): Promise<ActionResult<ApprovedEvidenceRow[]>> {
  const parsed = parseInput(accessRequestIdSchema, input);
  if (!parsed.ok) return parsed;

  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, request } = context.data;

  const { data, error } = await supabase.rpc('get_approved_evidence', {
    p_access_request_id: parsed.data.accessRequestId,
    p_ip_address: request.ipAddress ?? undefined,
    p_user_agent: request.userAgent ?? undefined,
  });

  if (error) return { ok: false, error: toActionError(error) };
  return ok(data ?? []);
}

export interface VerifiedHandoff {
  verificationLogId: number;
  transmissionLogId: number;
  dataType: HashDataType;
  byteSize: number;
  /**
   * 금융기관 채널로 전달할 일시 페이로드.
   * ── 통합 지점 ───────────────────────────────────────────────────────────
   * 실제 운영에서는 이 값을 금융기관의 수신 엔드포인트(또는 큐)로 곧바로
   * 전달하고 응답에서는 제거한다. 서버·DB·스토리지 어디에도 저장하지 않는다.
   */
  payloadBase64: string;
}

/**
 * 복호화된 원본을 재해싱하여 등록된 커밋먼트와 대조하고, 일치할 때만 라우팅한다.
 *
 * 비교 자체는 DB(verify_data_hash)가 수행한다. 서버 액션이 "일치했다"고
 * 보고하는 구조라면 클라이언트가 RPC 를 직접 호출해 성공 로그를 만들 수 있기 때문이다.
 * 전송 로그(log_evidence_transmission)도 선행 검증 성공 기록을 참조해야만 남는다.
 *
 * 평문은 이 요청의 메모리에서만 다루며 어디에도 영속 저장하지 않는다.
 */
export async function verifyAndShareData(
  input: VerifyAndShareDataInput,
): Promise<ActionResult<VerifiedHandoff>> {
  const parsed = parseInput(verifyAndShareDataSchema, input);
  if (!parsed.ok) return parsed;

  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, request } = context.data;
  const values = parsed.data;

  let computedHash: string;
  let byteSize: number;
  try {
    const plaintext = base64ToBytes(values.plaintextBase64);
    byteSize = plaintext.byteLength;
    computedHash = await sha256Hex(plaintext);
  } catch (cause) {
    if (cause instanceof CryptoError) {
      return fail('CRYPTO_FAILED', cause.message);
    }
    return fail('CRYPTO_FAILED', '원본 데이터를 처리하지 못했습니다.');
  }

  const { data: verification, error: verifyError } = await supabase.rpc('verify_data_hash', {
    p_data_hash_id: values.dataHashId,
    p_access_request_id: values.accessRequestId,
    p_computed_hash: computedHash,
    p_ip_address: request.ipAddress ?? undefined,
    p_user_agent: request.userAgent ?? undefined,
  });

  if (verifyError) return { ok: false, error: toActionError(verifyError) };

  const result = verification?.[0];
  if (!result) {
    return fail('UNEXPECTED', '검증 결과를 받지 못했습니다.');
  }

  if (!result.matched) {
    // 실패도 이미 감사 로그에 기록되어 있다 (verification.failed)
    return fail('HASH_MISMATCH', '원본의 해시값이 등록된 값과 일치하지 않습니다.');
  }

  const { data: transmissionLogId, error: transmissionError } = await supabase.rpc(
    'log_evidence_transmission',
    {
      p_access_request_id: values.accessRequestId,
      p_verification_log_id: result.verification_log_id,
      p_byte_size: byteSize,
      p_ip_address: request.ipAddress ?? undefined,
      p_user_agent: request.userAgent ?? undefined,
    },
  );

  if (transmissionError) return { ok: false, error: toActionError(transmissionError) };

  return ok({
    verificationLogId: result.verification_log_id,
    transmissionLogId,
    dataType: result.data_type,
    byteSize,
    payloadBase64: values.plaintextBase64,
  });
}
