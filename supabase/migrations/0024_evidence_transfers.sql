-- =============================================================================
-- 0024. evidence_transfers : 봉인 전달 (종단간 암호화)
-- =============================================================================
-- 기존 경로의 한계
--   verifyAndShareData 는 복호화된 평문을 서버 메모리로 받아 해시를 대조했다.
--   저장하지는 않지만 서버가 원문을 '본다'. "플랫폼이 원문을 볼 수 없다"는 주장을
--   완전히 지키려면 평문이 서버를 거치지 않아야 한다.
--
-- 이 경로
--   1) 금융기관이 브라우저에서 RSA-OAEP 키쌍을 만들고 공개키만 등록한다(0023)
--   2) 협력사 브라우저: 원본 복호화 → 랜덤 AES-256 키로 재암호화 →
--      그 AES 키를 금융기관 공개키로 봉인 → 암호문만 업로드
--   3) 금융기관 브라우저: 비밀키로 AES 키를 열고 문서를 복호화 →
--      스스로 SHA-256 을 계산해 플랫폼이 보관한 커밋먼트와 대조
--
--   플랫폼은 어느 단계에서도 평문이나 복호화 키를 갖지 않는다.
--   최종 검증 주체가 금융기관이므로, 플랫폼이나 협력사를 신뢰할 필요가 없다.
--
-- 만료 후에는 봉인 블롭 제공을 중단한다(이미 내려받은 바이트는 회수할 수 없지만,
-- 플랫폼이 승인 범위를 넘어 계속 중계하지는 않는다).
-- =============================================================================

create table public.evidence_transfers (
  id uuid primary key default gen_random_uuid(),
  access_request_id uuid not null references public.access_requests (id) on delete restrict,
  data_hash_id uuid not null references public.data_hashes (id) on delete restrict,
  sender_company_id uuid not null references public.companies (id) on delete restrict,
  recipient_company_id uuid not null references public.companies (id) on delete restrict,
  storage_path text not null,
  -- RSA-OAEP 로 봉인한 AES-256 키 (base64). 플랫폼은 열 수 없다.
  wrapped_key text not null,
  iv text not null,
  byte_size integer not null,
  -- 어느 공개키로 봉인했는지. 금융기관이 키를 교체하면 이전 비밀키가 필요하다.
  recipient_key_registered_at timestamptz not null,
  created_by uuid not null,
  created_at timestamptz not null default now(),

  -- 금융기관이 스스로 대조한 결과
  verified_at timestamptz,
  verification_matched boolean,
  verification_hash text,

  constraint evidence_transfers_sender_fk
    foreign key (sender_company_id, created_by)
    references public.users (company_id, id) on delete restrict,
  constraint evidence_transfers_storage_path_key unique (storage_path),
  constraint evidence_transfers_not_self check (sender_company_id <> recipient_company_id),
  constraint evidence_transfers_byte_size_positive check (byte_size > 0),
  constraint evidence_transfers_base64_wrapped_key
    check (wrapped_key ~ '^[A-Za-z0-9+/]+={0,2}$'),
  constraint evidence_transfers_base64_iv check (iv ~ '^[A-Za-z0-9+/]+={0,2}$'),
  constraint evidence_transfers_verification_consistency
    check (
      (verified_at is null and verification_matched is null and verification_hash is null)
      or (verified_at is not null and verification_matched is not null and verification_hash is not null)
    )
);

create index evidence_transfers_recipient_idx
  on public.evidence_transfers (recipient_company_id, created_at desc);
create index evidence_transfers_sender_idx
  on public.evidence_transfers (sender_company_id, created_at desc);
create index evidence_transfers_access_request_idx
  on public.evidence_transfers (access_request_id);

comment on table public.evidence_transfers is
  '종단간 봉인 전달 기록. 플랫폼은 암호문과 봉인된 키만 중계하며 평문을 볼 수 없다.';

-- 가드 ------------------------------------------------------------------------
create or replace function app.evidence_transfers_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_request public.access_requests;
  v_hash public.data_hashes;
  v_recipient public.companies;
  v_scope_transaction_id uuid;
