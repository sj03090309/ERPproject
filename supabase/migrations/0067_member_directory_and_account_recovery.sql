-- Member directory for support work, without turning the console into a
-- customer roster.
--
-- - The directory returns masked values only (kim***@g****.com, 김**, (주)한***)
--   with status fields an operator needs to triage support calls: company type,
--   role, access, MFA enrolment, sign-up date and last active day.
-- - One member at a time can be revealed with a reason and a ticket/incident
--   number. Every reveal is in the audit chain, rate-limited, capped at 50 per
--   operator per 24 hours, and shown in the operator-action feed.
-- - Account recovery (lost authenticator) runs from the operator CLI with the
--   service-role key; this RPC only records it and cuts the member's sessions.
begin;

create function app.mask_text(p_value text, p_keep integer default 1) returns text
language sql immutable set search_path='' as $$
  select case
    when p_value is null or char_length(p_value) = 0 then ''
    when char_length(p_value) <= p_keep then repeat('*', char_length(p_value))
    else left(p_value, p_keep) || repeat('*', least(char_length(p_value) - p_keep, 6))
  end
$$;

create function app.mask_email(p_email text) returns text
language sql immutable set search_path='' as $$
  select case
    when p_email is null or position('@' in p_email) = 0 then '***'
    else app.mask_text(split_part(p_email, '@', 1), 1) || '@'
      || app.mask_text(split_part(split_part(p_email, '@', 2), '.', 1), 1)
      || coalesce(substring(split_part(p_email, '@', 2) from '(\..*)$'), '')
  end
$$;

create function app.mask_company_name(p_name text) returns text
language sql immutable set search_path='' as $$
  select coalesce(substring(p_name from '^(\(주\)|㈜|주식회사\s*)'), '')
    || app.mask_text(regexp_replace(p_name, '^(\(주\)|㈜|주식회사\s*)', ''), 1)
$$;
revoke all on function app.mask_text(text, integer), app.mask_email(text), app.mask_company_name(text)
  from public, anon, authenticated, service_role;

create index security_events_member_reveals on app.security_events(actor_id, occurred_at desc)
where action = 'platform.member_revealed';

