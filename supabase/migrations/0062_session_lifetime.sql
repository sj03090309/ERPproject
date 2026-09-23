-- A refreshable JWT is not a perpetual ERP session. Every business and
-- operator authorization checks the original Auth session and server-side
-- activity, independently of client timers or browser storage.
begin;

create table app.session_activity (
  session_id uuid primary key references auth.sessions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  last_active_at timestamptz not null
);
create index session_activity_user on app.session_activity(user_id);
alter table app.session_activity enable row level security;
revoke all on app.session_activity from public, anon, authenticated, service_role;

create or replace function app.session_access_allowed() returns boolean
language plpgsql stable security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  session_key text := auth.jwt()->>'session_id';
  absolute_limit interval;
  idle_limit interval;
begin
  if actor is null or session_key is null or
     session_key !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
    return false;
  end if;
  if exists(select 1 from app.platform_admins where user_id=actor) then
    absolute_limit := interval '4 hours';
    idle_limit := interval '15 minutes';
  else
    absolute_limit := interval '8 hours';
    idle_limit := interval '30 minutes';
  end if;
  return exists (
    select 1 from auth.sessions s
    join app.session_activity a on a.session_id=s.id and a.user_id=s.user_id
    where s.id=session_key::uuid and s.user_id=actor
      and s.created_at + absolute_limit > transaction_timestamp()
      and a.last_active_at + idle_limit > transaction_timestamp()
      and not exists (
        select 1 from app.session_access_cutoffs c
        where c.user_id=actor and c.blocked_at >= s.created_at
      )
  );
exception when invalid_text_representation then return false;
end $$;
revoke all on function app.session_access_allowed() from public,anon,authenticated,service_role;

-- Called on real user activity, not on a background keepalive. Only a just-
-- issued Auth session can be registered; pre-release sessions reauthenticate.
-- Once an idle/absolute deadline passes, touching cannot revive the session.
create function public.security_session_touch() returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  session_key text := auth.jwt()->>'session_id';
  auth_session auth.sessions%rowtype;
  activity app.session_activity%rowtype;
  checked_at timestamptz := clock_timestamp();
  absolute_limit interval;
  idle_limit interval;
begin
  if actor is null or session_key is null or
     session_key !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
    return jsonb_build_object('active',false);
  end if;
  select * into auth_session from auth.sessions
    where id=session_key::uuid and user_id=actor;
  if not found then return jsonb_build_object('active',false); end if;
  if exists(select 1 from app.platform_admins where user_id=actor) then
    absolute_limit := interval '4 hours';
    idle_limit := interval '15 minutes';
  else
    absolute_limit := interval '8 hours';
    idle_limit := interval '30 minutes';
  end if;
  if auth_session.created_at + absolute_limit <= checked_at or exists(
    select 1 from app.session_access_cutoffs
    where user_id=actor and blocked_at >= auth_session.created_at
  ) then return jsonb_build_object('active',false); end if;

  select * into activity from app.session_activity where session_id=auth_session.id for update;
  if not found then
    if auth_session.created_at + interval '2 minutes' <= checked_at then
      return jsonb_build_object('active',false);
    end if;
    insert into app.session_activity(session_id,user_id,last_active_at)
      values(auth_session.id,actor,checked_at);
  else
    if activity.user_id <> actor or activity.last_active_at + idle_limit <= checked_at then
      return jsonb_build_object('active',false);
    end if;
    update app.session_activity set last_active_at=checked_at where session_id=auth_session.id;
  end if;

  return jsonb_build_object(
    'active',true,
    'serverNow',checked_at,
    'idleExpiresAt',checked_at+idle_limit,
    'absoluteExpiresAt',auth_session.created_at+absolute_limit
  );
exception when invalid_text_representation then return jsonb_build_object('active',false);
end $$;
revoke all on function public.security_session_touch() from public,anon,service_role;
grant execute on function public.security_session_touch() to authenticated;

comment on table app.session_activity is 'Server-enforced ERP activity window. Existing sessions are not silently grandfathered in.';
comment on function public.security_session_touch() is 'Registers only fresh Auth sessions and extends unexpired idle windows on real activity; never revives expired or incident-blocked sessions.';
commit;
