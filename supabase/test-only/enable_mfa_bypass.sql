-- Apply only to the ERPproject test Supabase. The production project must not
-- run this script. The issuer check also keeps AAL1 denied for other projects.
create or replace function app.current_company_id() returns uuid
language sql stable security definer set search_path='' as $$
  select member.company_id from public.users member
  where member.id=auth.uid() and member.is_active
    and member.platform_suspended_at is null
    and (
      coalesce(auth.jwt()->>'aal','')='aal2'
      or (
        coalesce(auth.jwt()->>'aal','')='aal1'
        and auth.jwt()->>'iss'='https://mjawogjncaxksgjrxput.supabase.co/auth/v1'
      )
    )
    and not app.company_security_hold_active(member.company_id)
    and app.session_access_allowed()
$$;

create or replace function app.require_active_session() returns uuid
language plpgsql stable security definer set search_path='' as $$
declare c uuid;
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode='42501'; end if;
  if coalesce(auth.jwt()->>'aal','')<>'aal2'
     and not (
       coalesce(auth.jwt()->>'aal','')='aal1'
       and auth.jwt()->>'iss'='https://mjawogjncaxksgjrxput.supabase.co/auth/v1'
     ) then
    raise exception 'mfa_required' using errcode='42501';
  end if;
  c:=app.current_company_id();
  if c is null then raise exception 'inactive_or_unprovisioned' using errcode='42501'; end if;
  return c;
end $$;

-- The same test-project issuer exception applies to platform administrators.
-- Keep every other operator check (active account, confirmed email, tenant
-- conflict, incident cutoff, and session lifetime) unchanged. This file is
-- never part of the production migration chain.
create or replace function app.require_platform_admin() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null or (exists(select 1 from app.platform_admins where user_id=actor) and not app.session_access_allowed()) then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if coalesce(auth.jwt()->>'aal', '') <> 'aal2'
     and not (
       coalesce(auth.jwt()->>'aal', '') = 'aal1'
       and auth.jwt()->>'iss' = 'https://mjawogjncaxksgjrxput.supabase.co/auth/v1'
     ) then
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

create or replace function public.platform_admin_session() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  result jsonb;
begin
  if actor is null or (exists(select 1 from app.platform_admins where user_id=actor) and not app.session_access_allowed()) then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if coalesce(auth.jwt()->>'aal', '') <> 'aal2'
     and not (
       coalesce(auth.jwt()->>'aal', '') = 'aal1'
       and auth.jwt()->>'iss' = 'https://mjawogjncaxksgjrxput.supabase.co/auth/v1'
     ) then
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
