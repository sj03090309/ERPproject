-- =============================================================================
-- 0042. 알림 재시도 + 거래처 조회 빈도 제한
-- =============================================================================
-- (1) 알림 재시도
--   0037 은 발송이 실패하면 'failed' 로 남기고 끝났다. 초대 메일이 일시적인
--   네트워크 오류로 안 나가면 사람이 알 수 없다.
--
--   재시도는 하되, 중복 발송을 조심해야 한다. 응답을 못 본 건(타임아웃 후 응답 테이블에서
--   사라진 경우)은 실제로는 이미 나갔을 수 있다. 그래서 상태를 둘로 나눈다.
--     failed  : 제공자가 명확히 거절했거나 요청 자체가 실패했다 → 재시도 대상
--     unknown : 응답을 확인하지 못했다 → 재시도하지 않는다 (중복 발송 위험)
--
--   그리고 영구 실패(401 인증 실패, 422 잘못된 주소)는 다시 보내도 같은 결과이므로
--   응답 코드를 보고 걸러낸다.
--
-- (2) 거래처 조회 빈도 제한
--   lookup_company_by_business_number 는 완전 일치만 허용하고 상호·유형만 돌려주지만,
--   "이 번호가 플랫폼에 가입했는지"는 드러난다. 사업자등록번호는 공개 정보이고
--   체크디짓이 있어 무작위 대입의 의미는 낮지만, 명단을 들고 있으면 가입 여부를
--   훑을 수 있다. 시간당 30회로 막고 조회 자체를 감사 기록에 남긴다.
-- =============================================================================

-- 1) 재시도용 컬럼 -------------------------------------------------------------
alter table public.notification_outbox
  add column attempts integer not null default 0,
  add column last_attempt_at timestamptz,
  add column response_status integer;

comment on column public.notification_outbox.attempts is
  '발송 시도 횟수. 재시도 상한(3회)의 기준.';
comment on column public.notification_outbox.response_status is
  '제공자 HTTP 응답 코드. 영구 실패(401·403·422)는 재시도하지 않는다.';

-- 2) 발송을 한 곳으로 모은다 ---------------------------------------------------
-- 최초 발송과 재시도가 같은 경로를 쓰게 해서, 한쪽만 고쳐지는 일을 막는다.
create or replace function app.dispatch_notification(p_id bigint)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.notification_outbox;
  v_cfg jsonb := app.notification_config();
  v_html text;
  v_request_id bigint;
begin
  select * into v_row from public.notification_outbox where id = p_id;
  if not found then
    return;
  end if;

  if v_cfg is null then
    update public.notification_outbox
       set status = 'skipped', error = '발송 설정(notification_config)이 없습니다'
     where id = p_id;
    return;
  end if;

  v_html := '<div style="font-family:system-ui,-apple-system,sans-serif;font-size:14px;line-height:1.7;color:#1a1a1a">'
         || replace(app.html_escape(v_row.body_text), E'\n', '<br>')
         || '</div>';

  begin
    select net.http_post(
      url := 'https://api.resend.com/emails',
      body := jsonb_build_object(
        'from', v_cfg ->> 'from',
        'to', jsonb_build_array(v_row.to_email),
        'subject', v_row.subject,
        'text', v_row.body_text,
        'html', v_html
      ),
      headers := jsonb_build_object(
        'Authorization', 'Bearer ' || (v_cfg ->> 'api_key'),
        'Content-Type', 'application/json'
      ),
      timeout_milliseconds := 8000
    ) into v_request_id;

    update public.notification_outbox
       set net_request_id = v_request_id,
           status = 'pending',
           error = null,
           response_status = null,
           attempts = attempts + 1,
           last_attempt_at = now()
     where id = p_id;
  exception when others then
    update public.notification_outbox
       set status = 'failed',
           error = left(sqlerrm, 500),
           attempts = attempts + 1,
           last_attempt_at = now()
     where id = p_id;
  end;
end;
$$;

-- 3) 등록은 기록만 하고 발송은 위 함수에 맡긴다 --------------------------------
create or replace function app.enqueue_notification(
  p_kind public.notification_kind,
  p_to_email text,
  p_subject text,
  p_body_text text,
  p_target_company_id uuid default null,
  p_dedupe_key text default null,
  p_dedupe_window interval default null
)
returns bigint
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id bigint;
begin
  if p_to_email is null or btrim(p_to_email) = '' then
    return null;
  end if;

  if p_dedupe_key is not null and p_dedupe_window is not null then
    if exists (
      select 1 from public.notification_outbox o
       where o.dedupe_key = p_dedupe_key
         and o.to_email = btrim(p_to_email)
         and o.created_at > now() - p_dedupe_window
    ) then
      return null;
    end if;
  end if;

  insert into public.notification_outbox (
    kind, to_email, subject, body_text, target_company_id, dedupe_key, status
  )
  values (
    p_kind, btrim(p_to_email), p_subject, p_body_text,
    p_target_company_id, p_dedupe_key, 'pending'
  )
  returning id into v_id;

  perform app.dispatch_notification(v_id);

  return v_id;
