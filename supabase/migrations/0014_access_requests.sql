-- =============================================================================
-- 0014. access_requests : 금융기관의 열람 권한 통제
-- =============================================================================
-- 전체 열람이 아니라 "협력사가 동의한 특정 거래"로만 범위를 한정한다.
--   scope = { "transaction_ids": ["<uuid>", ...] }
--
-- 범위 검증이 보안의 핵심이다. scope 에 다른 기업의 거래가 섞여 있으면
-- 협력사의 승인이 제3자 데이터의 열람 승인으로 변질되므로,
-- 모든 transaction_id 가 target_company_id 소유의 '출고' 기록인지 트리거로 검증한다.
--
-- 만료는 status 플래그가 아니라 expires_at 시각으로 판정한다.
-- 배치 작업이 돌지 않아도 권한이 자동으로 닫히게 하기 위함이다.
-- =============================================================================

create type public.access_request_status as enum ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED');

create table public.access_requests (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.companies (id) on delete restrict,
  target_company_id uuid not null references public.companies (id) on delete restrict,
  scope jsonb not null,
  purpose text not null,
  status public.access_request_status not null default 'PENDING',
  requested_at timestamptz not null default now(),
  resolved_at timestamptz,
  expires_at timestamptz,

  constraint access_requests_purpose_not_blank check (length(btrim(purpose)) > 0),
  constraint access_requests_not_self check (requester_id <> target_company_id),
  -- CASE 로 평가 순서를 보장한다 (AND 는 순서가 보장되지 않아 배열이 아닐 때 오류가 난다)
  constraint access_requests_scope_shape
    check (
      case
        when jsonb_typeof(scope -> 'transaction_ids') = 'array'
        then jsonb_array_length(scope -> 'transaction_ids') between 1 and 500
        else false
      end
    ),
  constraint access_requests_resolved_consistency
    check ((status = 'PENDING') = (resolved_at is null)),
  -- 승인된 요청만 만료 시각을 가진다
  constraint access_requests_expires_scope
    check (
      case status
        when 'APPROVED' then expires_at is not null
        when 'EXPIRED' then expires_at is not null
        else expires_at is null
      end
    )
);

create index access_requests_requester_idx
  on public.access_requests (requester_id, status, requested_at desc);
create index access_requests_target_idx
  on public.access_requests (target_company_id, status, requested_at desc);
create index access_requests_scope_idx
  on public.access_requests using gin (scope jsonb_path_ops);

comment on table public.access_requests is
  '금융기관의 심사 목적 열람 요청. 협력사가 승인한 특정 거래 범위에만 유효하다.';
comment on column public.access_requests.scope is
  '{"transaction_ids": ["<uuid>", ...]} — target_company_id 소유의 출고 기록만 허용된다.';

-- 범위 검증 -------------------------------------------------------------------
create or replace function app.validate_access_scope(
  p_target_company_id uuid,
  p_scope jsonb
)
returns integer
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_ids uuid[];
  v_owned integer;
begin
  if p_scope is null or jsonb_typeof(p_scope -> 'transaction_ids') <> 'array' then
    raise exception 'invalid_scope: scope.transaction_ids 배열이 필요합니다' using errcode = '22023';
  end if;

  begin
    select array_agg(distinct element::uuid)
      into v_ids
      from jsonb_array_elements_text(p_scope -> 'transaction_ids') as element;
  exception when others then
    raise exception 'invalid_scope: 거래 식별자 형식이 올바르지 않습니다' using errcode = '22023';
  end;

  if v_ids is null or array_length(v_ids, 1) = 0 then
    raise exception 'invalid_scope: 열람 대상 거래가 비어 있습니다' using errcode = '22023';
  end if;

  -- 매출채권 증빙의 원천은 출고 기록이다
  select count(*)
    into v_owned
    from public.inventory_transactions it
   where it.id = any (v_ids)
     and it.company_id = p_target_company_id
     and it.transaction_type = 'outbound';

  if v_owned <> array_length(v_ids, 1) then
    raise exception 'scope_transaction_not_owned: 열람 범위에 대상 기업의 출고 기록이 아닌 항목이 있습니다'
      using errcode = '42501';
  end if;

  return array_length(v_ids, 1);
end;
$$;

-- 상태 전이 가드 ---------------------------------------------------------------
create or replace function app.access_requests_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_requester_type public.company_type;
  v_target_type public.company_type;
