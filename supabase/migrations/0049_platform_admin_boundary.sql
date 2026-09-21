-- Platform operators are deliberately separate from customer-company admins.
-- They can inspect aggregate service health, never customer ledger rows,
-- attachments, encryption material, or company identities.

create table app.platform_admins (
  user_id uuid primary key references auth.users(id) on delete restrict,
  display_name text not null check (length(btrim(display_name)) between 1 and 80),
  is_active boolean not null default true,
  created_at timestamptz not null default clock_timestamp()
);

alter table app.platform_admins enable row level security;
revoke all on app.platform_admins from public, anon, authenticated, service_role;

comment on table app.platform_admins is
  'Out-of-band platform operators. No customer tenant membership or raw business-data access.';

-- A platform operator must never also become a customer tenant member. This
-- trigger protects every current and future onboarding/invitation code path.
create function app.reject_platform_admin_tenant_membership() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (
    select 1 from app.platform_admins
    where user_id = new.id
  ) then
    raise exception 'platform_admin_tenant_conflict' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function app.reject_platform_admin_tenant_membership()
  from public, anon, authenticated, service_role;

create trigger prevent_platform_admin_tenant_membership
  before insert or update of id on public.users
  for each row execute function app.reject_platform_admin_tenant_membership();

create function app.require_platform_admin() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if coalesce(auth.jwt()->>'aal', '') <> 'aal2' then
    raise exception 'mfa_required' using errcode = '42501';
  end if;
  if not exists (
    select 1
    from app.platform_admins pa
    join auth.users au on au.id = pa.user_id
    where pa.user_id = actor
      and pa.is_active
      and au.email_confirmed_at is not null
      and au.email is not null
      and coalesce(au.is_anonymous, false) = false
  ) then
    raise exception 'platform_admin_required' using errcode = '42501';
  end if;
  if exists (select 1 from public.users where id = actor) then
    raise exception 'platform_admin_tenant_conflict' using errcode = '42501';
  end if;
  return actor;
end $$;
revoke all on function app.require_platform_admin()
  from public, anon, authenticated, service_role;

-- Authentication routing endpoint. A normal authenticated user gets NULL,
-- which avoids turning role discovery into a noisy authorization error.
create function public.platform_admin_session() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  result jsonb;
begin
  if actor is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if coalesce(auth.jwt()->>'aal', '') <> 'aal2' then
    raise exception 'mfa_required' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'userId', pa.user_id,
    'displayName', pa.display_name,
    'email', au.email
  ) into result
  from app.platform_admins pa
  join auth.users au on au.id = pa.user_id
  where pa.user_id = actor
    and pa.is_active
    and au.email_confirmed_at is not null
    and au.email is not null
    and coalesce(au.is_anonymous, false) = false;

  if result is not null and exists (select 1 from public.users where id = actor) then
    raise exception 'platform_admin_tenant_conflict' using errcode = '42501';
  end if;
  return result;
end $$;
revoke all on function public.platform_admin_session()
  from public, anon, service_role;
grant execute on function public.platform_admin_session() to authenticated;

-- Aggregate-only operational view. No company name, business number, email,
-- record, attachment, disclosure payload, or encryption material is returned.
create function public.platform_admin_overview() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := app.require_platform_admin();
  result jsonb;
begin
  select jsonb_build_object(
    'companyCount', (select count(*) from public.companies),
    'activeUserCount', (select count(*) from public.users where is_active),
    'suspendedUserCount', (select count(*) from public.users where not is_active),
    'newCompanyCount30d', (
      select count(*) from public.companies
      where created_at >= clock_timestamp() - interval '30 days'
    ),
    'securityEventCount24h', (
      select count(*) from app.security_events
      where occurred_at >= clock_timestamp() - interval '24 hours'
    ),
    'lastSecurityEventAt', (select max(occurred_at) from app.security_events)
  ) into result;

  perform app.security_log('platform.overview_read', actor, null);
  return result;
end $$;
revoke all on function public.platform_admin_overview()
  from public, anon, service_role;
grant execute on function public.platform_admin_overview() to authenticated;

-- One-time provisioning interface. The runtime application never receives a
-- service-role key; an operator invokes this only from the local bootstrap CLI.
create function public.bootstrap_platform_admin(
  p_user_id uuid,
  p_display_name text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  account auth.users;
  existing app.platform_admins;
begin
  if coalesce(auth.jwt()->>'role', '') <> 'service_role' then
    raise exception 'service_role_required' using errcode = '42501';
  end if;
  if p_user_id is null or length(btrim(coalesce(p_display_name, ''))) not between 1 and 80 then
    raise exception 'invalid_platform_admin' using errcode = '22023';
  end if;

  select * into account from auth.users where id = p_user_id;
  if not found then
    raise exception 'auth_user_not_found' using errcode = '22023';
  end if;
  if account.email is null or account.email_confirmed_at is null or coalesce(account.is_anonymous, false) then
    raise exception 'verified_auth_user_required' using errcode = '42501';
  end if;
  if exists (select 1 from public.users where id = p_user_id) then
    raise exception 'platform_admin_tenant_conflict' using errcode = '42501';
  end if;

  select * into existing from app.platform_admins where user_id = p_user_id;
  if found and not existing.is_active then
    raise exception 'platform_admin_disabled' using errcode = '42501';
  end if;

  insert into app.platform_admins(user_id, display_name)
  values (p_user_id, btrim(p_display_name))
  on conflict (user_id) do update
    set display_name = excluded.display_name;

  perform app.security_log(
    'platform.admin_bootstrapped',
    p_user_id,
    null,
    jsonb_build_object('method', 'service_role_cli')
  );

  return jsonb_build_object(
    'userId', p_user_id,
    'email', account.email,
    'displayName', btrim(p_display_name),
    'active', true
  );
end $$;
revoke all on function public.bootstrap_platform_admin(uuid, text)
  from public, anon, authenticated;
grant execute on function public.bootstrap_platform_admin(uuid, text) to service_role;