create function public.platform_admin_member_directory(
  p_company_type text,
  p_status text,
  p_page integer
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid := app.require_platform_admin();
  page_size constant integer := 25;
  page_number integer := coalesce(p_page, 0);
  total integer;
  rows jsonb;
begin
  if (p_company_type is not null and p_company_type not in ('supplier','buyer'))
     or (p_status is not null and p_status not in ('active','suspended','no_mfa'))
     or page_number not between 0 and 400 then
    raise exception 'invalid_member_directory' using errcode = '22023';
  end if;
  if not app.platform_admin_rate_allowed(actor,'platform_console',60,null) then
    return jsonb_build_object('error','RATE_LIMITED');
  end if;

  with members as (
    select member.id, member.name, member.email, member.role::text as role, member.is_active, member.created_at,
      company.id as company_id, company.name as company_name, company.company_type::text as company_type,
      company.business_verified_at is not null as company_verified,
      app.company_hold_placed(company.id) as company_held,
      exists (
        select 1 from auth.mfa_factors factor
        where factor.user_id = member.id and factor.status::text = 'verified'
      ) as mfa_enrolled,
      (select max(activity.day) from app.user_activity_days activity where activity.user_id = member.id) as last_active_day
    from public.users member
    join public.companies company on company.id = member.company_id
    where company.company_type::text in ('supplier','buyer')
      and (p_company_type is null or company.company_type::text = p_company_type)
  ), filtered as (
    select * from members
    where p_status is null
      or (p_status = 'active' and is_active and not company_held)
      or (p_status = 'suspended' and (not is_active or company_held))
      or (p_status = 'no_mfa' and not mfa_enrolled)
  )
  select (select count(*)::integer from filtered),
    coalesce((select jsonb_agg(jsonb_build_object(
      'userKey', paged.id,
      'name', app.mask_text(paged.name, 1),
      'email', app.mask_email(paged.email),
      'role', paged.role,
      'active', paged.is_active,
      'companyKey', paged.company_id,
      'companyName', app.mask_company_name(paged.company_name),
      'companyType', paged.company_type,
      'companyVerified', paged.company_verified,
      'companyHeld', paged.company_held,
      'mfaEnrolled', paged.mfa_enrolled,
      'createdAt', paged.created_at,
      'lastActiveDay', paged.last_active_day
    ) order by paged.created_at desc, paged.id) from (
      select * from filtered order by created_at desc, id limit page_size offset page_number * page_size
    ) paged), '[]'::jsonb)
  into total, rows;

  perform app.security_log('platform.member_directory_read', actor, null, jsonb_build_object(
    'page', page_number, 'companyType', p_company_type, 'status', p_status, 'rows', jsonb_array_length(rows)));
  return jsonb_build_object('total', total, 'page', page_number, 'pageSize', page_size, 'members', rows);
end $$;
revoke all on function public.platform_admin_member_directory(text,text,integer) from public, anon, service_role;
grant execute on function public.platform_admin_member_directory(text,text,integer) to authenticated;

create function public.platform_admin_reveal_member(
  p_user_id uuid,
  p_reason_code text,
  p_reference text,
  p_confirmed boolean
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid := app.require_platform_admin();
  normalized_reference text := upper(btrim(coalesce(p_reference,'')));
  member public.users;
  company public.companies;
begin
  if p_user_id is null or p_confirmed is not true
     or p_reason_code is null or p_reason_code not in ('customer_support','account_recovery','legal_request','security_incident')
     or normalized_reference !~ '^[A-Z0-9][A-Z0-9._/-]{2,63}$' then
    raise exception 'invalid_member_reveal' using errcode = '22023';
  end if;
  if not app.platform_admin_rate_allowed(actor,'platform_incident_lookup',30,null) then
    return jsonb_build_object('error','RATE_LIMITED');
  end if;
  if (select count(*) from app.security_events
      where action = 'platform.member_revealed' and actor_id = actor
        and occurred_at > clock_timestamp() - interval '24 hours') >= 50 then
    return jsonb_build_object('error','DAILY_LIMIT');
  end if;

  select * into member from public.users where id = p_user_id;
  if not found then raise exception 'incident_user_not_found' using errcode = '22023'; end if;
  select * into company from public.companies where id = member.company_id and company_type in ('supplier','buyer');
  if not found then raise exception 'incident_user_not_found' using errcode = '22023'; end if;

  perform app.security_log('platform.member_revealed', member.id, company.id, jsonb_build_object(
    'reasonCode', p_reason_code, 'incidentReference', normalized_reference));
  return jsonb_build_object(
    'userKey', member.id,
    'name', member.name,
    'email', member.email,
    'role', member.role::text,
    'active', member.is_active,
    'createdAt', member.created_at,
    'mfaEnrolled', exists (select 1 from auth.mfa_factors factor where factor.user_id = member.id and factor.status::text = 'verified'),
    'lastActiveDay', (select max(activity.day) from app.user_activity_days activity where activity.user_id = member.id),
    'company', jsonb_build_object(
      'id', company.id,
      'name', company.name,
      'businessRegistrationNumber', company.business_registration_number,
      'companyType', company.company_type::text,
      'verified', company.business_verified_at is not null,
      'held', app.company_hold_placed(company.id),
      'createdAt', company.created_at,
      'memberCount', (select count(*)::integer from public.users peer where peer.company_id = company.id)
    ),
    'reasonCode', p_reason_code,
    'reference', normalized_reference
  );
end $$;
revoke all on function public.platform_admin_reveal_member(uuid,text,text,boolean) from public, anon, service_role;
grant execute on function public.platform_admin_reveal_member(uuid,text,text,boolean) to authenticated;

-- Operator CLI (scripts/recover-member-account.mjs) with the service-role key.
-- p_apply=false only confirms that the target is a customer member; p_apply=true
-- is called after the authenticator factors were removed through Auth admin API.
create function public.platform_ops_account_recovery(
  p_user_id uuid,
  p_incident_reference text,
  p_factors_removed integer,
  p_password_reset_sent boolean,
  p_apply boolean
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  normalized_reference text := upper(btrim(coalesce(p_incident_reference,'')));
  member public.users;
  changed_at timestamptz := clock_timestamp();
begin
  if coalesce(auth.jwt()->>'role', '') <> 'service_role' then
    raise exception 'service_role_required' using errcode = '42501';
  end if;
  if p_user_id is null or p_apply is null or normalized_reference !~ '^[A-Z0-9][A-Z0-9._/-]{2,63}$'
     or coalesce(p_factors_removed, -1) not between 0 and 50 then
    raise exception 'invalid_account_recovery' using errcode = '22023';
  end if;
  select * into member from public.users where id = p_user_id;
  if not found then raise exception 'incident_user_not_found' using errcode = '22023'; end if;
  if not p_apply then
    return jsonb_build_object('userId', member.id, 'email', app.mask_email(member.email),
      'companyName', (select app.mask_company_name(name) from public.companies where id = member.company_id));
  end if;
  insert into app.session_access_cutoffs(user_id, blocked_at) values (member.id, changed_at);
  perform app.security_log('platform.member_mfa_reset', member.id, member.company_id, jsonb_build_object(
    'incidentReference', normalized_reference, 'factorsRemoved', p_factors_removed,
    'passwordResetSent', coalesce(p_password_reset_sent, false), 'via', 'ops-cli'));
  return jsonb_build_object('userId', member.id, 'sessionsCutAt', changed_at);
end $$;
revoke all on function public.platform_ops_account_recovery(uuid,text,integer,boolean,boolean) from public, anon, authenticated;
grant execute on function public.platform_ops_account_recovery(uuid,text,integer,boolean,boolean) to service_role;

drop index app.security_events_platform_changes;
create index security_events_platform_changes on app.security_events(id desc)
where action in (
  'platform.company_access_suspended','platform.company_access_restored',
  'platform.customer_user_suspended','platform.customer_user_restored',
  'platform.customer_sessions_blocked','platform.admin_access_changed',
  'platform.incident_target_read','platform.notice_published','platform.notice_cleared',
  'platform.lockdown_placed','platform.lockdown_released',
  'platform.member_revealed','platform.member_mfa_reset'
);

create or replace function app.platform_usage_snapshot() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  today date := (clock_timestamp() at time zone 'Asia/Seoul')::date;
  first_day date := today - 29;
  first_instant timestamptz := (today - 29)::timestamp at time zone 'Asia/Seoul';
  totals jsonb;
  activity jsonb;
  daily jsonb;
  pages jsonb;
  verification jsonb;
  actions jsonb;
begin
  select jsonb_build_object(
    'companies', count(*)::integer,
    'supplierCompanies', (count(*) filter (where c.company_type::text = 'supplier'))::integer,
    'buyerCompanies', (count(*) filter (where c.company_type::text = 'buyer'))::integer,
    'verifiedCompanies', (count(*) filter (where c.business_verified_at is not null))::integer,
    'users', (select count(*)::integer from public.users u join public.companies uc on uc.id = u.company_id
      where uc.company_type::text in ('supplier','buyer')),
    'activeAccounts', (select count(*)::integer from public.users u join public.companies uc on uc.id = u.company_id
      where uc.company_type::text in ('supplier','buyer') and u.is_active),
    'pendingInvitations', (select count(*)::integer from public.user_invitations i
      where i.accepted_at is null and i.revoked_at is null and i.expires_at > clock_timestamp()),
    'transactions', (select count(*)::integer from app.ledger_events e where e.reason_code = 'initial')
  ) into totals
  from public.companies c
  where c.company_type::text in ('supplier','buyer');

  select jsonb_build_object(
    'today', (count(distinct a.user_id) filter (where a.day = today))::integer,
    'last7Days', (count(distinct a.user_id) filter (where a.day > today - 7))::integer,
    'last30Days', count(distinct a.user_id)::integer,
    'supplierLast7Days', (count(distinct a.user_id) filter (where a.day > today - 7 and c.company_type::text = 'supplier'))::integer,
    'buyerLast7Days', (count(distinct a.user_id) filter (where a.day > today - 7 and c.company_type::text = 'buyer'))::integer
  ) into activity
  from app.user_activity_days a
  left join public.users u on u.id = a.user_id
  left join public.companies c on c.id = u.company_id
  where a.day >= first_day;

  with days as (
    select generate_series(first_day::timestamp, today::timestamp, interval '1 day')::date as day
  ), traffic as (
    select t.day, sum(t.page_views)::integer as views from app.site_traffic_days t
    where t.day >= first_day group by t.day
  ), active as (
    select a.day, count(*)::integer as users, sum(a.sessions)::integer as sessions
    from app.user_activity_days a where a.day >= first_day group by a.day
  ), new_users as (
    select (u.created_at at time zone 'Asia/Seoul')::date as day, count(*)::integer as n
    from public.users u where u.created_at >= first_instant group by 1
  ), new_companies as (
    select (c.created_at at time zone 'Asia/Seoul')::date as day, count(*)::integer as n
    from public.companies c
    where c.created_at >= first_instant and c.company_type::text in ('supplier','buyer') group by 1
  ), records as (
    select (e.created_at at time zone 'Asia/Seoul')::date as day, count(*)::integer as n
    from app.ledger_events e where e.created_at >= first_instant and e.reason_code = 'initial' group by 1
  )
  select jsonb_agg(jsonb_build_object(
    'day', d.day,
    'pageViews', coalesce(t.views, 0),
    'visitors', coalesce(v.visitors, 0),
    'activeUsers', coalesce(a.users, 0),
    'signedInVisits', coalesce(a.sessions, 0),
    'newUsers', coalesce(nu.n, 0),
    'newCompanies', coalesce(nc.n, 0),
    'transactions', coalesce(r.n, 0)
  ) order by d.day) into daily
  from days d
  left join traffic t on t.day = d.day
  left join app.site_visit_totals v on v.day = d.day
  left join active a on a.day = d.day
  left join new_users nu on nu.day = d.day
  left join new_companies nc on nc.day = d.day
  left join records r on r.day = d.day;

  select jsonb_build_object(
    'home', coalesce(sum(t.page_views) filter (where t.page_group = 'home'), 0)::integer,
    'auth', coalesce(sum(t.page_views) filter (where t.page_group = 'auth'), 0)::integer,
    'legal', coalesce(sum(t.page_views) filter (where t.page_group = 'legal'), 0)::integer,
    'workspace', coalesce(sum(t.page_views) filter (where t.page_group = 'workspace'), 0)::integer
  ) into pages
  from app.site_traffic_days t where t.day > today - 7;

  select jsonb_build_object(
    'matched', (count(*) filter (where b.outcome::text = 'matched'))::integer,
    'mismatched', (count(*) filter (where b.outcome::text = 'mismatched'))::integer,
    'apiError', (count(*) filter (where b.outcome::text = 'api_error'))::integer
  ) into verification
  from public.business_verification_attempts b
  where b.attempted_at > clock_timestamp() - interval '7 days';

  select coalesce(jsonb_agg(recent.item order by recent.id desc), '[]'::jsonb) into actions
  from (
    select e.id, jsonb_build_object(
      'action', e.action,
      'occurredAt', e.occurred_at,
      'actorName', coalesce(pa.display_name, case when e.action = 'platform.member_mfa_reset' then '운영 CLI' else '이전 운영자' end),
      'reasonCode', e.metadata->>'reasonCode',
      'incidentReference', e.metadata->>'incidentReference',
      'active', case when e.action = 'platform.admin_access_changed' then (e.metadata->>'active')::boolean end
    ) as item
    from app.security_events e
    left join app.platform_admins pa on pa.user_id = e.actor_id
    where e.action in (
      'platform.company_access_suspended','platform.company_access_restored',
      'platform.customer_user_suspended','platform.customer_user_restored',
      'platform.customer_sessions_blocked','platform.admin_access_changed',
      'platform.incident_target_read','platform.notice_published','platform.notice_cleared',
      'platform.lockdown_placed','platform.lockdown_released',
      'platform.member_revealed','platform.member_mfa_reset'
    )
    order by e.id desc
    limit 12
  ) recent;

  return jsonb_build_object(
    'generatedAt', clock_timestamp(),
    'today', today,
    'totals', totals,
    'activity', activity,
    'daily', coalesce(daily, '[]'::jsonb),
    'pageViews7d', pages,
    'businessVerification7d', verification,
    'recentAdminActions', actions,
    'notice', public.platform_notice()
  );
end $$;

comment on function public.platform_admin_member_directory(text,text,integer) is 'Masked support directory: 25 members per page, filters only, every page read audited.';
comment on function public.platform_admin_reveal_member(uuid,text,text,boolean) is 'One member at a time with a reason and ticket; audited, rate-limited and capped at 50 per operator per 24 hours.';
comment on function public.platform_ops_account_recovery(uuid,text,integer,boolean,boolean) is 'Service-role only: records an operator-CLI authenticator reset and cuts the member''s sessions.';
commit;
