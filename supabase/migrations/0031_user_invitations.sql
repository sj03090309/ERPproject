-- =============================================================================
-- 0031. user_invitations : 같은 기업에 직원 추가
-- =============================================================================
-- bootstrap_company_and_owner 는 최초 admin 1명만 만든다. 실제 기업은 여러 담당자가
-- 쓰므로 합류 경로가 필요하다.
--
-- Supabase 의 관리자 초대 API 는 service_role 키를 요구한다. 이 애플리케이션은
-- service_role 을 쓰지 않는다는 원칙이 있으므로(모든 질의가 RLS 를 통과해야 한다),
-- '초대 레코드 + 이메일 일치 확인' 방식으로 구현한다.
--
--   1) 관리자가 이메일·권한으로 초대를 만든다
--   2) 초대받은 사람이 그 이메일로 직접 회원가입한다 (비밀번호는 본인만 안다)
--   3) 온보딩 화면에서 auth 이메일과 일치하는 초대를 찾아 합류한다
--
-- 초대 자체는 권한을 주지 않는다. auth.users 의 이메일이 초대 이메일과 같아야만
-- 합류가 성립하고, 그 이메일 소유 증명은 Supabase Auth 의 확인 메일이 담당한다.
-- =============================================================================

create table public.user_invitations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  email text not null,
  role public.user_role not null default 'staff',
  invited_by uuid not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  accepted_at timestamptz,
  accepted_by uuid references public.users (id) on delete set null,
  revoked_at timestamptz,

  constraint user_invitations_invited_by_fk
    foreign key (company_id, invited_by)
    references public.users (company_id, id) on delete restrict,
  constraint user_invitations_email_format
    check (email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  constraint user_invitations_accept_consistency
    check ((accepted_at is null) = (accepted_by is null)),
  -- 수락과 취소가 동시에 성립할 수는 없다
  constraint user_invitations_exclusive_resolution
    check (accepted_at is null or revoked_at is null),
  constraint user_invitations_expiry_after_creation check (expires_at > created_at)
);

-- 같은 기업에 같은 이메일로 유효한 초대는 하나만
create unique index user_invitations_active_key
  on public.user_invitations (company_id, lower(email))
  where accepted_at is null and revoked_at is null;

create index user_invitations_email_idx on public.user_invitations (lower(email));
create index user_invitations_company_idx on public.user_invitations (company_id, created_at desc);

comment on table public.user_invitations is
  '기업 합류 초대. 초대만으로는 권한이 없고, auth 이메일 일치 시에만 합류가 성립한다.';

-- 가드 ------------------------------------------------------------------------
create or replace function app.user_invitations_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    new.email := lower(btrim(new.email));
    new.accepted_at := null;
    new.accepted_by := null;
    new.revoked_at := null;

    -- 이미 이 기업에 속한 사용자에게는 초대를 보낼 수 없다
    if exists (
      select 1 from public.users u
       where u.company_id = new.company_id
         and lower(u.email) = new.email
    ) then
      raise exception 'user_already_member: 이미 이 기업에 속한 사용자입니다' using errcode = '23505';
    end if;

    return new;
  end if;

  if new.id <> old.id
     or new.company_id <> old.company_id
     or lower(new.email) <> lower(old.email)
     or new.invited_by <> old.invited_by
     or new.created_at <> old.created_at then
    raise exception 'immutable_invitation: 초대의 대상·발신자는 변경할 수 없습니다'
      using errcode = '42501';
  end if;

  if old.accepted_at is not null or old.revoked_at is not null then
    raise exception 'invitation_already_resolved: 이미 처리된 초대입니다' using errcode = '23514';
  end if;

  return new;
end;
$$;

create trigger user_invitations_guard_write
  before insert or update on public.user_invitations
  for each row execute function app.user_invitations_guard();

-- RLS -------------------------------------------------------------------------
alter table public.user_invitations enable row level security;

-- 초대 목록은 초대한 기업의 구성원만 본다.
-- (초대받은 사람은 아직 소속이 없으므로 RLS 로 매칭할 수 없다 → 전용 함수로 조회한다)
create policy user_invitations_select_own_company
  on public.user_invitations
  for select
  to authenticated
  using (company_id = (select app.current_company_id()));

create policy user_invitations_insert_admin
  on public.user_invitations
  for insert
  to authenticated
  with check (
    company_id = (select app.current_company_id())
    and (select app.is_admin())
    and invited_by = auth.uid()
  );

create policy user_invitations_update_admin
  on public.user_invitations
  for update
  to authenticated
  using (
    company_id = (select app.current_company_id())
    and (select app.is_admin())
    and accepted_at is null
    and revoked_at is null
  )
  with check (company_id = (select app.current_company_id()));

-- 초대 생성 -------------------------------------------------------------------
create or replace function public.invite_user(
  p_email text,
  p_role public.user_role default 'staff',
  p_ip_address inet default null,
  p_user_agent text default null
)
returns public.user_invitations
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_company_id uuid := app.current_company_id();
  v_invitation public.user_invitations;
  v_email text := lower(btrim(coalesce(p_email, '')));
