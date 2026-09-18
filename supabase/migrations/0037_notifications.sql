-- =============================================================================
-- 0037. 알림 메일 — 수신자 주소를 앱에 노출하지 않는 발송 계층
-- =============================================================================
-- 문제
--   초대·납품 확인 요청·열람 요청은 상대 기업이 화면에 들어와야만 알 수 있다.
--   메일로 알려야 하는데, "상대 기업 관리자에게 보낸다"를 하려면 그쪽 이메일이 필요하다.
--   그런데 users 는 RLS 로 자사 테넌트만 보이고, 그걸 풀어 주는 조회 RPC 를 열면
--   아무 사업자등록번호로 거래처를 만들고 출고를 찍은 뒤 그 회사 관리자 메일을
--   긁어가는 수집 경로가 생긴다.
--
-- 해결
--   수신자 결정과 발송을 DB 안에서 끝낸다. 애플리케이션은 이메일 주소를 보지 않는다.
--     - 발송 설정(API 키·발신 주소)은 Supabase Vault 에 둔다.
--     - 발송은 pg_net 으로 DB 가 직접 나간다.
--     - notification_outbox 에는 RLS 정책이 하나도 없고 앱 롤 권한을 모두 회수한다.
--       즉 테넌트는 자기 것이든 남의 것이든 수신자 주소를 읽을 수 없다.
--
--   부수 효과로 설정이 단순해진다. Next.js 환경변수를 건드릴 필요 없이
--   Vault 에 값 하나만 넣으면 그 순간부터 메일이 나간다. 없으면 조용히 건너뛴다.
--
-- 왜 트리거인가
--   기존 RPC(invite_user / record_outbound_transaction / request_data_access …)를
--   다시 쓰지 않는다. create or replace 는 함수 전체를 덮어쓰므로, 앞선 마이그레이션이
--   넣어 둔 검사를 놓치기 쉽다(0035 에서 실제로 그런 회귀를 냈다).
--   AFTER 트리거로 붙이면 기존 함수를 건드리지 않고, 어떤 경로로 행이 생기든 동작한다.
--
-- pg_net 권한에 대한 사실 기록
--   pg_net 을 켜면 net.http_post 에 PUBLIC EXECUTE 가 붙는다(Supabase 기본값).
--   이 함수들은 supabase_admin 소유라 postgres 권한으로는 PUBLIC 그랜트를 회수할 수 없다.
--   다만 net 스키마는 PostgREST 노출 스키마(public)가 아니므로 REST API 로 호출할 수 없다
--   (확인: POST /rest/v1/rpc/http_post → 404 PGRST202).
--   아래 REVOKE 는 anon/authenticated 에 개별 그랜트가 생기는 경우를 막는 방어선이다.
-- =============================================================================

create extension if not exists pg_net with schema extensions;

revoke all on all functions in schema net from anon, authenticated;
revoke all on all tables in schema net from anon, authenticated;

-- 1) 종류와 상태 --------------------------------------------------------------
create type public.notification_kind as enum (
  'user.invited',
  'delivery.confirmation_requested',
  'partner.verification_requested',
  'access.requested'
);

create type public.notification_status as enum (
  'pending',   -- 발송 요청을 넣었고 응답을 기다린다
  'sent',      -- 2xx 응답
  'failed',    -- 4xx/5xx/타임아웃
  'skipped'    -- 발송 설정이 없어 보내지 않았다 (오류가 아니다)
);

