-- =============================================================================
-- 0016. 증빙·열람 원자적 연산 RPC
-- =============================================================================
-- 해시 대조를 DB 안에서 수행하는 이유
--   서버 액션이 "일치했다"는 결과만 보고하는 구조라면, 클라이언트가 RPC 를 직접
--   호출해 성공 로그를 만들 수 있다. 비교 자체를 DB 가 수행하고 그 결과로 로그를
--   남겨야 감사 로그가 증거로서 의미를 갖는다.
--
-- 전송(transmission) 로그는 선행하는 검증 성공 로그를 참조해야만 남길 수 있다.
-- =============================================================================

-- 1) 해시 커밋먼트 등록 -------------------------------------------------------
create or replace function public.register_data_hash(
  p_data_type public.hash_data_type,
  p_source_type public.hash_source_type,
  p_source_id uuid,
  p_hash_value text,
  p_storage_path text default null,
  p_ip_address inet default null,
  p_user_agent text default null
)
returns public.data_hashes
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_company_id uuid := app.current_company_id();
  v_hash public.data_hashes;
begin
  if v_company_id is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  if p_hash_value !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_hash_value: SHA-256 16진수 64자여야 합니다' using errcode = '22023';
  end if;

  insert into public.data_hashes (
    company_id, data_type, source_type, source_id,
    hash_value, hash_algorithm, storage_path, created_by
  )
  values (
    v_company_id, p_data_type, p_source_type, p_source_id,
    p_hash_value, 'SHA-256', p_storage_path, auth.uid()
  )
  returning * into v_hash;

  perform app.write_audit_log(
    'hash.registered',
    'data_hashes',
    v_hash.id::text,
    null,
    jsonb_build_object(
      'data_type', p_data_type,
      'source_type', p_source_type,
      'source_id', p_source_id,
      'has_blob', p_storage_path is not null
    ),
    p_ip_address,
    p_user_agent
  );

  return v_hash;
end;
$$;

-- 2) 금융기관의 열람 요청 -----------------------------------------------------
create or replace function public.request_data_access(
  p_target_company_id uuid,
  p_transaction_ids uuid[],
  p_purpose text,
  p_ip_address inet default null,
  p_user_agent text default null
)
returns public.access_requests
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_company_id uuid := app.current_company_id();
  v_request public.access_requests;
  v_scope jsonb;
begin
  if v_company_id is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  if not app.is_financial_institution() then
    raise exception 'requester_must_be_financial_institution: 열람 요청은 금융기관만 생성할 수 있습니다'
      using errcode = '42501';
  end if;

  if p_transaction_ids is null or array_length(p_transaction_ids, 1) is null then
    raise exception 'invalid_scope: 열람 대상 거래를 지정해야 합니다' using errcode = '22023';
  end if;

  if coalesce(btrim(p_purpose), '') = '' then
    raise exception 'purpose_required: 심사 목적을 입력해야 합니다' using errcode = '22023';
  end if;

  select jsonb_build_object('transaction_ids', jsonb_agg(distinct element::text))
    into v_scope
    from unnest(p_transaction_ids) as element;

  insert into public.access_requests (requester_id, target_company_id, scope, purpose)
  values (v_company_id, p_target_company_id, v_scope, btrim(p_purpose))
  returning * into v_request;

  perform app.write_audit_log(
    'access.requested',
    'access_requests',
    v_request.id::text,
    p_target_company_id,
    jsonb_build_object(
      'transaction_count', jsonb_array_length(v_scope -> 'transaction_ids'),
      'purpose', btrim(p_purpose)
    ),
    p_ip_address,
    p_user_agent
  );

  return v_request;
end;
$$;

-- 3) 협력사의 승인 / 거부 -----------------------------------------------------
create or replace function public.resolve_data_access(
  p_access_request_id uuid,
  p_decision text,
  p_expires_in_hours integer default 72,
  p_ip_address inet default null,
  p_user_agent text default null
)
returns public.access_requests
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_company_id uuid := app.current_company_id();
  v_request public.access_requests;
  v_requester_id uuid;
