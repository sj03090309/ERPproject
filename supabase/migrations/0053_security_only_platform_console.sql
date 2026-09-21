-- Platform operators receive security-boundary signals only.
-- Customer population, active-user, suspension and growth aggregates are
-- intentionally omitted: they are business operations, not security duties.

-- Retire the aggregate endpoint as a callable surface. Hiding its values in
-- the UI is insufficient because an authenticated operator could call it.
revoke all on function public.platform_admin_overview()
  from public,anon,authenticated,service_role;
comment on function public.platform_admin_overview() is
  'Retired by 0053. Platform operators use the purpose-limited security console.';

create or replace function public.platform_admin_console() returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=app.require_platform_admin();
  overview jsonb;
  institutions jsonb;
  administrators jsonb;
begin
  select jsonb_build_object(
    'pendingInstitutionCount',(
      select count(*)::integer
      from public.companies co
      where co.company_type='financial_institution'
        and not exists(select 1 from app.approved_institutions ai where ai.company_id=co.id)
    ),
    'approvedInstitutionCount',(select count(*)::integer from app.approved_institutions),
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

  -- Financial-institution identity is a narrow exception because an operator
  -- must approve recipients before they can receive any customer disclosure.
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'companyId',co.id,
      'legalName',co.name,
      'businessRegistrationNumber',co.business_registration_number,
      'businessVerifiedAt',co.business_verified_at,
      'registeredAt',co.created_at,
      'approved',ai.company_id is not null,
      'reviewReference',ai.review_reference,
      'reviewedAt',ai.reviewed_at
    ) order by (ai.company_id is null) desc,co.created_at
  ),'[]'::jsonb) into institutions
  from public.companies co
  left join app.approved_institutions ai on ai.company_id=co.id
  where co.company_type='financial_institution';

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
    'institutions',institutions,
    'administrators',administrators
  );
end $$;

revoke all on function public.platform_admin_console()
  from public,anon,service_role;
grant execute on function public.platform_admin_console() to authenticated;

comment on function public.platform_admin_console() is
  'MFA-protected security-only console. Omits customer business and growth aggregates.';
