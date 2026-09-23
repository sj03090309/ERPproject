-- Purpose-limited session response. Auth passwords, MFA and business records
-- remain outside the operator boundary. No writes to managed Auth tables.
begin;

-- dbExecutor explicitly SET ROLEs before each transaction. INHERIT alone
-- does not authorize SET ROLE on PostgreSQL 16+.
do $$ begin
  if exists(select 1 from pg_roles where rolname='napum_gateway_login') then
    if exists(select 1 from pg_roles where rolname='napum_gateway_login'
      and (rolsuper or rolbypassrls or rolcreaterole or rolcreatedb)) then
      raise exception 'gateway_login_not_least_privileged';
    end if;
    grant napum_gateway to napum_gateway_login with inherit true, set true;
  end if;
end $$;

create table app.session_access_cutoffs (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete restrict,
  blocked_at timestamptz not null default clock_timestamp()
);
create index session_access_cutoffs_user on app.session_access_cutoffs(user_id,blocked_at desc);
alter table app.session_access_cutoffs enable row level security;
revoke all on app.session_access_cutoffs from public,anon,authenticated,service_role;
revoke all on sequence app.session_access_cutoffs_id_seq from public,anon,authenticated,service_role;
create trigger immutable before update or delete or truncate on app.session_access_cutoffs
  for each statement execute function app.reject_mutation();

create function app.session_access_allowed() returns boolean
language plpgsql stable security definer set search_path='' as $$
declare cutoff timestamptz; session_key text:=auth.jwt()->>'session_id';
begin
  select blocked_at into cutoff from app.session_access_cutoffs
    where user_id=auth.uid() order by blocked_at desc limit 1;
  if cutoff is null then return true; end if;
  -- Compare the original Auth session creation time, NOT token iat. Refreshing
  -- a stolen refresh token must never evade a previous incident response.
  if session_key is null or session_key !~ '^[0-9a-fA-F-]{36}$' then return false; end if;
  return exists(select 1 from auth.sessions s
    where s.id=session_key::uuid and s.user_id=auth.uid() and s.created_at>cutoff);
exception when invalid_text_representation then return false;
end $$;
revoke all on function app.session_access_allowed() from public,anon,authenticated,service_role;

create or replace function app.current_company_id() returns uuid
language sql stable security definer set search_path='' as $$
  select member.company_id from public.users member
  where member.id=auth.uid() and member.is_active
    and coalesce(auth.jwt()->>'aal','')='aal2'
    and not app.company_security_hold_active(member.company_id)
    and app.session_access_allowed()
$$;

create or replace function public.security_session() returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'provisioned',member.id is not null,
    'suspended',case when member.id is null then false
      else not member.is_active or app.company_security_hold_active(member.company_id) end,
    'sessionRevoked',not app.session_access_allowed()
  ) from (select 1) singleton left join public.users member on member.id=auth.uid()
$$;

-- Restore only restores membership; old sessions stay blocked. The same
-- rule applies when a company administrator suspends one of their own staff.
create function app.block_suspended_sessions() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_table_name='company_security_hold_events' then
    if new.action in ('placed','released') then
      insert into app.session_access_cutoffs(user_id)
        select id from public.users where company_id=new.company_id;
    end if;
  elsif old.is_active is distinct from new.is_active then
    if tg_table_name='platform_admins' then
      insert into app.session_access_cutoffs(user_id) values(new.user_id);
    else
      insert into app.session_access_cutoffs(user_id) values(new.id);
    end if;
  end if;
  return new;
end $$;
revoke all on function app.block_suspended_sessions() from public,anon,authenticated,service_role;
create trigger block_sessions_on_user_suspension after update of is_active on public.users
  for each row execute function app.block_suspended_sessions();
create trigger block_sessions_on_admin_suspension after update of is_active on app.platform_admins
  for each row execute function app.block_suspended_sessions();
create trigger block_sessions_on_company_hold after insert on app.company_security_hold_events
  for each row execute function app.block_suspended_sessions();

-- Existing holds also receive a cutoff; restoring an older incident cannot
-- reactivate credentials that predate this release.
insert into app.session_access_cutoffs(user_id)
  select id from public.users where not is_active or app.company_security_hold_active(company_id)
  union select user_id from app.platform_admins where not is_active;

