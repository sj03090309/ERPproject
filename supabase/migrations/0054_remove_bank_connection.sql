-- The product no longer provides financial-institution accounts, inboxes or
-- direct disclosure APIs. Companies prepare a verified archive and submit it
-- themselves. Historical grants and review records stay intact for audit.

begin;

alter function public.secure_workspace(text,jsonb) rename to secure_workspace_legacy;
revoke all on function public.secure_workspace_legacy(text,jsonb)
  from public,anon,authenticated,service_role,napum_gateway;

create function public.secure_workspace(
  p_operation text,
  p_payload jsonb default '{}'
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  if p_operation in ('grant','revoke','read_grant','export_grant') then
    return jsonb_build_object('error','FEATURE_RETIRED');
  end if;

  if exists(
    select 1
    from public.users u
    join public.companies c on c.id=u.company_id
    where u.id=auth.uid() and c.company_type='financial_institution'
  ) then
    return jsonb_build_object('error','FEATURE_RETIRED');
  end if;

  result:=public.secure_workspace_legacy(p_operation,p_payload);
  if p_operation='state' and jsonb_typeof(result)='object' then
    return result-'grants';
  end if;
  return result;
end $$;

revoke all on function public.secure_workspace(text,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.secure_workspace(text,jsonb) to napum_gateway;

create or replace function app.reject_financial_institution_signup() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='INSERT' and new.company_type='financial_institution' then
    raise exception 'financial_institution_accounts_retired' using errcode='42501';
  end if;
  if tg_op='UPDATE' and new.company_type='financial_institution'
     and old.company_type is distinct from new.company_type then
    raise exception 'financial_institution_accounts_retired' using errcode='42501';
  end if;
  return new;
end $$;

drop trigger if exists companies_reject_financial_institution_signup on public.companies;
create trigger companies_reject_financial_institution_signup
  before insert or update of company_type on public.companies
  for each row execute function app.reject_financial_institution_signup();

revoke all on function public.platform_admin_review_institution(uuid,text,text)
  from public,anon,authenticated,service_role;
comment on function public.platform_admin_review_institution(uuid,text,text) is
  'Retired by 0054. Financial-institution accounts and direct disclosure are no longer product features.';

create or replace function public.platform_admin_console() returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=app.require_platform_admin();
  overview jsonb;
  administrators jsonb;
begin
  select jsonb_build_object(
    'platformAdminCount',(select count(*)::integer from app.platform_admins where is_active),
    'securityEventCount24h',(
      select count(*)::integer from app.security_events
      where occurred_at>=clock_timestamp()-interval '24 hours'
    ),
    'deniedSecurityEventCount24h',(
      select count(*)::integer from app.security_events
      where occurred_at>=clock_timestamp()-interval '24 hours' and action='request.denied'
    ),
    'rateLimitedSecurityEventCount24h',(
      select count(*)::integer from app.security_events
      where occurred_at>=clock_timestamp()-interval '24 hours' and action='request.rate_limited'
    ),
    'lastSecurityEventAt',(select max(occurred_at) from app.security_events),
    'securityChainCheckedCount',(
      select count(*)::integer from (
        select id from app.security_events order by id desc limit 500
      ) recent
    ),
    'securityChainRecentHealthy',not exists(
      select 1
      from (
        select
          e.id,
          e.previous_hash,
          e.canonical_body,
          e.event_hash,
          coalesce((
            select p.event_hash from app.security_events p
            where p.id<e.id order by p.id desc limit 1
          ),repeat('0',64)) as expected_previous_hash
        from (
          select * from app.security_events order by id desc limit 500
        ) e
      ) checked
      where checked.previous_hash<>checked.expected_previous_hash
         or checked.event_hash<>encode(
           sha256(convert_to(checked.previous_hash||checked.canonical_body,'UTF8')),
           'hex'
         )
    )
  ) into overview;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'userId',pa.user_id,
      'displayName',pa.display_name,
      'email',au.email,
      'active',pa.is_active,
      'createdAt',pa.created_at,
      'emailConfirmed',au.email_confirmed_at is not null
    ) order by pa.created_at
  ),'[]'::jsonb) into administrators
  from app.platform_admins pa
  join auth.users au on au.id=pa.user_id;

  perform app.security_log('platform.security_console_read',actor,null);
  return jsonb_build_object(
    'overview',overview,
    'administrators',administrators
  );
end $$;

revoke all on function public.platform_admin_console()
  from public,anon,service_role;
grant execute on function public.platform_admin_console() to authenticated;

comment on function public.platform_admin_console() is
  'MFA-protected security-only console. Bank identity review and customer business data are excluded.';

commit;
