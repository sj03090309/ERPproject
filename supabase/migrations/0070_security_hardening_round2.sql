-- =============================================================================
-- 0070. 보안 심사 2차 보완
-- =============================================================================
-- 1) 운영자 정지는 고객 관리자가 되돌릴 수 없게 한다. 두 정지가 같은 public.users.is_active 를 쓰던 것을
--    platform_suspended_at 으로 구분한다(기존 정지 행은 알 수 없으니 건드리지 않는다).
-- 2) 사고 전체 중단을 해제할 때도 모든 구성원에게 접근 차단 시각을 남겨, 중단 중 만들어진 세션이 되살아나지 않게 한다.
-- 3) invite_user / revoke_invitation 은 PostgREST 직접 호출이라 입력·횟수 제한이 없었다. 호출 권한은 그대로 두고
--    함수 안에서 user_agent 길이, 회사별 24시간 초대 수, 같은 주소 재초대 간격을 제한한다.
-- 4) 사업자 진위확인이 끝나지 않은 공급자 회사는 장부에 거래를 기록할 수 없다.
-- 5) 권한 정리(뷰·시퀀스·TRIGGER/REFERENCES·기본 권한)와 notification_delivery_enabled 의 회사 확인.
-- 6) 거래 목록 CSV 내려받기 기록('deliveries.exported')도 state/history 와 같은 호출 상한을 거친다.
-- 7) 회사 이름 길이 제한.
--
-- 덮어쓰는 함수의 바탕 본문:
--   app.current_company_id()                  0059
--   secure_workspace                          0064 (본문 그대로 + 4·6 + 1 의 member_access 검사)
--   platform_admin_set_customer_user_active   0060
--   platform_admin_set_lockdown               0066
--   invite_user                               0031(0044 에서 security definer 로 전환)
--   revoke_invitation                         0044
--   notification_delivery_enabled             0037
-- secure_workspace_legacy 는 다시 쓰지 않는다.
--
-- 테스트 전용 supabase/test-only/enable_mfa_bypass.sql 은 current_company_id() 를 자체 본문으로 다시 만든다.
-- 그 파일을 테스트 프로젝트에 다시 적용하면 아래 platform_suspended_at 검사가 빠지므로 같은 줄을 넣어야 한다.
begin;

-- 1. 운영자 정지 표시 ---------------------------------------------------------
alter table public.users add column platform_suspended_at timestamptz;
-- 운영자 정지 중에는 항상 비활성이다. 고객 관리자 경로나 직접 UPDATE 가 is_active 만 켜는 것을 DB 가 막는다.
alter table public.users add constraint users_platform_suspension_inactive
  check (platform_suspended_at is null or not is_active);
comment on column public.users.platform_suspended_at is
  '운영자(사고 대응)가 정지한 시각. 값이 있으면 고객 관리자는 되살릴 수 없고 운영자 복구 RPC 만 비운다.';

create or replace function app.current_company_id() returns uuid
language sql stable security definer set search_path='' as $$
  select member.company_id from public.users member
  where member.id=auth.uid() and member.is_active
    and member.platform_suspended_at is null
    and coalesce(auth.jwt()->>'aal','')='aal2'
    and not app.company_security_hold_active(member.company_id)
    and app.session_access_allowed()
$$;

-- 0060 본문. 정지 때 platform_suspended_at 을 세팅하고 복구 때 비운다.
-- 고객 관리자가 먼저 정지해 둔 구성원도 운영자가 정지로 "승격"할 수 있게, 이미 비활성이지만 운영자 표시가 없는
-- 정지 요청은 상태 변화 없음으로 막지 않는다(그렇지 않으면 관리자가 그 구성원을 다시 켤 수 있다).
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
  if member.is_active=p_active and (p_active or member.platform_suspended_at is not null) then
    raise exception 'incident_state_unchanged' using errcode='22023';
  end if;

  update public.users
    set is_active=p_active,
        platform_suspended_at=case when p_active then null else changed_at end
    where id=member.id;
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

