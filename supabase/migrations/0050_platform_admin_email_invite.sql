-- An administrator invited by email must be reserved before the link is
-- accepted. This keeps the account out of all tenant-onboarding paths, while
-- app.require_platform_admin() still denies every runtime action until Auth
-- confirms the recipient's email address.

create or replace function public.bootstrap_platform_admin(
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
  if account.email is null or coalesce(account.is_anonymous, false) then
    raise exception 'email_auth_user_required' using errcode = '42501';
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
    jsonb_build_object(
      'method', 'service_role_cli',
      'emailConfirmedAtProvisioning', account.email_confirmed_at is not null
    )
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

comment on function public.bootstrap_platform_admin(uuid, text) is
  'Service-role-only. An email-invited platform administrator may be reserved before confirmation; all runtime administrator functions still require a confirmed email and AAL2.';