begin
  if v_company_id is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  if not app.is_admin() then
    raise exception 'admin_required: 직원 초대는 관리자만 할 수 있습니다' using errcode = '42501';
  end if;

  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'invalid_email: 이메일 형식이 올바르지 않습니다' using errcode = '22023';
  end if;

  insert into public.user_invitations (company_id, email, role, invited_by)
  values (v_company_id, v_email, p_role, auth.uid())
  returning * into v_invitation;

  perform app.write_audit_log(
    'user.invited',
    'user_invitations',
    v_invitation.id::text,
    null,
    jsonb_build_object('email', v_email, 'role', p_role),
    p_ip_address,
    p_user_agent
  );

  return v_invitation;
end;
$$;

-- 초대 취소 -------------------------------------------------------------------
create or replace function public.revoke_invitation(
  p_invitation_id uuid,
  p_ip_address inet default null,
  p_user_agent text default null
)
returns public.user_invitations
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_invitation public.user_invitations;
begin
  if app.current_company_id() is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  update public.user_invitations i
     set revoked_at = now()
   where i.id = p_invitation_id
  returning * into v_invitation;

  if not found then
    raise exception 'invitation_not_found: 취소할 초대를 찾을 수 없습니다' using errcode = '42501';
  end if;

  perform app.write_audit_log(
    'user.invitation_revoked',
    'user_invitations',
    v_invitation.id::text,
    null,
    jsonb_build_object('email', v_invitation.email),
    p_ip_address,
    p_user_agent
  );

  return v_invitation;
end;
$$;

-- 내가 받은 초대 조회 ---------------------------------------------------------
-- 초대받은 사람은 아직 소속이 없어 RLS 로 조회할 수 없다. auth 이메일 일치로만 찾는다.
create or replace function public.get_my_invitations()
returns table (
  invitation_id uuid,
  company_id uuid,
  company_name text,
  company_type public.company_type,
  role public.user_role,
  invited_at timestamptz,
  expires_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_email text;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  select lower(au.email) into v_email from auth.users au where au.id = auth.uid();
  if v_email is null then
    return;
  end if;

  return query
  select i.id, c.id, c.name, c.company_type, i.role, i.created_at, i.expires_at
    from public.user_invitations i
    join public.companies c on c.id = i.company_id
   where lower(i.email) = v_email
     and i.accepted_at is null
     and i.revoked_at is null
     and i.expires_at > now()
   order by i.created_at desc;
end;
$$;

-- 초대 수락 -------------------------------------------------------------------
create or replace function public.accept_invitation(
  p_invitation_id uuid,
  p_user_name text,
  p_ip_address inet default null,
  p_user_agent text default null
)
returns public.users
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_invitation public.user_invitations;
  v_email text;
  v_user public.users;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  if exists (select 1 from public.users u where u.id = auth.uid()) then
    raise exception 'user_already_provisioned: 이미 소속 기업이 있는 사용자입니다'
      using errcode = '23505';
  end if;

  if coalesce(btrim(p_user_name), '') = '' then
    raise exception 'invalid_user_name: 담당자명을 입력해 주세요' using errcode = '22023';
  end if;

  select lower(au.email) into v_email from auth.users au where au.id = auth.uid();

  select * into v_invitation
    from public.user_invitations i
   where i.id = p_invitation_id
     for update;

  if not found then
    raise exception 'invitation_not_found: 초대를 찾을 수 없습니다' using errcode = '42501';
  end if;

  -- 초대 이메일과 인증된 이메일이 같아야만 합류가 성립한다
  if lower(v_invitation.email) <> v_email then
    raise exception 'invitation_email_mismatch: 초대받은 이메일과 로그인 계정이 다릅니다'
      using errcode = '42501';
  end if;

  if v_invitation.accepted_at is not null or v_invitation.revoked_at is not null then
    raise exception 'invitation_already_resolved: 이미 처리된 초대입니다' using errcode = '23514';
  end if;

  if v_invitation.expires_at <= now() then
    raise exception 'invitation_expired: 초대가 만료되었습니다' using errcode = '23514';
  end if;

  insert into public.users (id, company_id, name, email, role)
  values (auth.uid(), v_invitation.company_id, btrim(p_user_name), v_email, v_invitation.role)
  returning * into v_user;

  update public.user_invitations i
     set accepted_at = now(), accepted_by = v_user.id
   where i.id = p_invitation_id;

  perform app.write_audit_log(
    'user.joined',
    'users',
    v_user.id::text,
    null,
    jsonb_build_object('invitation_id', p_invitation_id, 'role', v_invitation.role),
    p_ip_address,
    p_user_agent
  );

  return v_user;
end;
$$;

revoke all on function public.invite_user(text, public.user_role, inet, text) from public, anon;
revoke all on function public.revoke_invitation(uuid, inet, text) from public, anon;
revoke all on function public.get_my_invitations() from public, anon;
revoke all on function public.accept_invitation(uuid, text, inet, text) from public, anon;

grant execute on function public.invite_user(text, public.user_role, inet, text) to authenticated;
grant execute on function public.revoke_invitation(uuid, inet, text) to authenticated;
grant execute on function public.get_my_invitations() to authenticated;
grant execute on function public.accept_invitation(uuid, text, inet, text) to authenticated;