begin
  if tg_op = 'INSERT' then
    select c.company_type into v_requester_type
      from public.companies c where c.id = new.requester_id;
    select c.company_type into v_target_type
      from public.companies c where c.id = new.target_company_id;

    if v_requester_type is distinct from 'financial_institution' then
      raise exception 'requester_must_be_financial_institution: 열람 요청은 금융기관만 생성할 수 있습니다'
        using errcode = '42501';
    end if;

    if v_target_type = 'financial_institution' then
      raise exception 'invalid_target_company: 금융기관을 열람 대상으로 지정할 수 없습니다'
        using errcode = '42501';
    end if;

    if new.status <> 'PENDING' then
      raise exception 'request_must_start_pending' using errcode = '23514';
    end if;

    perform app.validate_access_scope(new.target_company_id, new.scope);

    new.resolved_at := null;
    new.expires_at := null;
    new.requested_at := now();
    return new;
  end if;

  -- UPDATE: 요청의 주체·대상·범위·목적은 사후 변경 불가
  if new.id <> old.id
     or new.requester_id <> old.requester_id
     or new.target_company_id <> old.target_company_id
     or new.scope <> old.scope
     or new.purpose <> old.purpose
     or new.requested_at <> old.requested_at then
    raise exception 'immutable_access_request: 요청의 주체·대상·범위는 변경할 수 없습니다'
      using errcode = '42501';
  end if;

  if old.status = 'PENDING' and new.status in ('APPROVED', 'REJECTED') then
    new.resolved_at := now();
    if new.status = 'REJECTED' then
      new.expires_at := null;
    elsif new.expires_at is null or new.expires_at <= now() then
      raise exception 'invalid_expiry: 승인에는 유효한 만료 시각이 필요합니다' using errcode = '22023';
    end if;
    return new;
  end if;

  -- 만료 처리: 이미 만료 시각이 지난 승인만 EXPIRED 로 내릴 수 있다
  if old.status = 'APPROVED' and new.status = 'EXPIRED' then
    if old.expires_at is null or old.expires_at > now() then
      raise exception 'not_yet_expired: 만료 시각이 지나지 않았습니다' using errcode = '23514';
    end if;
    new.resolved_at := old.resolved_at;
    new.expires_at := old.expires_at;
    return new;
  end if;

  raise exception 'invalid_status_transition: % → % 전이는 허용되지 않습니다', old.status, new.status
    using errcode = '23514';
end;
$$;

create trigger access_requests_guard_write
  before insert or update on public.access_requests
  for each row execute function app.access_requests_guard();

-- 승인 여부 판정 헬퍼 ---------------------------------------------------------
-- 현재 세션 기업이 해당 거래를 열람할 승인·유효 권한을 가지고 있는가
create or replace function app.has_approved_access_to_transaction(p_transaction_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  return exists (
    select 1
      from public.access_requests ar
     where ar.requester_id = app.current_company_id()
       and ar.status = 'APPROVED'
       and ar.expires_at > now()
       and ar.scope -> 'transaction_ids' ? p_transaction_id::text
  );
end;
$$;

-- 열람 요청의 상대방(금융기관 ↔ 협력사) 기업 정보 조회용
create or replace function app.is_access_request_counterparty(p_company_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_company_id uuid := app.current_company_id();
begin
  return exists (
    select 1
      from public.access_requests ar
     where (ar.requester_id = v_company_id and ar.target_company_id = p_company_id)
        or (ar.target_company_id = v_company_id and ar.requester_id = p_company_id)
  );
end;
$$;

grant execute on function
  app.validate_access_scope(uuid, jsonb),
  app.has_approved_access_to_transaction(uuid),
  app.is_access_request_counterparty(uuid)
to authenticated;

-- RLS -------------------------------------------------------------------------
alter table public.access_requests enable row level security;

-- 요청한 금융기관과 열람 대상 기업만 조회할 수 있다
create policy access_requests_select_related
  on public.access_requests
  for select
  to authenticated
  using (
    requester_id = (select app.current_company_id())
    or target_company_id = (select app.current_company_id())
  );

-- 생성은 금융기관 본인 명의로만
create policy access_requests_insert_by_financial_institution
  on public.access_requests
  for insert
  to authenticated
  with check (
    requester_id = (select app.current_company_id())
    and (select app.is_financial_institution())
    and status = 'PENDING'
  );

-- 승인/거부는 열람 대상 기업만, PENDING 상태에서만
create policy access_requests_resolve_by_target
  on public.access_requests
  for update
  to authenticated
  using (
    target_company_id = (select app.current_company_id())
    and status = 'PENDING'
  )
  with check (
    target_company_id = (select app.current_company_id())
    and status in ('APPROVED', 'REJECTED')
  );

-- DELETE 정책 없음: 열람 요청 이력은 감사 대상이다.