begin
  if tg_op = 'INSERT' then
    select * into v_request
      from public.access_requests ar
     where ar.id = new.access_request_id;

    if not found then
      raise exception 'access_request_not_found: 열람 요청을 찾을 수 없습니다' using errcode = '42501';
    end if;

    -- 전달의 방향은 열람 요청이 정한다: 대상 기업 → 요청한 금융기관
    if v_request.target_company_id <> new.sender_company_id
       or v_request.requester_id <> new.recipient_company_id then
      raise exception 'transfer_direction_mismatch: 열람 요청의 당사자가 아닙니다'
        using errcode = '42501';
    end if;

    if v_request.status <> 'APPROVED' then
      raise exception 'access_not_approved: 승인되지 않은 열람 요청입니다' using errcode = '42501';
    end if;

    if v_request.expires_at is null or v_request.expires_at <= now() then
      raise exception 'access_expired: 열람 권한이 만료되었습니다' using errcode = '42501';
    end if;

    select * into v_hash
      from public.data_hashes dh
     where dh.id = new.data_hash_id;

    if not found or v_hash.company_id <> new.sender_company_id then
      raise exception 'data_hash_not_found: 등록된 해시를 찾을 수 없습니다' using errcode = '42501';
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

    select * into v_recipient
      from public.companies c
     where c.id = new.recipient_company_id;

    if v_recipient.public_key_jwk is null then
      raise exception 'recipient_key_missing: 수신 기업이 공개키를 등록하지 않았습니다'
        using errcode = '23514';
    end if;

    -- 봉인 시점의 공개키와 기록이 어긋나면 금융기관이 열 수 없다
    if new.recipient_key_registered_at is distinct from v_recipient.public_key_registered_at then
      raise exception 'recipient_key_changed: 수신 기업의 공개키가 변경되었습니다. 다시 봉인해 주세요'
        using errcode = '23514';
    end if;

    -- Storage RLS 와 동일한 경로 규칙
    if new.storage_path not like (new.recipient_company_id::text || '/' || new.access_request_id::text || '/%') then
      raise exception 'storage_path_mismatch: 전달 경로 규칙에 맞지 않습니다' using errcode = '42501';
    end if;

    new.verified_at := null;
    new.verification_matched := null;
    new.verification_hash := null;
    return new;
  end if;

  -- UPDATE: 검증 결과 기록만 허용하며, 한 번만 쓸 수 있다
  if new.id <> old.id
     or new.access_request_id <> old.access_request_id
     or new.data_hash_id <> old.data_hash_id
     or new.sender_company_id <> old.sender_company_id
     or new.recipient_company_id <> old.recipient_company_id
     or new.storage_path <> old.storage_path
     or new.wrapped_key <> old.wrapped_key
     or new.iv <> old.iv
     or new.byte_size <> old.byte_size
     or new.created_by <> old.created_by
     or new.created_at <> old.created_at
     or new.recipient_key_registered_at <> old.recipient_key_registered_at then
    raise exception 'immutable_transfer: 전달 기록의 내용은 변경할 수 없습니다' using errcode = '42501';
  end if;

  if old.verified_at is not null then
    raise exception 'transfer_already_verified: 이미 검증 결과가 기록된 전달입니다'
      using errcode = '23514';
  end if;

  if new.verified_at is null then
    raise exception 'verification_required: 검증 결과 없이 변경할 수 없습니다' using errcode = '23514';
  end if;

  new.verified_at := now();
  return new;
end;
$$;

create trigger evidence_transfers_guard_write
  before insert or update on public.evidence_transfers
  for each row execute function app.evidence_transfers_guard();

create or replace function app.prevent_evidence_transfer_delete()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  raise exception 'transfer_is_append_only: 전달 기록은 삭제할 수 없습니다' using errcode = '42501';
end;
$$;

create trigger evidence_transfers_no_delete
  before delete on public.evidence_transfers
  for each statement execute function app.prevent_evidence_transfer_delete();

create trigger evidence_transfers_no_truncate
  before truncate on public.evidence_transfers
  for each statement execute function app.prevent_evidence_transfer_delete();

revoke delete, truncate on public.evidence_transfers from anon, authenticated, service_role;

-- RLS -------------------------------------------------------------------------
alter table public.evidence_transfers enable row level security;

create policy evidence_transfers_select_parties
  on public.evidence_transfers
  for select
  to authenticated
  using (
    sender_company_id = (select app.current_company_id())
    or recipient_company_id = (select app.current_company_id())
  );

create policy evidence_transfers_insert_sender
  on public.evidence_transfers
  for insert
  to authenticated
  with check (
    sender_company_id = (select app.current_company_id())
    and created_by = auth.uid()
  );

-- 검증 결과는 수신 기업만, 한 번만
create policy evidence_transfers_verify_recipient
  on public.evidence_transfers
  for update
  to authenticated
  using (
    recipient_company_id = (select app.current_company_id())
    and verified_at is null
  )
  with check (recipient_company_id = (select app.current_company_id()));