-- 2) 아웃박스 ------------------------------------------------------------------
-- RLS 정책을 하나도 두지 않는다. 앱 롤은 이 테이블을 읽을 수 없다.
create table public.notification_outbox (
  id bigint generated always as identity primary key,
  kind public.notification_kind not null,
  to_email text not null,
  subject text not null,
  body_text text not null,
  -- 어느 기업에 대한 알림인지(수신 기업). 분쟁 시 추적용이며 주소는 여기 없다.
  target_company_id uuid references public.companies (id) on delete set null,
  -- 같은 사건으로 메일이 쏟아지지 않게 하는 키 (예: 납품 확인 요청 1시간 1통)
  dedupe_key text,
  status public.notification_status not null default 'pending',
  net_request_id bigint,
  error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,

  constraint notification_outbox_email_format
    check (to_email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$')
);

create index notification_outbox_status_idx
  on public.notification_outbox (status, created_at);
create index notification_outbox_dedupe_idx
  on public.notification_outbox (dedupe_key, created_at desc)
  where dedupe_key is not null;

comment on table public.notification_outbox is
  '알림 발송 기록. 수신자 주소가 들어 있으므로 앱 롤에는 어떤 권한도 주지 않는다.';

alter table public.notification_outbox enable row level security;
-- 정책 없음 (SELECT/INSERT/UPDATE/DELETE 전부)

revoke all on public.notification_outbox from anon, authenticated, service_role;

-- 3) 발송 설정 ----------------------------------------------------------------
-- Vault 에 secret 하나만 넣으면 된다.
--   select vault.create_secret(
--     '{"api_key":"re_xxx","from":"매출채권 증빙 플랫폼 <noreply@example.com>",
--       "base_url":"https://example.com"}',
--     'notification_config', '알림 메일 발송 설정');
-- 값이 없으면 알림은 'skipped' 로 남고 본래 작업은 그대로 성공한다.
create or replace function app.notification_config()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_raw text;
  v_cfg jsonb;
begin
  select s.decrypted_secret into v_raw
    from vault.decrypted_secrets s
   where s.name = 'notification_config'
   limit 1;

  if v_raw is null then
    return null;
  end if;

  begin
    v_cfg := v_raw::jsonb;
  exception when others then
    return null;
  end;

  -- 둘 중 하나라도 없으면 보낼 수 없다
  if coalesce(v_cfg ->> 'api_key', '') = '' or coalesce(v_cfg ->> 'from', '') = '' then
    return null;
  end if;

  return v_cfg;
end;
$$;

-- 화면에서 "알림 메일 설정됨/미설정"만 보여 주기 위한 함수. 주소도 키도 반환하지 않는다.
create or replace function public.notification_delivery_enabled()
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  return app.notification_config() is not null;
end;
$$;

-- 4) 수신자 --------------------------------------------------------------------
create or replace function app.company_admin_emails(p_company_id uuid)
returns setof text
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  return query
    select u.email
      from public.users u
     where u.company_id = p_company_id
       and u.role = 'admin';
end;
$$;