end;
$$;

-- 4) 응답 반영 : 상태를 failed / unknown 으로 나눈다 ----------------------------
create or replace function app.reconcile_notifications()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_count integer;
begin
  with resolved as (
    update public.notification_outbox o
       set status = case when r.status_code between 200 and 299 then 'sent'::public.notification_status
                         else 'failed'::public.notification_status end,
           sent_at = case when r.status_code between 200 and 299 then now() else null end,
           response_status = r.status_code,
           error = case
                     when r.status_code between 200 and 299 then null
                     else left(coalesce(r.error_msg, r.content, 'HTTP ' || r.status_code::text), 500)
                   end
      from net._http_response r
     where r.id = o.net_request_id
       and o.status = 'pending'
    returning 1
  )
  select count(*)::integer into v_count from resolved;

  -- 응답 테이블의 보관 기간이 짧아 끝내 확인하지 못한 건.
  -- 이미 나갔을 수 있으므로 'failed' 가 아니라 'unknown' 이다 — 재시도하지 않는다.
  update public.notification_outbox
     set status = 'unknown', error = '발송 결과를 확인하지 못했습니다'
   where status = 'pending'
     and created_at < now() - interval '1 hour';

  return v_count;
end;
$$;

-- 5) 재시도 --------------------------------------------------------------------
create or replace function app.retry_failed_notifications()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id bigint;
  v_count integer := 0;
begin
  for v_id in
    select o.id
      from public.notification_outbox o
     where o.status = 'failed'
       and o.attempts < 3
       and o.created_at > now() - interval '24 hours'
       -- 영구 실패는 다시 보내도 같은 결과다 (인증 실패 · 잘못된 주소 · 차단)
       and coalesce(o.response_status, 0) not in (400, 401, 403, 404, 422)
       -- 백오프: 1회 실패 후 5분, 그 뒤로는 30분
       and (
         o.last_attempt_at is null
         or o.last_attempt_at < now() - (
              case when o.attempts <= 1 then interval '5 minutes' else interval '30 minutes' end
            )
       )
     order by o.id
     limit 20
  loop
    perform app.dispatch_notification(v_id);
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

select cron.schedule(
  'retry-failed-notifications',
  '*/10 * * * *',
  $cron$select app.retry_failed_notifications();$cron$
);

revoke all on function app.dispatch_notification(bigint)
  from public, anon, authenticated, service_role;
revoke all on function app.retry_failed_notifications()
  from public, anon, authenticated, service_role;

-- 6) 거래처 조회 빈도 제한 -----------------------------------------------------
create or replace function public.lookup_company_by_business_number(
  p_business_registration_number text
)
returns table (
  id uuid,
  name text,
  company_type public.company_type,
  tier smallint
)
-- 감사 기록을 남기므로 stable 이 아니다
volatile
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_brn text := regexp_replace(coalesce(p_business_registration_number, ''), '[^0-9]', '', 'g');
  v_company_id uuid := app.current_company_id();
  v_recent integer;
begin
  if v_company_id is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  if v_brn !~ '^[0-9]{10}$' then
    raise exception 'invalid_business_registration_number: 사업자등록번호 10자리를 입력해 주세요'
      using errcode = '22023';
  end if;

  select count(*) into v_recent
    from public.audit_logs a
   where a.actor_company_id = v_company_id
     and a.action = 'company.lookup'
     and a."timestamp" > now() - interval '1 hour';

  -- 명단을 들고 가입 여부를 훑는 것을 막는다
  if v_recent >= 30 then
    raise exception 'lookup_rate_limited: 거래처 조회가 너무 많습니다. 잠시 후 다시 시도해 주세요'
      using errcode = '53400';
  end if;

  -- 조회한 사실 자체를 남긴다. 제한의 근거이자, 내 기업을 누가 조회했는지는 남지 않는다는
  -- 점을 분명히 하기 위한 기록이다(조회는 행위자 쪽에만 기록된다).
  perform app.write_audit_log(
    'company.lookup', 'companies', v_brn, null,
    jsonb_build_object('business_registration_number', v_brn)
  );

  return query
  select c.id, c.name, c.company_type, c.tier
    from public.companies c
   where c.business_registration_number = v_brn
     and c.id <> v_company_id;
end;
$$;

revoke all on function public.lookup_company_by_business_number(text) from public, anon;
grant execute on function public.lookup_company_by_business_number(text) to authenticated;
