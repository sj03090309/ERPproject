-- Strict incident inputs, revoked administrator sessions, indexed recent metrics.
begin;
create or replace function app.require_platform_admin() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null or (exists(select 1 from app.platform_admins where user_id=actor) and not app.session_access_allowed()) then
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
create or replace function public.platform_admin_session() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  result jsonb;
begin
  if actor is null or (exists(select 1 from app.platform_admins where user_id=actor) and not app.session_access_allowed()) then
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
create or replace function public.platform_admin_set_company_hold(
  p_company_id uuid,
  p_hold_active boolean,
  p_reason_code text,
  p_incident_reference text,
  p_confirmed boolean
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=app.require_platform_admin();
  target public.companies;
  current_hold boolean;
  normalized_reference text:=upper(btrim(coalesce(p_incident_reference,'')));
  action_name text;
  changed_at timestamptz:=clock_timestamp();
begin
  if p_company_id is null or p_hold_active is null or p_confirmed is not true or p_reason_code is null
     or normalized_reference !~ '^[A-Z0-9][A-Z0-9._/-]{2,63}$'
     or (
       p_hold_active and p_reason_code not in (
         'suspected_account_takeover','suspected_data_exposure',
         'malicious_activity','customer_request'
       )
     ) or (
       not p_hold_active and p_reason_code not in (
         'threat_contained','identity_verified','false_positive','customer_request'
       )
     ) then
    raise exception 'invalid_incident_change' using errcode='22023';
  end if;

  if not app.platform_admin_rate_allowed(
    actor,'platform_incident_change',12,p_company_id
  ) then
    return jsonb_build_object('error','RATE_LIMITED');
  end if;

  select * into target from public.companies
  where id=p_company_id and company_type in ('supplier','buyer')
  for update;
  if not found then
    raise exception 'incident_target_not_found' using errcode='22023';
  end if;

  current_hold:=app.company_security_hold_active(target.id);
  if current_hold=p_hold_active then
    raise exception 'incident_state_unchanged' using errcode='22023';
  end if;

  insert into app.company_security_hold_events(
    company_id,action,reason_code,incident_reference,actor_id,occurred_at
  ) values(
    target.id,
    case when p_hold_active then 'placed' else 'released' end,
    p_reason_code,normalized_reference,actor,changed_at
  );

  action_name:=case when p_hold_active
    then 'platform.company_access_suspended'
    else 'platform.company_access_restored'
  end;
  perform app.security_log(
    action_name,target.id,target.id,
    jsonb_build_object(
      'reasonCode',p_reason_code,
      'incidentReference',normalized_reference
    )
  );

  return jsonb_build_object(
    'companyId',target.id,
    'held',p_hold_active,
    'changedAt',changed_at,
    'reasonCode',p_reason_code,
    'incidentReference',normalized_reference
  );
end $$;
create or replace function public.platform_admin_set_customer_user_active(
  p_user_id uuid,
  p_active boolean,
  p_reason_code text,
  p_incident_reference text,
  p_confirmed boolean
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=app.require_platform_admin();
  member public.users;
  normalized_reference text:=upper(btrim(coalesce(p_incident_reference,'')));
  action_name text;
  changed_at timestamptz:=clock_timestamp();
begin
  if p_user_id is null or p_active is null or p_confirmed is not true or p_reason_code is null
     or normalized_reference !~ '^[A-Z0-9][A-Z0-9._/-]{2,63}$'
     or (
       not p_active and p_reason_code not in (
         'suspected_account_takeover','suspected_data_exposure',
         'malicious_activity','customer_request'
       )
     ) or (
       p_active and p_reason_code not in (
         'threat_contained','identity_verified','false_positive','customer_request'
       )
     ) then
    raise exception 'invalid_incident_change' using errcode='22023';
  end if;

  if not app.platform_admin_rate_allowed(
    actor,'platform_incident_change',12,null
  ) then
    return jsonb_build_object('error','RATE_LIMITED');
  end if;

  select member_row.* into member
  from public.users member_row
  join public.companies company on company.id=member_row.company_id
  where member_row.id=p_user_id
    and company.company_type in ('supplier','buyer')
  for update of member_row;
  if not found then
    raise exception 'incident_user_not_found' using errcode='22023';
  end if;
  if member.is_active=p_active then
    raise exception 'incident_state_unchanged' using errcode='22023';
  end if;

  update public.users set is_active=p_active where id=member.id;
  action_name:=case when p_active
    then 'platform.customer_user_restored'
    else 'platform.customer_user_suspended'
  end;
  perform app.security_log(
    action_name,member.id,member.company_id,
    jsonb_build_object(
      'reasonCode',p_reason_code,
      'incidentReference',normalized_reference
    )
  );

  return jsonb_build_object(
    'userId',member.id,
    'companyId',member.company_id,
    'active',p_active,
    'changedAt',changed_at,
    'reasonCode',p_reason_code,
    'incidentReference',normalized_reference
  );
end $$;
create index if not exists security_events_occurred on app.security_events(occurred_at desc);
create or replace function public.platform_admin_console() returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=app.require_platform_admin();
  overview jsonb;
  administrators jsonb;
  active_hold_count integer:=0;
  event_count_24h integer:=0;
  denied_count_24h integer:=0;
  rate_limited_count_24h integer:=0;
  last_event_at timestamptz;
  chain_checked_count integer:=0;
  chain_healthy boolean:=true;
  cutoff timestamptz:=clock_timestamp()-interval '24 hours';
begin
  if not app.platform_admin_rate_allowed(
    actor,'platform_console',60,null
  ) then
    return jsonb_build_object('error','RATE_LIMITED');
  end if;

  select count(*)::integer into active_hold_count
  from (
    select distinct on(event.company_id) event.action
    from app.company_security_hold_events event
    order by event.company_id,event.id desc
  ) latest
  where latest.action='placed';

  select
    count(*) filter(where occurred_at>=cutoff)::integer,
    count(*) filter(
      where occurred_at>=cutoff and action='request.denied'
    )::integer,
    count(*) filter(
      where occurred_at>=cutoff and action='request.rate_limited'
    )::integer,
    (select occurred_at from app.security_events order by occurred_at desc limit 1)
  into event_count_24h,denied_count_24h,rate_limited_count_24h,last_event_at
  from app.security_events where occurred_at>=cutoff;

  with recent as (
    select * from app.security_events order by id desc limit 501
  ), sequenced as (
    select
      event.id,event.previous_hash,event.canonical_body,event.event_hash,
      lag(event.event_hash) over(order by event.id) as expected_previous_hash,
      row_number() over(order by event.id desc) as recency
    from recent event
  ), checked as (
    select
      previous_hash,canonical_body,event_hash,
      coalesce(expected_previous_hash,repeat('0',64)) as expected_previous_hash
    from sequenced
    where recency<=500
  )
  select
    count(*)::integer,
    coalesce(bool_and(
      previous_hash=expected_previous_hash
      and event_hash=encode(
        sha256(convert_to(previous_hash||canonical_body,'UTF8')),
        'hex'
      )
    ),true)
  into chain_checked_count,chain_healthy
  from checked;

  overview:=jsonb_build_object(
    'platformAdminCount',(select count(*)::integer from app.platform_admins where is_active),
    'activeCompanyHoldCount',active_hold_count,
    'securityEventCount24h',event_count_24h,
    'deniedSecurityEventCount24h',denied_count_24h,
    'rateLimitedSecurityEventCount24h',rate_limited_count_24h,
    'lastSecurityEventAt',last_event_at,
    'securityChainCheckedCount',chain_checked_count,
    'securityChainRecentHealthy',chain_healthy
  );

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'userId',administrator.user_id,
      'displayName',administrator.display_name,
      'email',account.email,
      'active',administrator.is_active,
      'createdAt',administrator.created_at,
      'emailConfirmed',account.email_confirmed_at is not null
    ) order by administrator.created_at
  ),'[]'::jsonb) into administrators
  from app.platform_admins administrator
  join auth.users account on account.id=administrator.user_id;

  perform app.security_log('platform.security_console_read',actor,null);
  return jsonb_build_object(
    'hardeningVersion',60,
    'overview',overview,
    'administrators',administrators
  );
end $$;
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

  if not app.platform_admin_rate_allowed(
    actor,'platform_admin_change',6,null
  ) then
    return jsonb_build_object('error','RATE_LIMITED');
  end if;

  perform pg_advisory_xact_lock(7060001);
  actor:=app.require_platform_admin();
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
    select 1 from auth.users account
    where account.id=p_user_id and account.email_confirmed_at is not null
      and account.email is not null and not coalesce(account.is_anonymous,false)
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
commit;