-- 기업명 등은 사용자 입력이므로 메일 본문에 넣기 전에 이스케이프한다
create or replace function app.html_escape(p_text text)
returns text
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select replace(replace(replace(replace(replace(
    coalesce(p_text, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), '"', '&quot;'), '''', '&#39;');
$$;

-- 5) 발송 ----------------------------------------------------------------------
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
  v_cfg jsonb := app.notification_config();
  v_id bigint;
  v_request_id bigint;
  v_html text;
begin
  if p_to_email is null or btrim(p_to_email) = '' then
    return null;
  end if;

  -- 같은 사건으로 메일이 쏟아지지 않게 한다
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

  -- 발송 설정이 없으면 보내지 않는다. 오류가 아니라 '건너뜀'이다 —
  -- 초대나 확인 요청 자체는 성립해야 하기 때문이다.
  if v_cfg is null then
    update public.notification_outbox
       set status = 'skipped', error = '발송 설정(notification_config)이 없습니다'
     where id = v_id;
    return v_id;
  end if;

  v_html := '<div style="font-family:system-ui,-apple-system,sans-serif;font-size:14px;line-height:1.7;color:#1a1a1a">'
         || replace(app.html_escape(p_body_text), E'\n', '<br>')
         || '</div>';

  -- pg_net 은 요청을 큐 테이블에 넣고 백그라운드로 보낸다.
  -- 따라서 이 트랜잭션이 롤백되면 메일도 나가지 않는다(초대 실패 시 오발송 방지).
  --
  -- 반대로, 발송이 실패했다고 본래 작업(출고 기록·초대 생성)까지 되돌리면 안 된다.
  -- 알림은 부가 기능이므로 여기서 예외를 가둔다.
  begin
    select net.http_post(
      url := 'https://api.resend.com/emails',
      body := jsonb_build_object(
        'from', v_cfg ->> 'from',
        'to', jsonb_build_array(btrim(p_to_email)),
        'subject', p_subject,
        'text', p_body_text,
        'html', v_html
      ),
      headers := jsonb_build_object(
        'Authorization', 'Bearer ' || (v_cfg ->> 'api_key'),
        'Content-Type', 'application/json'
      ),
      timeout_milliseconds := 8000
    ) into v_request_id;

    update public.notification_outbox
       set net_request_id = v_request_id
     where id = v_id;
  exception when others then
    update public.notification_outbox
       set status = 'failed', error = left(sqlerrm, 500)
     where id = v_id;
  end;

  return v_id;
end;
$$;

-- 6) 트리거 --------------------------------------------------------------------
-- (a) 직원 초대 — 초대한 사람이 직접 입력한 주소로 보낸다
create or replace function app.notify_user_invited()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_company text;
  v_base text := coalesce(app.notification_config() ->> 'base_url', '');
begin
  -- 알림 실패가 본래 작업을 되돌리면 안 된다. 여기서 예외를 가둔다.
  begin
    select c.name into v_company from public.companies c where c.id = new.company_id;

    perform app.enqueue_notification(
      'user.invited',
      new.email,
      format('[%s] 담당자로 초대되었습니다', v_company),
      format(
        E'%s 에서 이 주소(%s)로 담당자 초대를 보냈습니다.\n\n'
        'ㆍ권한: %s\n'
        'ㆍ초대 만료: %s\n\n'
        '초대 자체는 권한을 주지 않습니다. 이 주소로 직접 가입하셔야 하며, '
        '로그인 계정의 이메일이 초대 주소와 같을 때만 합류가 성립합니다.\n\n'
        '%s\n\n'
        '요청하신 적이 없다면 이 메일을 무시하셔도 됩니다.',
        v_company, new.email,
        case new.role when 'admin' then '관리자' else '담당자' end,
        to_char(new.expires_at at time zone 'Asia/Seoul', 'YYYY-MM-DD HH24:MI'),
        case when v_base = '' then '' else v_base || '/onboarding' end
      ),
      new.company_id
    );

    return null;
  exception when others then
    raise warning '알림 발송 실패(%): %', tg_name, sqlerrm;
  end;

  return null;
end;
$$;

create trigger user_invitations_notify
  after insert on public.user_invitations
  for each row execute function app.notify_user_invited();

-- (b) 납품 확인 요청 — 확인해 줘야 하는 기업의 관리자에게
create or replace function app.notify_delivery_confirmation_requested()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_supplier_id uuid;
  v_supplier text;
  v_email text;
  v_base text := coalesce(app.notification_config() ->> 'base_url', '');
begin
  -- 알림 실패가 본래 작업을 되돌리면 안 된다. 여기서 예외를 가둔다.
  begin
    if new.status <> 'pending' then
      return null;
    end if;

    select it.company_id into v_supplier_id
      from public.inventory_transactions it
     where it.id = new.inventory_transaction_id;

    select c.name into v_supplier from public.companies c where c.id = v_supplier_id;

    for v_email in select * from app.company_admin_emails(new.confirming_company_id) loop
      perform app.enqueue_notification(
        'delivery.confirmation_requested',
        v_email,
        format('[%s] 납품 확인 요청이 있습니다', v_supplier),
        format(
          E'%s 이(가) 귀사에 납품한 내역에 대해 확인을 요청했습니다.\n\n'
          '확인해 주시면 그 납품 기록은 상대방이 확인한 기록이 되어, '
          '협력사가 금융기관 심사에 증빙으로 사용할 수 있습니다. '
          '확인 이후에는 그 기록을 누구도 수정할 수 없습니다.\n\n'
          '내용이 사실과 다르면 이의제기를 선택해 주세요.\n\n'
          '%s',
          v_supplier,
          case when v_base = '' then '납품 확인 화면에서 처리할 수 있습니다.'
               else v_base || '/deliveries' end
        ),
        new.confirming_company_id,
        -- 납품 건마다 메일이 나가면 스팸이 된다. 같은 공급사 건은 1시간에 한 통.
        'delivery:' || new.confirming_company_id::text || ':' || coalesce(v_supplier_id::text, '-'),
        interval '1 hour'
      );
    end loop;

    return null;
  exception when others then
    raise warning '알림 발송 실패(%): %', tg_name, sqlerrm;
  end;

  return null;
end;
$$;

create trigger delivery_confirmations_notify
  after insert on public.delivery_confirmations
  for each row execute function app.notify_delivery_confirmation_requested();

-- (c) 열람 요청 — 데이터 소유 기업(협력사)의 관리자에게
create or replace function app.notify_access_requested()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_requester text;
  v_email text;
  v_count integer := jsonb_array_length(new.scope -> 'transaction_ids');
  v_base text := coalesce(app.notification_config() ->> 'base_url', '');
begin
  -- 알림 실패가 본래 작업을 되돌리면 안 된다. 여기서 예외를 가둔다.
  begin
    if new.status <> 'PENDING' then
      return null;
    end if;

    select c.name into v_requester from public.companies c where c.id = new.requester_id;

    for v_email in select * from app.company_admin_emails(new.target_company_id) loop
      perform app.enqueue_notification(
        'access.requested',
        v_email,
        format('[%s] 매출채권 증빙 열람을 요청했습니다', v_requester),
        format(
          E'%s 이(가) 귀사의 납품 %s건에 대한 증빙 열람을 요청했습니다.\n\n'
          'ㆍ요청 목적: %s\n\n'
          '승인하면 지정한 기간 동안만 열립니다. 공개되는 것은 납품 사실과 채권 금액이며 '
          '수량·단가·품목 정보는 제공되지 않습니다.\n\n'
          '승인하지 않으면 아무것도 열리지 않습니다.\n\n'
          '%s',
          v_requester, v_count, new.purpose,
          case when v_base = '' then '열람 요청 화면에서 처리할 수 있습니다.'
               else v_base || '/access' end
        ),
        new.target_company_id
      );
    end loop;

    return null;
  exception when others then
    raise warning '알림 발송 실패(%): %', tg_name, sqlerrm;
  end;

  return null;
end;
$$;

create trigger access_requests_notify
  after insert on public.access_requests
  for each row execute function app.notify_access_requested();

-- (d) 거래관계 확인 요청 — 상대 기업의 관리자에게
create or replace function app.notify_partner_verification_requested()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_requester text;
  v_email text;
  v_base text := coalesce(app.notification_config() ->> 'base_url', '');
begin
  -- 알림 실패가 본래 작업을 되돌리면 안 된다. 여기서 예외를 가둔다.
  begin
    if new.partner_company_id is null
       or new.verification_status <> 'pending'
       or old.verification_status = 'pending' then
      return null;
    end if;

    select c.name into v_requester from public.companies c where c.id = new.company_id;

    for v_email in select * from app.company_admin_emails(new.partner_company_id) loop
      perform app.enqueue_notification(
        'partner.verification_requested',
        v_email,
        format('[%s] 거래관계 확인을 요청했습니다', v_requester),
        format(
          E'%s 이(가) 귀사와의 거래관계 확인을 요청했습니다.\n\n'
          '확인해 주시면 이후 그 기업의 납품 기록에 대해 귀사가 확인 주체가 됩니다.\n'
          '거래한 적이 없다면 확인하지 마세요.\n\n'
          '%s',
          v_requester,
          case when v_base = '' then '거래처 화면에서 처리할 수 있습니다.'
               else v_base || '/partners' end
        ),
        new.partner_company_id,
        'partner-verify:' || new.partner_company_id::text || ':' || new.company_id::text,
        interval '1 hour'
      );
    end loop;

    return null;
  exception when others then
    raise warning '알림 발송 실패(%): %', tg_name, sqlerrm;
  end;

  return null;
end;
$$;

create trigger partners_notify_verification
  after update on public.partners
  for each row execute function app.notify_partner_verification_requested();

-- 7) 응답 반영 ------------------------------------------------------------------
-- pg_net 은 비동기다. 응답은 net._http_response 에 들어오므로 주기적으로 대조한다.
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

  -- 응답 테이블은 보관 기간이 짧다. 오래 pending 인 건은 알 수 없음으로 정리한다.
  update public.notification_outbox
     set status = 'failed', error = '응답을 확인하지 못했습니다'
   where status = 'pending'
     and created_at < now() - interval '1 hour';

  return v_count;
end;
$$;

select cron.schedule(
  'reconcile-notifications',
  '*/5 * * * *',
  $cron$select app.reconcile_notifications();$cron$
);

-- 8) 권한 -----------------------------------------------------------------------
revoke all on function app.notification_config() from public, anon, authenticated, service_role;
revoke all on function app.company_admin_emails(uuid) from public, anon, authenticated, service_role;
revoke all on function app.enqueue_notification(
  public.notification_kind, text, text, text, uuid, text, interval
) from public, anon, authenticated, service_role;
revoke all on function app.reconcile_notifications() from public, anon, authenticated, service_role;

revoke all on function public.notification_delivery_enabled() from public, anon;
grant execute on function public.notification_delivery_enabled() to authenticated;