create function public.platform_admin_block_user_sessions(
  p_user_id uuid,p_reason_code text,p_incident_reference text,p_confirmed boolean
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=app.require_platform_admin(); member public.users;
  reference text:=upper(btrim(coalesce(p_incident_reference,'')));
  changed_at timestamptz:=clock_timestamp();
begin
  if p_user_id is null or p_confirmed is not true or p_reason_code is null
    or p_reason_code not in ('suspected_account_takeover','suspected_data_exposure','malicious_activity','customer_request')
    or reference !~ '^[A-Z0-9][A-Z0-9._/-]{2,63}$' then
    raise exception 'invalid_incident_change' using errcode='22023';
  end if;
  if not app.platform_admin_rate_allowed(actor,'platform_incident_change',12,null) then
    return jsonb_build_object('error','RATE_LIMITED');
  end if;
  select u.* into member from public.users u join public.companies c on c.id=u.company_id
    where u.id=p_user_id and c.company_type in ('supplier','buyer') for update of u;
  if not found then raise exception 'incident_user_not_found' using errcode='22023'; end if;
  insert into app.session_access_cutoffs(user_id,blocked_at) values(member.id,changed_at);
  perform app.security_log('platform.customer_sessions_blocked',member.id,member.company_id,
    jsonb_build_object('reasonCode',p_reason_code,'incidentReference',reference));
  return jsonb_build_object('userId',member.id,'companyId',member.company_id,
    'changedAt',changed_at,'reasonCode',p_reason_code,'incidentReference',reference);
end $$;
revoke all on function public.platform_admin_block_user_sessions(uuid,text,text,boolean) from public,anon,service_role;
grant execute on function public.platform_admin_block_user_sessions(uuid,text,text,boolean) to authenticated;

create index security_events_incident on app.security_events(target_company_id,(metadata->>'incidentReference'),id desc)
  where action in ('platform.company_access_suspended','platform.company_access_restored',
    'platform.customer_user_suspended','platform.customer_user_restored','platform.customer_sessions_blocked');

create function public.platform_admin_incident_history(p_company_id uuid,p_incident_reference text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=app.require_platform_admin(); reference text:=upper(btrim(coalesce(p_incident_reference,'')));
  rows jsonb;
begin
  if p_company_id is null or reference !~ '^[A-Z0-9][A-Z0-9._/-]{2,63}$' then
    raise exception 'invalid_incident_target' using errcode='22023';
  end if;
  if not app.platform_admin_rate_allowed(actor,'platform_incident_lookup',30,p_company_id) then
    return jsonb_build_object('error','RATE_LIMITED');
  end if;
  if not exists(select 1 from public.companies where id=p_company_id and company_type in ('supplier','buyer')) then
    raise exception 'incident_target_not_found' using errcode='22023';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'action',e.action,'occurredAt',e.occurred_at,'reasonCode',e.metadata->>'reasonCode',
    'actorName',coalesce(a.display_name,'운영자'),
    'userId',case when e.action like 'platform.customer_%' then e.resource_id else null end
  ) order by e.id desc),'[]'::jsonb) into rows
  from (select id,action,occurred_at,metadata,actor_id,resource_id from app.security_events
    where target_company_id=p_company_id and metadata->>'incidentReference'=reference
      and action in ('platform.company_access_suspended','platform.company_access_restored',
        'platform.customer_user_suspended','platform.customer_user_restored','platform.customer_sessions_blocked')
    order by id desc limit 101) e
  left join app.platform_admins a on a.user_id=e.actor_id;
  perform app.security_log('platform.incident_history_read',p_company_id,p_company_id,
    jsonb_build_object('incidentReference',reference,'limit',100));
  return jsonb_build_object('entries',case when jsonb_array_length(rows)>100 then rows-100 else rows end,
    'truncated',jsonb_array_length(rows)>100);
end $$;
revoke all on function public.platform_admin_incident_history(uuid,text) from public,anon,service_role;
grant execute on function public.platform_admin_incident_history(uuid,text) to authenticated;

comment on table app.session_access_cutoffs is 'Append-only incident cutoff. New authentication is required, token refresh cannot restore access.';
comment on function public.platform_admin_block_user_sessions(uuid,text,text,boolean) is 'MFA-only exact-account ERP session block. Does not change Auth credentials or delete data.';
commit;
