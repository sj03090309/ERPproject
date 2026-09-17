'use server';

import { resolveActionContext } from '@/lib/auth';
import { fail, ok, toActionError, type ActionResult } from '@/lib/errors';
import {
  accessRequestIdSchema,
  listAccessRequestsSchema,
  listDataHashesSchema,
  parseInput,
  recordTransferVerificationSchema,
  registerDataHashSchema,
  requestDataAccessSchema,
  resolveDataAccessSchema,
  sealEvidenceTransferSchema,
  type AccessRequestIdInput,
  type ListAccessRequestsInput,
  type ListDataHashesInput,
  type RecordTransferVerificationInput,
  type RegisterDataHashInput,
  type RequestDataAccessInput,
  type ResolveDataAccessInput,
  type SealEvidenceTransferInput,
} from '@/lib/validation';
import type {
  AccessRequest,
  ApprovedEvidenceRow,
  DataHash,
  EvidenceInboxRow,
  EvidenceTransfer,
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

/**
 * 증빙을 수신 기업(금융기관) 전용으로 봉인해 전달한다.
 *
 * 평문과 복호화 키는 서버로 오지 않는다. 브라우저가
 *   1) 자기 커밋먼트(data_hashes)와 로컬에서 대조하고
 *   2) 수신 기업 공개키로 문서를 봉인해 transfers 버킷에 올린 뒤
 *   3) 그 좌표(경로·봉인된 키·IV)만 이 액션으로 등록한다.
 *
 * 승인 상태·만료·열람 범위·경로 규칙·공개키 일치는 DB 가드가 검증한다.
 */
export async function sealEvidenceTransfer(
  input: SealEvidenceTransferInput,
): Promise<ActionResult<EvidenceTransfer>> {
  const parsed = parseInput(sealEvidenceTransferSchema, input);
  if (!parsed.ok) return parsed;

  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, request } = context.data;
  const values = parsed.data;

  const { data, error } = await supabase.rpc('seal_evidence_transfer', {
    p_access_request_id: values.accessRequestId,
    p_data_hash_id: values.dataHashId,
    p_storage_path: values.storagePath,
    p_wrapped_key: values.wrappedKey,
    p_iv: values.iv,
    p_byte_size: values.byteSize,
    p_ip_address: request.ipAddress ?? undefined,
    p_user_agent: request.userAgent ?? undefined,
  });

  if (error) return { ok: false, error: toActionError(error) };
  return ok(data as EvidenceTransfer);
}

/**
 * 수신함. 커밋먼트 해시를 함께 내려주므로 금융기관이 스스로 대조할 수 있다.
 * 열람 권한이 만료되면 봉인 키와 블롭 경로는 더 이상 제공되지 않는다.
 */
export async function getEvidenceInbox(): Promise<ActionResult<EvidenceInboxRow[]>> {
  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { data, error } = await context.data.supabase.rpc('get_evidence_inbox');

  if (error) return { ok: false, error: toActionError(error) };
  return ok(data ?? []);
}

export interface TransferVerificationResult {
  matched: boolean;
  commitmentHash: string;
}

/**
 * 금융기관이 봉인을 열어 스스로 계산한 해시를 기록한다.
 * 대조는 DB 가 수행하고, 성공·실패 모두 감사 로그에 남는다.
 */
export async function recordTransferVerification(
  input: RecordTransferVerificationInput,
): Promise<ActionResult<TransferVerificationResult>> {
  const parsed = parseInput(recordTransferVerificationSchema, input);
  if (!parsed.ok) return parsed;

  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, request } = context.data;

  const { data, error } = await supabase.rpc('record_transfer_verification', {
    p_transfer_id: parsed.data.transferId,
    p_computed_hash: parsed.data.computedHash,
    p_ip_address: request.ipAddress ?? undefined,
    p_user_agent: request.userAgent ?? undefined,
  });

  if (error) return { ok: false, error: toActionError(error) };

  const result = data?.[0];
  if (!result) return fail('UNEXPECTED', '검증 결과를 받지 못했습니다.');

  return ok({ matched: result.matched, commitmentHash: result.commitment_hash });
}

/** 발신자(협력사)가 자신이 보낸 봉인 전달의 검증 상태를 확인한다 */
export async function listSentTransfers(): Promise<ActionResult<EvidenceTransfer[]>> {
  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, companyId } = context.data;

  const { data, error } = await supabase
    .from('evidence_transfers')
    .select('*')
    .eq('sender_company_id', companyId)
    .order('created_at', { ascending: false })
    .limit(100);

  if (error) return { ok: false, error: toActionError(error) };
  return ok(data ?? []);
}

export interface TransferTarget {
  accessRequestId: string;
  purpose: string;
  expiresAt: string | null;
  transactionIds: string[];
  recipientCompanyId: string;
  recipientName: string;
  /** 없으면 수신 기업이 아직 공개키를 등록하지 않은 것 */
  recipientPublicKeyJwk: JsonWebKey | null;
}

/**
 * 봉인 전달이 가능한 대상 목록 (승인·유효한 열람 요청 + 수신 기업 공개키).
 * 수신 기업의 공개키는 열람 요청 당사자이므로 companies 정책으로 조회할 수 있다.
 */
export async function listTransferTargets(): Promise<ActionResult<TransferTarget[]>> {
  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, companyId } = context.data;

  const { data, error } = await supabase
    .from('access_requests')
    .select(
      `id, purpose, expires_at, scope,
       requester:companies!access_requests_requester_id_fkey(id, name, public_key_jwk)`,
    )
    .eq('target_company_id', companyId)
    .eq('status', 'APPROVED')
    .gt('expires_at', new Date().toISOString())
    .order('requested_at', { ascending: false });

  if (error) return { ok: false, error: toActionError(error) };

  return ok(
    (data ?? []).map((row) => {
      const scope = row.scope as { transaction_ids?: unknown } | null;
      const ids = Array.isArray(scope?.transaction_ids)
        ? scope.transaction_ids.filter((id): id is string => typeof id === 'string')
        : [];

      return {
        accessRequestId: row.id,
        purpose: row.purpose,
        expiresAt: row.expires_at,
        transactionIds: ids,
        recipientCompanyId: row.requester.id,
        recipientName: row.requester.name,
        recipientPublicKeyJwk: (row.requester.public_key_jwk as JsonWebKey | null) ?? null,
      };
    }),
  );
}
