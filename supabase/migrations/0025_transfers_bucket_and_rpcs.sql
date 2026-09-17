-- =============================================================================
-- 0025. transfers 버킷 + 봉인 전달 RPC
-- =============================================================================
-- 경로 규칙: <recipient_company_id>/<access_request_id>/<uuid>.sealed
--   업로드 시점에는 전달 레코드가 아직 없으므로 프리픽스로 권한을 판정한다.
--   다운로드는 실제 전달 레코드와 승인 상태를 함께 확인한다.
-- =============================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('transfers', 'transfers', false, 52428800, array['application/octet-stream'])
on conflict (id) do nothing;

-- 업로드 권한: 승인·유효한 열람 요청의 '대상 기업'만, 그 요청의 경로에만 -------
create or replace function app.can_send_transfer(p_object_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_folders text[] := storage.foldername(p_object_name);
begin
  if v_folders is null or array_length(v_folders, 1) < 2 then
    return false;
  end if;

  return exists (
    select 1
      from public.access_requests ar
     where ar.target_company_id = app.current_company_id()
       and ar.requester_id::text = v_folders[1]
       and ar.id::text = v_folders[2]
       and ar.status = 'APPROVED'
       and ar.expires_at > now()
  );
end;
$$;

-- 다운로드 권한: 수신 기업이면서, 열람 권한이 아직 유효할 때만 ---------------
create or replace function app.can_receive_transfer(p_object_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  return exists (
    select 1
      from public.evidence_transfers t
      join public.access_requests ar on ar.id = t.access_request_id
     where t.storage_path = p_object_name
       and t.recipient_company_id = app.current_company_id()
       and ar.status = 'APPROVED'
       and ar.expires_at > now()
  );
end;
$$;

grant execute on function app.can_send_transfer(text), app.can_receive_transfer(text) to authenticated;

create policy "transfers_insert_sender"
  on storage.objects
  for insert
  to authenticated
  with check (bucket_id = 'transfers' and app.can_send_transfer(name));

create policy "transfers_select_recipient"
  on storage.objects
  for select
  to authenticated
  using (bucket_id = 'transfers' and app.can_receive_transfer(name));

-- 봉인 전달 생성 --------------------------------------------------------------
create or replace function public.seal_evidence_transfer(
  p_access_request_id uuid,
  p_data_hash_id uuid,
  p_storage_path text,
  p_wrapped_key text,
  p_iv text,
  p_byte_size integer,
  p_ip_address inet default null,
  p_user_agent text default null
)
returns public.evidence_transfers
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_company_id uuid := app.current_company_id();
  v_recipient_id uuid;
  v_key_registered_at timestamptz;
  v_transfer public.evidence_transfers;
begin
  if v_company_id is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  select ar.requester_id into v_recipient_id
    from public.access_requests ar
   where ar.id = p_access_request_id
     and ar.target_company_id = v_company_id;

  if v_recipient_id is null then
    raise exception 'access_request_not_found: 열람 요청을 찾을 수 없습니다' using errcode = '42501';
  end if;

  select c.public_key_registered_at into v_key_registered_at
    from public.companies c
   where c.id = v_recipient_id;

  -- 세부 검증(승인 상태·만료·범위·경로·공개키 일치)은 가드 트리거가 수행한다
  insert into public.evidence_transfers (
    access_request_id, data_hash_id, sender_company_id, recipient_company_id,
    storage_path, wrapped_key, iv, byte_size, recipient_key_registered_at, created_by
  )
  values (
    p_access_request_id, p_data_hash_id, v_company_id, v_recipient_id,
    p_storage_path, p_wrapped_key, p_iv, p_byte_size, v_key_registered_at, auth.uid()
  )
  returning * into v_transfer;

  perform app.write_audit_log(
    'transfer.created',
    'evidence_transfers',
    v_transfer.id::text,
    v_recipient_id,
    jsonb_build_object(
      'access_request_id', p_access_request_id,
      'data_hash_id', p_data_hash_id,
      'byte_size', p_byte_size,
      'sealed', true
    ),
    p_ip_address,
    p_user_agent
  );

  return v_transfer;
end;
$$;

-- 수신함 ----------------------------------------------------------------------
-- 커밋먼트 해시를 함께 제공해 금융기관이 스스로 대조할 수 있게 한다.
-- 해시는 커밋먼트이므로 노출되어도 원문이 드러나지 않는다.
-- 열람 권한이 만료되면 블롭 경로와 봉인 키를 더 이상 제공하지 않는다.
create or replace function public.get_evidence_inbox()
returns table (
  transfer_id uuid,
  access_request_id uuid,
  purpose text,
  sender_company_name text,
  data_type public.hash_data_type,
  commitment_hash text,
  hash_algorithm text,
  storage_path text,
  wrapped_key text,
  iv text,
  byte_size integer,
  inventory_transaction_id uuid,
  transaction_date date,
  amount numeric,
  statement_no text,
  created_at timestamptz,
  expires_at timestamptz,
  access_active boolean,
  verified_at timestamptz,
  verification_matched boolean
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_company_id uuid := app.current_company_id();
begin
  if v_company_id is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  return query
  select
    t.id,
    t.access_request_id,
    ar.purpose,
    sender.name,
    dh.data_type,
    dh.hash_value,
    dh.hash_algorithm,
    case when ar.status = 'APPROVED' and ar.expires_at > now() then t.storage_path end,
    case when ar.status = 'APPROVED' and ar.expires_at > now() then t.wrapped_key end,
    case when ar.status = 'APPROVED' and ar.expires_at > now() then t.iv end,
    t.byte_size,
    it.id,
    it.transaction_date,
    it.amount,
    it.statement_no,
    t.created_at,
    ar.expires_at,
    (ar.status = 'APPROVED' and ar.expires_at > now()),
    t.verified_at,
    t.verification_matched
  from public.evidence_transfers t
  join public.access_requests ar on ar.id = t.access_request_id
  join public.data_hashes dh on dh.id = t.data_hash_id
  join public.companies sender on sender.id = t.sender_company_id
  left join public.inventory_transactions it
    on dh.source_type = 'inventory_transaction' and it.id = dh.source_id
  where t.recipient_company_id = v_company_id
  order by t.created_at desc;
end;
$$;

-- 금융기관의 자체 대조 결과 기록 ----------------------------------------------
-- 금융기관이 직접 계산한 해시를 받아 DB 가 커밋먼트와 비교한다.
-- (수신함에서 커밋먼트를 이미 공개하므로 금융기관은 로컬에서도 같은 대조를 할 수 있다)
create or replace function public.record_transfer_verification(
  p_transfer_id uuid,
  p_computed_hash text,
  p_ip_address inet default null,
  p_user_agent text default null
)
returns table (matched boolean, commitment_hash text)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_company_id uuid := app.current_company_id();
  v_transfer public.evidence_transfers;
  v_commitment text;
  v_matched boolean;
begin
  if v_company_id is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  if p_computed_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_hash_value: SHA-256 16진수 64자여야 합니다' using errcode = '22023';
  end if;

  select * into v_transfer
    from public.evidence_transfers t
   where t.id = p_transfer_id;

  if not found then
    raise exception 'transfer_not_found: 전달 기록을 찾을 수 없습니다' using errcode = '42501';
  end if;

  if v_transfer.recipient_company_id <> v_company_id then
    raise exception 'tenant_mismatch: 이 전달의 수신 기업이 아닙니다' using errcode = '42501';
  end if;

  if v_transfer.verified_at is not null then
    raise exception 'transfer_already_verified: 이미 검증 결과가 기록된 전달입니다'
      using errcode = '23514';
  end if;

  select dh.hash_value into v_commitment
    from public.data_hashes dh
   where dh.id = v_transfer.data_hash_id;

  v_matched := (v_commitment = p_computed_hash);

  update public.evidence_transfers t
     set verified_at = now(),
         verification_matched = v_matched,
         verification_hash = p_computed_hash
   where t.id = p_transfer_id;

  perform app.write_audit_log(
    case when v_matched then 'transfer.verified' else 'transfer.verification_failed' end::public.audit_action,
    'evidence_transfers',
    p_transfer_id::text,
    v_transfer.sender_company_id,
    jsonb_build_object(
      'access_request_id', v_transfer.access_request_id,
      'data_hash_id', v_transfer.data_hash_id,
      'matched', v_matched
    ),
    p_ip_address,
    p_user_agent
  );

  return query select v_matched, v_commitment;
end;
$$;

revoke all on function public.seal_evidence_transfer(uuid, uuid, text, text, text, integer, inet, text) from public, anon;
revoke all on function public.get_evidence_inbox() from public, anon;
revoke all on function public.record_transfer_verification(uuid, text, inet, text) from public, anon;

grant execute on function public.seal_evidence_transfer(uuid, uuid, text, text, text, integer, inet, text) to authenticated;
grant execute on function public.get_evidence_inbox() to authenticated;
grant execute on function public.record_transfer_verification(uuid, text, inet, text) to authenticated;