-- 2. 전체 중단 해제 때에도 접근 차단 시각을 남긴다 ----------------------------
-- 0066 본문. 해제 분기에서 모든 구성원에게 cutoff 를 넣는다(활성화 분기와 같은 방식).
-- 해제 뒤에는 모든 구성원이 한 번 다시 로그인해야 한다.
create or replace function public.platform_admin_set_lockdown(
  p_active boolean,
  p_reason_code text,
  p_incident_reference text,
  p_notice text,
  p_revoke_sessions boolean,
  p_confirmed boolean
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid := app.require_platform_admin();
  normalized_reference text := upper(btrim(coalesce(p_incident_reference,'')));
  message text := btrim(regexp_replace(coalesce(p_notice,''), '\s+', ' ', 'g'));
  revoke_sessions boolean := p_active is true and p_revoke_sessions is true;
  published app.platform_notices;
  changed_at timestamptz := clock_timestamp();
  cut_off integer := 0;
begin
  if p_active is null or p_confirmed is not true or p_reason_code is null
     or normalized_reference !~ '^[A-Z0-9][A-Z0-9._/-]{2,63}$'
     or (p_active and (
       p_reason_code not in ('suspected_account_takeover','suspected_data_exposure','malicious_activity','customer_request')
       or char_length(message) not between 5 and 200 or message ~ '[[:cntrl:]]'
     ))
     or (not p_active and p_reason_code not in ('threat_contained','identity_verified','false_positive','customer_request')) then
    raise exception 'invalid_lockdown_change' using errcode = '22023';
  end if;
  if not app.platform_admin_rate_allowed(actor,'platform_incident_change',12,null) then
    return jsonb_build_object('error','RATE_LIMITED');
  end if;

  perform pg_advisory_xact_lock(7066001);
  if app.platform_lockdown_active() = p_active then
    raise exception 'incident_state_unchanged' using errcode = '22023';
  end if;

  if p_active then
    -- Customers see why they are stopped: the stop always carries a notice.
    perform pg_advisory_xact_lock(7065002);
    update app.platform_notices set cleared_at=changed_at, cleared_by=actor where cleared_at is null;
    insert into app.platform_notices(message,tone,created_by) values(message,'warning',actor)
    returning * into published;
    if revoke_sessions then
      insert into app.session_access_cutoffs(user_id,blocked_at) select id,changed_at from public.users;
      get diagnostics cut_off = row_count;
    end if;
  else
    -- Close the stop's own notice if nobody replaced it in the meantime.
    perform pg_advisory_xact_lock(7065002);
    update app.platform_notices notice set cleared_at=changed_at, cleared_by=actor
    where notice.cleared_at is null and notice.id = (
      select event.notice_id from app.platform_lockdown_events event
      where event.action='placed' order by event.id desc limit 1
    );
    -- 중단 중 만들어진 세션이 해제와 함께 되살아나지 않게 한다.
    insert into app.session_access_cutoffs(user_id,blocked_at) select id,changed_at from public.users;
    get diagnostics cut_off = row_count;
  end if;

  insert into app.platform_lockdown_events(action,reason_code,incident_reference,sessions_revoked,notice_id,actor_id,occurred_at)
  values(case when p_active then 'placed' else 'released' end,p_reason_code,normalized_reference,revoke_sessions,published.id,actor,changed_at);

  perform app.security_log(
    case when p_active then 'platform.lockdown_placed' else 'platform.lockdown_released' end,null,null,
    jsonb_build_object('reasonCode',p_reason_code,'incidentReference',normalized_reference,
      'sessionsRevoked',revoke_sessions,'accountsCutOff',cut_off)
  );
  if p_active then
    perform app.security_log('platform.notice_published',null,null,jsonb_build_object(
      'noticeId',published.id,'tone','warning','endsAt',null,'message',published.message));
  end if;
  return jsonb_build_object('active',p_active,'changedAt',changed_at,'reasonCode',p_reason_code,
    'incidentReference',normalized_reference,'sessionsRevoked',revoke_sessions);
end $$;

-- 3. 초대: 입력 길이와 횟수 제한 ----------------------------------------------
-- 호출 권한(authenticated)은 웹 서버 액션이 그대로 쓰므로 바꾸지 않는다.
-- 한도: 회사당 24시간 50건, 취소된 같은 주소는 10분 뒤에만 다시 초대. 이미 대기 중인 초대는 전과 같이
-- 유니크 인덱스(23505)가 막는다. 한도 초과는 53400(RATE_LIMITED 로 변환된다).
create or replace function public.invite_user(
  p_email text,
  p_role public.user_role default 'staff',
  p_ip_address inet default null,
  p_user_agent text default null
) returns public.user_invitations
language plpgsql security definer set search_path='' as $$
declare
  v_company_id uuid := app.current_company_id();
  v_invitation public.user_invitations;
  v_email text := lower(btrim(coalesce(p_email, '')));
begin
  if v_company_id is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  if not app.is_admin() then
    raise exception 'admin_required: 직원 초대는 관리자만 할 수 있습니다' using errcode = '42501';
  end if;

  if char_length(v_email) > 254 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'invalid_email: 이메일 형식이 올바르지 않습니다' using errcode = '22023';
  end if;

  -- 같은 회사의 동시 호출이 한도를 함께 넘지 못하게 직렬화한다.
  perform pg_advisory_xact_lock(hashtextextended(v_company_id::text, 70031));
  if (select count(*) from public.user_invitations i
        where i.company_id = v_company_id and i.created_at > clock_timestamp() - interval '24 hours') >= 50 then
    raise exception 'invite_rate_limited: 하루에 보낼 수 있는 초대 수를 넘었습니다' using errcode = '53400';
  end if;
  if exists (select 1 from public.user_invitations i
        where i.company_id = v_company_id and lower(i.email) = v_email
          and i.created_at > clock_timestamp() - interval '10 minutes'
          and (i.accepted_at is not null or i.revoked_at is not null)) then
    raise exception 'invite_rate_limited: 같은 주소로는 잠시 뒤에 다시 초대할 수 있습니다' using errcode = '53400';
  end if;

  insert into public.user_invitations (company_id, email, role, invited_by)
  values (v_company_id, v_email, p_role, auth.uid())
  returning * into v_invitation;

  perform app.write_audit_log(
    'user.invited',
    'user_invitations',
    v_invitation.id::text,
    null,
    jsonb_build_object('email', v_email, 'role', p_role),
    p_ip_address,
    left(p_user_agent, 256)
  );

  return v_invitation;
end $$;

create or replace function public.revoke_invitation(
  p_invitation_id uuid,p_ip_address inet default null,p_user_agent text default null
) returns public.user_invitations
language plpgsql security definer set search_path='' as $$
declare c uuid:=app.current_company_id(); result public.user_invitations;
begin
  if c is null or not app.is_admin() then
    raise exception 'admin_required' using errcode='42501';
  end if;
  update public.user_invitations set revoked_at=clock_timestamp()
    where id=p_invitation_id and company_id=c and accepted_at is null and revoked_at is null
    returning * into result;
  if not found then raise exception 'invitation_not_found' using errcode='42501'; end if;
  perform app.write_audit_log('user.invitation_revoked','user_invitations',result.id::text,
    c,'{}'::jsonb,p_ip_address,left(p_user_agent, 256));
  return result;
end $$;

-- 4·6·1. 바깥 진입 함수 -------------------------------------------------------
-- 0064 본문에 세 가지만 더한다.
--  * deliveries.exported: history/state 와 같은 분당 120회 카운터를 거친다.
--  * member_access: 운영자가 정지한 구성원을 켜는 요청은 막는다(행을 잠근 채 확인해 동시 정지와도 겹치지 않는다).
--  * record: 공급자 회사의 사업자 진위확인이 끝나지 않았으면 기록하지 않는다.
-- 거부는 legacy 와 같이 request.denied 를 남기고 FORBIDDEN 값을 돌려준다.
create or replace function public.secure_workspace(p_operation text,p_payload jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare c uuid; actor uuid; n integer; w timestamptz; result jsonb; cursor_at timestamptz; cursor_id uuid;
  target_suspended boolean;
begin
  if p_operation in ('grant','revoke','read_grant','export_grant') or exists(
    select 1 from public.users u join public.companies c on c.id=u.company_id
      where u.id=auth.uid() and c.company_type='financial_institution'
  ) then return jsonb_build_object('error','FEATURE_RETIRED'); end if;
  if p_operation='client_event' and p_payload->>'action'='deliveries.exported' then
    perform app.check_payload(p_payload,array['action']);
    c:=app.require_active_session(); actor:=auth.uid();
    perform pg_advisory_xact_lock(hashtextextended(actor::text,70444));
    c:=app.require_active_session(); w:=date_trunc('minute',clock_timestamp());
    insert into app.rate_windows values(actor,'workspace',w,1)
      on conflict(actor_id,bucket,window_start) do update set count=app.rate_windows.count+1 returning count into n;
    if n>120 then
      if n=121 then perform app.security_log('request.rate_limited',null,c); end if;
      return jsonb_build_object('error','RATE_LIMITED');
    end if;
    perform app.security_log('client.reported',null,c,jsonb_build_object('action','deliveries.exported','attestation','client_reported'));
    return jsonb_build_object('ok',true);
  end if;
  if p_operation='history' then
    perform app.check_payload(p_payload,array['beforeAt','beforeId']);
    if jsonb_typeof(p_payload->'beforeAt') is distinct from 'string' or jsonb_typeof(p_payload->'beforeId') is distinct from 'string' then
      raise exception 'invalid_payload' using errcode='22023';
    end if;
    begin
      cursor_at:=(p_payload->>'beforeAt')::timestamptz; cursor_id:=(p_payload->>'beforeId')::uuid;
    exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
      raise exception 'invalid_payload' using errcode='22023';
    end;
    c:=app.require_active_session(); actor:=auth.uid();
    perform pg_advisory_xact_lock(hashtextextended(actor::text,70444));
    c:=app.require_active_session(); w:=date_trunc('minute',clock_timestamp());
    insert into app.rate_windows values(actor,'workspace',w,1)
      on conflict(actor_id,bucket,window_start) do update set count=app.rate_windows.count+1 returning count into n;
    if n>120 then
      if n=121 then perform app.security_log('request.rate_limited',null,c); end if;
      return jsonb_build_object('error','RATE_LIMITED');
    end if;
    with page as materialized (
      select * from app.ledger_events where (supplier_id=c or buyer_id=c) and (created_at,id)<(cursor_at,cursor_id)
        order by created_at desc,id desc limit 501
    ), visible as materialized (
      select * from page order by created_at desc,id desc limit 500
    ) select jsonb_build_object(
      'events',coalesce((select jsonb_agg(to_jsonb(e)||jsonb_build_object('amount',e.amount::text)
        order by e.created_at desc,e.id desc) from visible e),'[]'::jsonb),
      'decisions',coalesce((select jsonb_agg(d order by d.decided_at,d.event_id)
        from app.ledger_decisions d join visible e on e.id=d.event_id),'[]'::jsonb),
      'truncated',(select count(*)>500 from page)
    ) into result;
    perform app.security_log('workspace.read',null,c,jsonb_build_object('page','history'));
    return result;
  end if;
  if p_operation is distinct from 'state' then
    if p_operation='member_access' then
      c:=app.require_active_session();
      perform 1 from public.companies where id=c for update;
      -- Another administrator may have removed this actor while it waited.
      c:=app.require_active_session();
      if not app.is_admin() then raise exception 'admin_required' using errcode='42501'; end if;
      if p_payload->'active'='true'::jsonb then
        select m.platform_suspended_at is not null into target_suspended
          from public.users m where m.id::text=p_payload->>'userId' and m.company_id=c for update;
        if coalesce(target_suspended,false) then
          perform app.security_log('request.denied',null,c,jsonb_build_object('operation','member_access','sqlstate','42501'));
          return jsonb_build_object('error','FORBIDDEN');
        end if;
      end if;
    elsif p_operation='record' then
      c:=app.require_active_session();
      if not exists(select 1 from public.companies where id=c and business_verified_at is not null) then
        perform app.security_log('request.denied',null,c,jsonb_build_object('operation','record','sqlstate','42501'));
        return jsonb_build_object('error','FORBIDDEN');
      end if;
    end if;
    return public.secure_workspace_legacy(p_operation,p_payload);
  end if;
  c:=app.require_active_session(); actor:=auth.uid();
  if p_payload is distinct from '{}'::jsonb then
    raise exception 'invalid_payload' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text,70444));
  c:=app.require_active_session(); w:=date_trunc('minute',clock_timestamp());
  insert into app.rate_windows values(actor,'workspace',w,1)
    on conflict(actor_id,bucket,window_start) do update set count=app.rate_windows.count+1 returning count into n;
  if n>120 then
    if n=121 then perform app.security_log('request.rate_limited',null,c); end if;
    return jsonb_build_object('error','RATE_LIMITED');
  end if;
  delete from app.rate_windows where actor_id=actor and window_start<w-interval '1 day';
  with recent as materialized (
    select * from app.ledger_events where supplier_id=c or buyer_id=c
      order by created_at desc,id desc limit 1001
  ), visible as materialized (
    select * from recent order by created_at desc,id desc limit 1000
  ) select jsonb_build_object(
    'events',coalesce((select jsonb_agg(to_jsonb(e)||jsonb_build_object('amount',e.amount::text)
      order by e.created_at desc,e.id desc) from visible e),'[]'::jsonb),
    'decisions',coalesce((select jsonb_agg(d order by d.decided_at,d.event_id)
      from app.ledger_decisions d join visible e on e.id=d.event_id),'[]'::jsonb),
    'truncated',(select count(*)>1000 from recent)
  ) into result;
  perform app.security_log('workspace.read',null,c);
  return result;