begin
  if v_company_id is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  if p_decision not in ('approve', 'reject') then
    raise exception 'invalid_decision: approve 또는 reject 만 허용됩니다' using errcode = '22023';
  end if;

  if p_decision = 'approve' and (p_expires_in_hours is null or p_expires_in_hours not between 1 and 720) then
    raise exception 'invalid_expiry: 열람 기간은 1시간 ~ 30일 사이여야 합니다' using errcode = '22023';
  end if;

  select * into v_request
    from public.access_requests ar
   where ar.id = p_access_request_id;

  if not found then
    raise exception 'access_request_not_found: 열람 요청을 찾을 수 없습니다' using errcode = '42501';
  end if;

  if v_request.target_company_id <> v_company_id then
    raise exception 'tenant_mismatch: 승인 권한이 없는 요청입니다' using errcode = '42501';
  end if;

  v_requester_id := v_request.requester_id;

  update public.access_requests ar
     set status = case p_decision when 'approve' then 'APPROVED' else 'REJECTED' end::public.access_request_status,
         expires_at = case
                        when p_decision = 'approve' then now() + make_interval(hours => p_expires_in_hours)
                        else null
                      end
   where ar.id = p_access_request_id
     and ar.status = 'PENDING'
  returning * into v_request;

  if not found then
    raise exception 'access_already_resolved: 이미 처리된 열람 요청입니다' using errcode = '23514';
  end if;

  perform app.write_audit_log(
    case p_decision when 'approve' then 'access.approved' else 'access.rejected' end::public.audit_action,
    'access_requests',
    v_request.id::text,
    v_requester_id,
    jsonb_build_object(
      'decision', p_decision,
      'expires_at', v_request.expires_at,
      'transaction_count', jsonb_array_length(v_request.scope -> 'transaction_ids')
    ),
    p_ip_address,
    p_user_agent
  );

  return v_request;
end;
$$;

-- 4) 해시 대조 검증 -----------------------------------------------------------
-- 서버가 복호화된 원본에서 계산한 해시를 넘기면, 비교와 로그 기록을 DB 가 수행한다.
create or replace function public.verify_data_hash(
  p_data_hash_id uuid,
  p_access_request_id uuid,
  p_computed_hash text,
  p_ip_address inet default null,
  p_user_agent text default null
)
returns table (
  matched boolean,
  verification_log_id bigint,
  data_type public.hash_data_type,
  storage_path text
)
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_company_id uuid := app.current_company_id();
  v_hash public.data_hashes;
  v_request public.access_requests;
  v_scope_transaction_id uuid;
  v_matched boolean;
  v_log_id bigint;
begin
  if v_company_id is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  if p_computed_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_hash_value: SHA-256 16진수 64자여야 합니다' using errcode = '22023';
  end if;

  select * into v_hash
    from public.data_hashes dh
   where dh.id = p_data_hash_id
     and dh.company_id = v_company_id;

  if not found then
    raise exception 'data_hash_not_found: 등록된 해시를 찾을 수 없습니다' using errcode = '42501';
  end if;

  select * into v_request
    from public.access_requests ar
   where ar.id = p_access_request_id;

  if not found then
    raise exception 'access_request_not_found: 열람 요청을 찾을 수 없습니다' using errcode = '42501';
  end if;

  if v_request.target_company_id <> v_company_id then
    raise exception 'tenant_mismatch: 이 기업에 대한 열람 요청이 아닙니다' using errcode = '42501';
  end if;

  if v_request.status <> 'APPROVED' then
    raise exception 'access_not_approved: 승인되지 않은 열람 요청입니다' using errcode = '42501';
  end if;

  if v_request.expires_at is null or v_request.expires_at <= now() then
    raise exception 'access_expired: 열람 권한이 만료되었습니다' using errcode = '42501';
  end if;

  -- 이 증빙이 승인된 거래 범위에 속하는지 확인
  if v_hash.source_type = 'inventory_transaction' then
    v_scope_transaction_id := v_hash.source_id;
  else
    select it.id into v_scope_transaction_id
      from public.delivery_confirmations dc
      join public.inventory_transactions it on it.id = dc.inventory_transaction_id
     where dc.id = v_hash.source_id;
  end if;

  if v_scope_transaction_id is null
     or not (v_request.scope -> 'transaction_ids' ? v_scope_transaction_id::text) then
    raise exception 'source_out_of_scope: 승인된 열람 범위에 포함되지 않은 증빙입니다'
      using errcode = '42501';
  end if;

  v_matched := (v_hash.hash_value = p_computed_hash);

  v_log_id := app.write_audit_log(
    case when v_matched then 'verification.succeeded' else 'verification.failed' end::public.audit_action,
    'data_hashes',
    v_hash.id::text,
    v_request.requester_id,
    jsonb_build_object(
      'access_request_id', p_access_request_id,
      'source_type', v_hash.source_type,
      'source_id', v_hash.source_id,
      'data_type', v_hash.data_type,
      'matched', v_matched
    ),
    p_ip_address,
    p_user_agent
  );

  return query
  select
    v_matched,
    v_log_id,
    v_hash.data_type,
    case when v_matched then v_hash.storage_path else null end;
