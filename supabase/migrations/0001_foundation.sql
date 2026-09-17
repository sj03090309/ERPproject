-- =============================================================================
-- 0001. 기반 레이어: app 스키마 / 열거형 / RLS 헬퍼
-- =============================================================================
-- 설계 메모
--  * 모든 테넌트 판별은 app.current_company_id() 하나로 수렴시킨다.
--  * 헬퍼는 plpgsql + SECURITY DEFINER 로 정의한다.
--      - DEFINER: RLS 정책이 다른 테이블을 참조할 때 생기는 정책 간 무한 재귀
--        (inventory_transactions <-> delivery_confirmations)를 끊는다.
--      - plpgsql: 본문이 CREATE 시점에 이름 해석되지 않으므로, 뒤 마이그레이션에서
--        생성되는 테이블을 참조하는 헬퍼도 이 파일에 모아둘 수 있다.
--  * app 스키마는 PostgREST 에 노출하지 않는다(= API 로 직접 호출 불가).
-- =============================================================================

create schema if not exists app;
revoke all on schema app from public;
grant usage on schema app to authenticated, service_role;

-- 열거형 ----------------------------------------------------------------------

-- 협력사와 금융기관은 권한 경계가 완전히 다르므로 반드시 구분한다.
create type public.company_type as enum ('supplier', 'buyer', 'financial_institution');

create type public.user_role as enum ('admin', 'staff');

create type public.partner_type as enum ('vendor', 'customer', 'both');

create type public.payment_method as enum ('cash', 'promissory_note', 'win_win_payment', 'other');

-- 거래 상대방이 거래 관계를 확인했는지의 상태
create type public.verification_status as enum ('unverified', 'pending', 'verified');

create type public.item_type as enum ('raw_material', 'wip', 'finished_goods');

create type public.transaction_type as enum ('inbound', 'outbound', 'adjustment');

create type public.confirmation_status as enum ('pending', 'confirmed', 'disputed');

create type public.confirmation_method as enum ('in_platform', 'tax_invoice_match', 'manual_upload');

-- 감사 로그 액션. ALTER TYPE ... ADD VALUE 는 트랜잭션 내 사용에 제약이 있으므로
-- Part 2(증빙·보안)에서 쓸 값까지 처음부터 정의한다.
create type public.audit_action as enum (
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
  'data.transmitted'
);

-- 테넌트/권한 헬퍼 -------------------------------------------------------------

create or replace function app.current_company_id()
returns uuid
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_company_id uuid;
begin
  select u.company_id into v_company_id
    from public.users u
   where u.id = auth.uid();
  return v_company_id;
end;
$$;

comment on function app.current_company_id() is
  '현재 세션 사용자가 속한 company_id. 모든 RLS 정책의 테넌트 기준점.';

create or replace function app.current_user_role()
returns public.user_role
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_role public.user_role;
begin
  select u.role into v_role
    from public.users u
   where u.id = auth.uid();
  return v_role;
end;
$$;

create or replace function app.is_admin()
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  return coalesce(app.current_user_role() = 'admin', false);
end;
$$;

create or replace function app.current_company_type()
returns public.company_type
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_company_type public.company_type;
begin
  select c.company_type into v_company_type
    from public.users u
    join public.companies c on c.id = u.company_id
   where u.id = auth.uid();
  return v_company_type;
end;
$$;

create or replace function app.is_financial_institution()
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  return coalesce(app.current_company_type() = 'financial_institution', false);
end;
$$;

-- 관계 헬퍼 (정책 간 재귀 차단용) ----------------------------------------------

-- 해당 납품/입고 기록이 내 테넌트 소유인가
create or replace function app.owns_transaction(p_transaction_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  return exists (
    select 1
      from public.inventory_transactions it
     where it.id = p_transaction_id
       and it.company_id = app.current_company_id()
  );
end;
$$;

-- 내 테넌트가 해당 기록의 '확인 요청을 받은 거래 상대방'인가
create or replace function app.is_transaction_counterparty(p_transaction_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  return exists (
    select 1
      from public.delivery_confirmations dc
     where dc.inventory_transaction_id = p_transaction_id
       and dc.confirming_company_id = app.current_company_id()
  );
end;
$$;

-- 내 테넌트와 거래처 관계로 연결된 기업인가 (양방향)
create or replace function app.is_linked_partner_company(p_company_id uuid)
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
      from public.partners p
     where (p.company_id = v_company_id and p.partner_company_id = p_company_id)
        or (p.partner_company_id = v_company_id and p.company_id = p_company_id)
  );
end;
$$;

-- 내 테넌트에게 납품 확인을 요청한 기업인가
-- (거래처 목록에 아직 등록되지 않은 상대도 확인 화면에서 상호를 볼 수 있어야 한다)
create or replace function app.is_delivery_counterparty_company(p_company_id uuid)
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
      from public.delivery_confirmations dc
      join public.inventory_transactions it on it.id = dc.inventory_transaction_id
     where dc.confirming_company_id = v_company_id
       and it.company_id = p_company_id
  );
end;
$$;

-- 감사 로그 기록 헬퍼 ----------------------------------------------------------
-- SECURITY INVOKER: audit_logs 의 INSERT 정책(본인 테넌트만)을 그대로 적용받는다.
create or replace function app.write_audit_log(
  p_action public.audit_action,
  p_target_resource text,
  p_target_id text default null,
  p_target_company_id uuid default null,
  p_metadata jsonb default '{}'::jsonb,
  p_ip_address inet default null,
  p_user_agent text default null
)
returns bigint
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_id bigint;
begin
  insert into public.audit_logs (
    actor_id, actor_company_id, target_company_id,
    action, target_resource, target_id, metadata, ip_address, user_agent
  )
  values (
    auth.uid(), app.current_company_id(), p_target_company_id,
    p_action, p_target_resource, p_target_id, coalesce(p_metadata, '{}'::jsonb),
    p_ip_address, p_user_agent
  )
  returning id into v_id;

  return v_id;
end;
$$;

grant execute on function
  app.current_company_id(),
  app.current_user_role(),
  app.is_admin(),
  app.current_company_type(),
  app.is_financial_institution(),
  app.owns_transaction(uuid),
  app.is_transaction_counterparty(uuid),
  app.is_linked_partner_company(uuid),
  app.is_delivery_counterparty_company(uuid),
  app.write_audit_log(public.audit_action, text, text, uuid, jsonb, inet, text)
to authenticated;
