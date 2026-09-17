-- =============================================================================
-- 0004. audit_logs : 불변(append-only) 감사 로그
-- =============================================================================
-- Part 2(증빙·보안) 모듈이지만 Part 1 의 confirmDelivery 가 "상태 변경 + 감사 로그"를
-- 한 트랜잭션으로 기록해야 하므로 기반 인프라로 먼저 만든다.
--
-- 불변성 3중 장치
--   1) BEFORE UPDATE / DELETE / TRUNCATE 트리거에서 RAISE EXCEPTION
--   2) 애플리케이션 롤(anon, authenticated, service_role)에 대해 REVOKE
--   3) RLS 에 UPDATE/DELETE 정책 자체를 두지 않음
-- 테이블 소유자(postgres)는 트리거를 비활성화할 수 있으므로, 운영에서는
-- 소유자 접속을 별도로 통제해야 한다(README 참고).
-- =============================================================================

create table public.audit_logs (
  id bigint generated always as identity primary key,
  actor_id uuid references public.users (id) on delete set null,
  actor_company_id uuid references public.companies (id) on delete set null,
  -- 감사 대상(데이터 소유) 기업. 분쟁 시 "내 데이터에 누가 접근했는지"를
  -- 데이터 소유자가 직접 확인할 수 있어야 하므로 필수 컬럼이다.
  target_company_id uuid references public.companies (id) on delete set null,
  action public.audit_action not null,
  target_resource text not null,
  target_id text,
  metadata jsonb not null default '{}'::jsonb,
  ip_address inet,
  user_agent text,
  "timestamp" timestamptz not null default now(),

  constraint audit_logs_target_resource_not_blank check (length(btrim(target_resource)) > 0)
);

create index audit_logs_actor_company_ts_idx
  on public.audit_logs (actor_company_id, "timestamp" desc);
create index audit_logs_target_company_ts_idx
  on public.audit_logs (target_company_id, "timestamp" desc);
create index audit_logs_target_idx
  on public.audit_logs (target_resource, target_id);
create index audit_logs_action_idx
  on public.audit_logs (action, "timestamp" desc);

comment on table public.audit_logs is
  'Append-only 감사 로그. UPDATE/DELETE/TRUNCATE 는 트리거와 REVOKE 로 차단된다.';

-- 1) 변경 차단 트리거 ---------------------------------------------------------
create or replace function app.prevent_audit_log_mutation()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  raise exception 'audit_logs_is_append_only: % 연산은 허용되지 않습니다', tg_op
    using errcode = '42501';
end;
$$;

create trigger audit_logs_no_update
  before update on public.audit_logs
  for each statement execute function app.prevent_audit_log_mutation();

create trigger audit_logs_no_delete
  before delete on public.audit_logs
  for each statement execute function app.prevent_audit_log_mutation();

create trigger audit_logs_no_truncate
  before truncate on public.audit_logs
  for each statement execute function app.prevent_audit_log_mutation();

-- 기록 시점/행위자 위조 방지
create or replace function app.audit_logs_stamp()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  new."timestamp" := now();

  if auth.uid() is not null then
    new.actor_id := auth.uid();
    new.actor_company_id := app.current_company_id();
  end if;

  return new;
end;
$$;

create trigger audit_logs_stamp_insert
  before insert on public.audit_logs
  for each row execute function app.audit_logs_stamp();

-- 2) 애플리케이션 롤 권한 회수 -------------------------------------------------
revoke update, delete, truncate on public.audit_logs from anon, authenticated, service_role;

-- 3) RLS ----------------------------------------------------------------------
alter table public.audit_logs enable row level security;

-- 내가 행위자인 로그 + 내 데이터가 대상인 로그만 열람
create policy audit_logs_select_related
  on public.audit_logs
  for select
  to authenticated
  using (
    actor_company_id = (select app.current_company_id())
    or target_company_id = (select app.current_company_id())
  );

create policy audit_logs_insert_self
  on public.audit_logs
  for insert
  to authenticated
  with check (
    actor_company_id = (select app.current_company_id())
    and (actor_id = auth.uid() or actor_id is null)
  );

-- UPDATE / DELETE 정책 없음 (append-only)