end;
$$;

-- 5) 전송 기록 ---------------------------------------------------------------
-- 검증 성공 로그를 참조하지 않으면 전송 로그를 남길 수 없다.
create or replace function public.log_evidence_transmission(
  p_access_request_id uuid,
  p_verification_log_id bigint,
  p_byte_size integer default null,
  p_ip_address inet default null,
  p_user_agent text default null
)
returns bigint
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_company_id uuid := app.current_company_id();
  v_verification public.audit_logs;
begin
  if v_company_id is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  select * into v_verification
    from public.audit_logs al
   where al.id = p_verification_log_id
     and al.actor_company_id = v_company_id
     and al.action = 'verification.succeeded'
     and al.metadata ->> 'access_request_id' = p_access_request_id::text;

  if not found then
    raise exception 'verification_required: 선행하는 검증 성공 기록이 없습니다' using errcode = '42501';
  end if;

  return app.write_audit_log(
    'data.transmitted',
    'data_hashes',
    v_verification.target_id,
    (select ar.requester_id from public.access_requests ar where ar.id = p_access_request_id),
    jsonb_build_object(
      'kind', 'verified_document',
      'access_request_id', p_access_request_id,
      'verification_log_id', p_verification_log_id,
      'byte_size', p_byte_size
    ),
    p_ip_address,
    p_user_agent
  );
end;
$$;

-- 6) 만료 처리 (스케줄러 전용) ------------------------------------------------
-- RLS 는 expires_at 시각으로 판정하므로 이 함수는 상태 정리용이다.
create or replace function public.expire_access_requests()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_count integer;
begin
  with expired as (
    update public.access_requests ar
       set status = 'EXPIRED'
     where ar.status = 'APPROVED'
       and ar.expires_at <= now()
    returning ar.id
  )
  select count(*)::integer into v_count from expired;

  return v_count;
end;
$$;

-- 권한 ------------------------------------------------------------------------
revoke all on function public.register_data_hash(public.hash_data_type, public.hash_source_type, uuid, text, text, inet, text) from public;
revoke all on function public.request_data_access(uuid, uuid[], text, inet, text) from public;
revoke all on function public.resolve_data_access(uuid, text, integer, inet, text) from public;
revoke all on function public.verify_data_hash(uuid, uuid, text, inet, text) from public;
revoke all on function public.log_evidence_transmission(uuid, bigint, integer, inet, text) from public;
revoke all on function public.expire_access_requests() from public;

grant execute on function public.register_data_hash(public.hash_data_type, public.hash_source_type, uuid, text, text, inet, text) to authenticated;
grant execute on function public.request_data_access(uuid, uuid[], text, inet, text) to authenticated;
grant execute on function public.resolve_data_access(uuid, text, integer, inet, text) to authenticated;
grant execute on function public.verify_data_hash(uuid, uuid, text, inet, text) to authenticated;
grant execute on function public.log_evidence_transmission(uuid, bigint, integer, inet, text) to authenticated;

-- 만료 정리는 스케줄러(service_role)만 실행한다
grant execute on function public.expire_access_requests() to service_role;
