-- Purpose-limited platform operations console.
--
-- Platform administrators still cannot read customer users, ledgers, files,
-- encryption material, or arbitrary company rows. The only company identity
-- exposed here belongs to applicants that explicitly registered as a financial
-- institution and therefore require an operator review before receiving data.

create or replace function public.security_profile() returns jsonb
language plpgsql security definer set search_path='' as $$
declare c uuid:=app.require_active_session(); result jsonb;
begin
  select jsonb_build_object(
    'id',u.id,
    'company_id',u.company_id,
    'name',u.name,
    'email',u.email,
    'role',u.role,
    'companies',jsonb_build_object(
      'id',co.id,
      'name',co.name,
      'company_type',co.company_type,
      'tier',co.tier,
      'business_registration_number',co.business_registration_number,
      'business_start_date',co.business_start_date,
      'business_verified_at',co.business_verified_at,
      'institution_approved',case
        when co.company_type='financial_institution' then exists(
          select 1 from app.approved_institutions ai where ai.company_id=co.id
        )
        else true
      end
    )
  ) into result
  from public.users u
  join public.companies co on co.id=u.company_id
  where u.id=auth.uid() and u.is_active;

  perform app.security_log('profile.read',auth.uid(),c);
  return result;
end $$;
revoke all on function public.security_profile() from public,anon,service_role;
grant execute on function public.security_profile() to authenticated;

create or replace function public.platform_admin_console() returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=app.require_platform_admin();
  overview jsonb;
  institutions jsonb;
  administrators jsonb;
begin
  select jsonb_build_object(
    'companyCount',(select count(*)::integer from public.companies),
    'activeUserCount',(select count(*)::integer from public.users where is_active),
    'suspendedUserCount',(select count(*)::integer from public.users where not is_active),
    'newCompanyCount30d',(
      select count(*)::integer from public.companies
      where created_at>=clock_timestamp()-interval '30 days'
    ),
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
    'failedNotificationCount24h',(
      select count(*)::integer from public.notification_outbox
      where created_at>=clock_timestamp()-interval '24 hours' and status='failed'
    ),
    'unknownNotificationCount24h',(
      select count(*)::integer from public.notification_outbox
      where created_at>=clock_timestamp()-interval '24 hours' and status='unknown'
    ),
    'skippedNotificationCount24h',(
      select count(*)::integer from public.notification_outbox
      where created_at>=clock_timestamp()-interval '24 hours' and status='skipped'
    ),
    'stalledNotificationCount',(
      select count(*)::integer from public.notification_outbox
      where status='pending' and created_at<clock_timestamp()-interval '15 minutes'
    ),
    'notificationConfigured',(app.notification_config() is not null),
    'lastNotificationSentAt',(
      select max(sent_at) from public.notification_outbox where status='sent'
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

  perform app.security_log('platform.console_read',actor,null);
  return jsonb_build_object(
    'overview',overview,
    'institutions',institutions,
    'administrators',administrators
  );
end $$;
revoke all on function public.platform_admin_console()
  from public,anon,service_role;
grant execute on function public.platform_admin_console() to authenticated;

create or replace function public.platform_admin_review_institution(
  p_company_id uuid,
  p_decision text,
  p_review_reference text
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=app.require_platform_admin();
  institution public.companies;
  reference text:=btrim(coalesce(p_review_reference,''));
begin
  if p_company_id is null or p_decision is null
     or p_decision not in ('approve','revoke')
     or length(reference) not between 3 and 120 then
    raise exception 'invalid_institution_review' using errcode='22023';
  end if;

  select * into institution from public.companies
  where id=p_company_id and company_type='financial_institution'
  for update;
  if not found then
    raise exception 'institution_not_found' using errcode='22023';
  end if;

  if p_decision='approve' and institution.business_verified_at is null then
    raise exception 'institution_business_verification_required' using errcode='42501';
  end if;

  if p_decision='approve' then
    insert into app.approved_institutions(company_id,reviewed_at,review_reference)
    values(institution.id,clock_timestamp(),reference)
    on conflict(company_id) do update set
      reviewed_at=excluded.reviewed_at,
      review_reference=excluded.review_reference;
  else
    if not exists(select 1 from app.approved_institutions where company_id=institution.id) then
      raise exception 'institution_not_approved' using errcode='22023';
    end if;
    delete from app.approved_institutions where company_id=institution.id;
  end if;

  perform app.security_log(
    case when p_decision='approve' then 'platform.institution_approved'
         else 'platform.institution_revoked' end,
    institution.id,
    institution.id,
    jsonb_build_object('reviewReference',reference)
  );

  return jsonb_build_object(
    'companyId',institution.id,
    'approved',p_decision='approve'
  );
end $$;
revoke all on function public.platform_admin_review_institution(uuid,text,text)
  from public,anon,service_role;
grant execute on function public.platform_admin_review_institution(uuid,text,text)
  to authenticated;

create or replace function public.platform_admin_set_active(
  p_user_id uuid,
  p_active boolean
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=app.require_platform_admin();
  target app.platform_admins;
begin
  if p_user_id is null or p_active is null then
    raise exception 'invalid_platform_admin_change' using errcode='22023';
  end if;

  select * into target from app.platform_admins where user_id=p_user_id for update;
  if not found then
    raise exception 'platform_admin_not_found' using errcode='22023';
  end if;
  if p_user_id=actor and not p_active then
    raise exception 'platform_admin_self_disable' using errcode='42501';
  end if;
  if not p_active and target.is_active and
     (select count(*) from app.platform_admins where is_active)<=1 then
    raise exception 'last_platform_admin_required' using errcode='42501';
  end if;
  if p_active and not exists(
    select 1 from auth.users au
    where au.id=p_user_id and au.email_confirmed_at is not null
      and au.email is not null and not coalesce(au.is_anonymous,false)
  ) then
    raise exception 'verified_auth_user_required' using errcode='42501';
  end if;

  update app.platform_admins set is_active=p_active where user_id=p_user_id;
  perform app.security_log(
    'platform.admin_access_changed',p_user_id,null,
    jsonb_build_object('active',p_active)
  );
  return jsonb_build_object('userId',p_user_id,'active',p_active);
end $$;
revoke all on function public.platform_admin_set_active(uuid,boolean)
  from public,anon,service_role;
grant execute on function public.platform_admin_set_active(uuid,boolean)
  to authenticated;

comment on function public.platform_admin_console() is
  'AAL2 platform-operator console. Customer business rows, files, keys and tenant-user identities are excluded; only financial-institution applicant identity is purpose-limited for due diligence.';
