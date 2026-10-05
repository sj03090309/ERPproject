-- =============================================================================
-- 0064. 1,000건보다 오래된 거래 보기와 거래 목록 CSV 내려받기 기록
-- =============================================================================
-- 0061 은 첫 화면에 최근 1,000건만 돌려준다. 그보다 오래된 거래는 거래 확인 화면에서 볼 방법이 없었다.
-- 'history' 는 화면이 가진 가장 오래된 거래(created_at, id) 앞의 거래를 한 번에 500건씩 돌려준다.
-- 'state' 와 같은 검사(현재 세션·추가 인증·접근 중지 아님)와 같은 호출 상한(분당 120회)을 쓴다.
--
-- 거래 목록 CSV 내려받기('deliveries.exported')는 0044 의 기기 보고 목록에 없어서 기록되지 않았다(2026-10-04 에서
-- 넘긴 항목). 0044 secure_workspace_legacy 전체를 다시 쓰지 않고(통째로 덮어쓰다 검사를 빠뜨린 0035 회귀를 피한다),
-- 바깥 진입 함수에서 이 행위 하나만 같은 형식(client.reported)으로 기록한다.
--
-- 나머지 본문은 0061 과 한 글자도 다르지 않다.
begin;

create or replace function public.secure_workspace(p_operation text,p_payload jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare c uuid; actor uuid; n integer; w timestamptz; result jsonb; cursor_at timestamptz; cursor_id uuid;
begin
  if p_operation in ('grant','revoke','read_grant','export_grant') or exists(
    select 1 from public.users u join public.companies c on c.id=u.company_id
      where u.id=auth.uid() and c.company_type='financial_institution'
  ) then return jsonb_build_object('error','FEATURE_RETIRED'); end if;
  if p_operation='client_event' and p_payload->>'action'='deliveries.exported' then
    perform app.check_payload(p_payload,array['action']);
    c:=app.require_active_session();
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
revoke all on function public.secure_workspace(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.secure_workspace(text,jsonb) to napum_gateway;

commit;
