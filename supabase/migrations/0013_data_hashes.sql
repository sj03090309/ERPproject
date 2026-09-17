-- =============================================================================
-- 0013. data_hashes : 해시 커밋먼트 (중앙 DB 에는 해시값만 저장)
-- =============================================================================
-- 원본(세금계산서, 거래명세서, 어음 등)은 브라우저에서 기업 보유 키로 암호화되어
-- Storage 에 올라가고, 중앙 DB 에는 무결성 증명을 위한 SHA-256 해시값만 남는다.
-- 플랫폼 서버는 복호화 키를 보관하지 않으므로 평문에 접근할 수 없다.
--
-- 해시값만 있으면 "무엇의 해시인지" 알 수 없으므로 source_type/source_id 로
-- 실제 원본 레코드를 반드시 가리키게 하고, 트리거로 소유 테넌트를 검증한다.
--
-- append-only: 해시 커밋먼트는 사후 변경·삭제가 불가능해야 의미가 있다.
-- 잘못 등록했다면 새 레코드를 추가하고, 그 이력 자체가 감사 대상이 된다.
-- =============================================================================

create type public.hash_data_type as enum (
  'tax_invoice',
  'transaction_statement',
  'promissory_note',
  'purchase_order',
  'inventory_record'
);

create type public.hash_source_type as enum ('inventory_transaction', 'delivery_confirmation');

create table public.data_hashes (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete restrict,
  data_type public.hash_data_type not null,
  source_type public.hash_source_type not null,
  source_id uuid not null,
  hash_value text not null,
  hash_algorithm text not null default 'SHA-256',
  storage_path text,
  created_by uuid not null,
  created_at timestamptz not null default now(),

  constraint data_hashes_created_by_fk
    foreign key (company_id, created_by)
    references public.users (company_id, id) on delete restrict,

  -- SHA-256 hex 소문자 64자
  constraint data_hashes_hash_value_format check (hash_value ~ '^[0-9a-f]{64}$'),
  constraint data_hashes_algorithm_allowed check (hash_algorithm = 'SHA-256'),
  -- 암호화 블롭 1개당 해시 레코드 1개
  constraint data_hashes_storage_path_key unique (company_id, storage_path)
);

create index data_hashes_company_source_idx
  on public.data_hashes (company_id, source_type, source_id);
create index data_hashes_company_type_idx
  on public.data_hashes (company_id, data_type, created_at desc);
create index data_hashes_hash_value_idx on public.data_hashes (hash_value);

comment on table public.data_hashes is
  '원본 파일의 SHA-256 해시 커밋먼트. 평문과 복호화 키는 이 DB 에 존재하지 않는다.';
comment on column public.data_hashes.hash_value is
  '평문(복호화된 원본)에 대한 SHA-256. 열람 승인 시 서버가 재해싱하여 이 값과 대조한다.';
comment on column public.data_hashes.storage_path is
  '암호화 블롭 경로. evidence 버킷의 <company_id>/... 프리픽스여야 한다.';

-- 가드 ------------------------------------------------------------------------
create or replace function app.data_hashes_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  -- 저장 경로는 Storage RLS 와 동일한 테넌트 프리픽스 규칙을 따른다
  if new.storage_path is not null
     and new.storage_path not like (new.company_id::text || '/%') then
    raise exception 'storage_path_tenant_mismatch: 저장 경로는 자사 프리픽스로 시작해야 합니다'
      using errcode = '42501';
  end if;

  if new.source_type = 'inventory_transaction' then
    if not exists (
      select 1
        from public.inventory_transactions it
       where it.id = new.source_id
         and it.company_id = new.company_id
    ) then
      raise exception 'source_not_found: 해시 대상 거래 기록을 찾을 수 없습니다'
        using errcode = '23503';
    end if;

  elsif new.source_type = 'delivery_confirmation' then
    if not exists (
      select 1
        from public.delivery_confirmations dc
        join public.inventory_transactions it on it.id = dc.inventory_transaction_id
       where dc.id = new.source_id
         and it.company_id = new.company_id
    ) then
      raise exception 'source_not_found: 해시 대상 확인 기록을 찾을 수 없습니다'
        using errcode = '23503';
    end if;
  end if;

  return new;
end;
$$;

create trigger data_hashes_guard_insert
  before insert on public.data_hashes
  for each row execute function app.data_hashes_guard();

create or replace function app.prevent_data_hash_mutation()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  raise exception 'data_hashes_is_append_only: 해시 커밋먼트는 % 할 수 없습니다', tg_op
    using errcode = '42501';
end;
$$;

create trigger data_hashes_no_update
  before update on public.data_hashes
  for each statement execute function app.prevent_data_hash_mutation();

create trigger data_hashes_no_delete
  before delete on public.data_hashes
  for each statement execute function app.prevent_data_hash_mutation();

create trigger data_hashes_no_truncate
  before truncate on public.data_hashes
  for each statement execute function app.prevent_data_hash_mutation();

revoke update, delete, truncate on public.data_hashes from anon, authenticated, service_role;

-- RLS -------------------------------------------------------------------------
alter table public.data_hashes enable row level security;

-- 해시 레코드 자체는 소유 테넌트만 본다.
-- 금융기관에는 해시값을 노출하지 않고, 증빙 존재 여부(건수)만 최소 공개한다(0015).
create policy data_hashes_select_own
  on public.data_hashes
  for select
  to authenticated
  using (company_id = (select app.current_company_id()));

create policy data_hashes_insert_own
  on public.data_hashes
  for insert
  to authenticated
  with check (
    company_id = (select app.current_company_id())
    and created_by = auth.uid()
  );

-- UPDATE / DELETE 정책 없음 (append-only)