end $$;

-- 5. 권한 정리 ----------------------------------------------------------------
-- 뷰: 쓰는 화면이 없고(types 에만 있음) 모든 접근은 secure_workspace 를 거친다.
revoke all on public.unconfirmed_deliveries from public, anon, authenticated, service_role;
-- 시퀀스: 직접 INSERT 경로가 없다(0044 가 막았고 나머지는 security definer 함수가 쓴다).
revoke all on all sequences in schema public from public, anon, authenticated, service_role;
-- TRIGGER/REFERENCES 는 데이터를 읽는 권한은 아니지만 클라이언트 역할이 가질 이유가 없다.
revoke trigger, references on all tables in schema public from anon, authenticated, service_role;

-- 로그인했지만 회사가 없는(비활성·정지·미가입) 사용자에게는 설정 여부도 알려 주지 않는다.
-- auth.uid() 가 없는 호출(DB 직접 점검·운영 스크립트)은 전과 같이 설정 여부만 돌려준다.
create or replace function public.notification_delivery_enabled()
returns boolean
language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is not null and app.current_company_id() is null then
    return false;
  end if;
  return app.notification_config() is not null;
end $$;

-- 앞으로 만드는 함수는 기본으로 아무에게도 열리지 않는다. 필요한 롤에는 각 마이그레이션이 직접 grant 한다.
-- 롤이 없는 환경(postgres 가 아닌 소유자)에서는 건너뛴다.
do $$ begin
  if exists (select 1 from pg_roles where rolname='postgres') then
    alter default privileges for role postgres revoke execute on functions from public;
    alter default privileges for role postgres in schema public, app
      revoke execute on functions from anon, authenticated, service_role;
  end if;
end $$;

-- 7. 회사 이름 길이 ------------------------------------------------------------
-- 이미 200자를 넘는 이름이 있으면 NOT VALID 로 추가해 새 값부터만 막는다.
do $$ begin
  if exists (select 1 from public.companies where char_length(name) > 200) then
    alter table public.companies add constraint companies_name_length check (char_length(name) <= 200) not valid;
  else
    alter table public.companies add constraint companies_name_length check (char_length(name) <= 200);
  end if;
end $$;

commit;
