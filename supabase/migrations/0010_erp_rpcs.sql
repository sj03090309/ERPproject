-- =============================================================================
-- 0010. ERP 원자적 연산 RPC
-- =============================================================================
-- supabase-js 의 개별 쿼리는 각각 별도 HTTP 요청이므로 트랜잭션으로 묶이지 않는다.
-- "원장 기록 + 확인 요청 생성 + 감사 로그"처럼 원자성이 필요한 연산은 이 RPC 로
-- 단일 DB 트랜잭션 안에서 처리한다.
--
-- 모든 RPC 는 SECURITY INVOKER 다. 즉 RLS 를 우회하지 않으며,
-- 감사 로그의 내용을 클라이언트가 임의로 지정할 수 없다(액션 단위로 고정).
-- =============================================================================

-- 1) 입고 기록 ----------------------------------------------------------------
create or replace function public.record_inbound_transaction(
  p_item_id uuid,
  p_partner_id uuid,
  p_quantity numeric,
  p_unit_price numeric,
  p_transaction_date date,
  p_lot_number text default null,
  p_warehouse text default null,
  p_statement_no text default null,
  p_purchase_order_no text default null,
  p_tax_invoice_no text default null,
  p_ip_address inet default null,
  p_user_agent text default null
)
returns public.inventory_transactions
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_company_id uuid := app.current_company_id();
  v_partner public.partners;
  v_transaction public.inventory_transactions;
begin
  if v_company_id is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  if p_quantity is null or p_quantity <= 0 then
    raise exception 'invalid_quantity: 입고 수량은 0 보다 커야 합니다' using errcode = '22023';
  end if;

  if p_unit_price is null or p_unit_price < 0 then
    raise exception 'invalid_unit_price' using errcode = '22023';
  end if;

  if p_transaction_date is null
     or p_transaction_date > (now() at time zone 'Asia/Seoul')::date then
    raise exception 'invalid_transaction_date: 미래 일자는 입력할 수 없습니다' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.items i where i.id = p_item_id and i.company_id = v_company_id
  ) then
    raise exception 'item_not_found' using errcode = '42501';
  end if;

  select * into v_partner
    from public.partners p
   where p.id = p_partner_id and p.company_id = v_company_id;

  if not found then
    raise exception 'partner_not_found' using errcode = '42501';
  end if;

  if v_partner.partner_type not in ('vendor', 'both') then
    raise exception 'partner_not_vendor: 매입처로 등록된 거래처가 아닙니다' using errcode = '23514';
  end if;

  insert into public.inventory_transactions (
    company_id, item_id, partner_id, transaction_type,
    quantity, unit_price, transaction_date,
    lot_number, warehouse, statement_no, purchase_order_no,
    tax_invoice_linked, tax_invoice_no, created_by
  )
  values (
    v_company_id, p_item_id, p_partner_id, 'inbound',
    p_quantity, p_unit_price, p_transaction_date,
    p_lot_number, p_warehouse, p_statement_no, p_purchase_order_no,
    p_tax_invoice_no is not null, p_tax_invoice_no, auth.uid()
  )
  returning * into v_transaction;

  perform app.write_audit_log(
    'inventory.inbound_recorded',
    'inventory_transactions',
    v_transaction.id::text,
    v_partner.partner_company_id,
    jsonb_build_object(
      'item_id', p_item_id,
      'partner_id', p_partner_id,
      'quantity', p_quantity,
      'transaction_date', p_transaction_date,
      'statement_no', p_statement_no
    ),
    p_ip_address,
    p_user_agent
  );

  return v_transaction;
end;
$$;

-- 2) 출고(납품) 기록 ----------------------------------------------------------
-- 재고 부족 시 거부하고, 원장 기록과 동시에 상대방 확인 요청(pending)을 생성한다.
create or replace function public.record_outbound_transaction(
  p_item_id uuid,
  p_partner_id uuid,
  p_quantity numeric,
  p_unit_price numeric,
  p_transaction_date date,
  p_lot_number text default null,
  p_warehouse text default null,
  p_statement_no text default null,
  p_purchase_order_no text default null,
  p_tax_invoice_no text default null,
  p_ip_address inet default null,
  p_user_agent text default null
)
returns public.inventory_transactions
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_company_id uuid := app.current_company_id();
  v_partner public.partners;
  v_available numeric;
  v_transaction public.inventory_transactions;
  v_confirmation_id uuid;
begin
  if v_company_id is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  if p_quantity is null or p_quantity <= 0 then
    raise exception 'invalid_quantity: 출고 수량은 0 보다 커야 합니다' using errcode = '22023';
  end if;

  if p_unit_price is null or p_unit_price < 0 then
    raise exception 'invalid_unit_price' using errcode = '22023';
  end if;

  if p_transaction_date is null
     or p_transaction_date > (now() at time zone 'Asia/Seoul')::date then
    raise exception 'invalid_transaction_date: 미래 일자는 입력할 수 없습니다' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.items i where i.id = p_item_id and i.company_id = v_company_id
  ) then
    raise exception 'item_not_found' using errcode = '42501';
  end if;

  select * into v_partner
    from public.partners p
   where p.id = p_partner_id and p.company_id = v_company_id;

  if not found then
    raise exception 'partner_not_found' using errcode = '42501';
  end if;

  if v_partner.partner_type not in ('customer', 'both') then
    raise exception 'partner_not_customer: 매출처로 등록된 거래처가 아닙니다' using errcode = '23514';
  end if;

  -- 동시 출고로 재고가 음수가 되는 경합을 막는다 (품목 단위 직렬화)
  perform pg_advisory_xact_lock(hashtextextended(v_company_id::text || ':' || p_item_id::text, 0));

  v_available := app.stock_on_hand(v_company_id, p_item_id);

  if v_available < p_quantity then
    raise exception 'insufficient_stock: 재고 부족 (가용 %, 요청 %)', v_available, p_quantity
      using errcode = '23514';
  end if;

  insert into public.inventory_transactions (
    company_id, item_id, partner_id, transaction_type,
    quantity, unit_price, transaction_date,
    lot_number, warehouse, statement_no, purchase_order_no,
    tax_invoice_linked, tax_invoice_no, created_by
  )
  values (
    v_company_id, p_item_id, p_partner_id, 'outbound',
    p_quantity, p_unit_price, p_transaction_date,
    p_lot_number, p_warehouse, p_statement_no, p_purchase_order_no,
    p_tax_invoice_no is not null, p_tax_invoice_no, auth.uid()
  )
  returning * into v_transaction;

  -- 상대가 플랫폼 가입 기업이면 즉시 확인 요청을 만든다.
  -- 미가입 거래처는 세금계산서 대조/수동 업로드 경로로 확인해야 한다.
  if v_partner.partner_company_id is not null then
    insert into public.delivery_confirmations (
      inventory_transaction_id, confirming_company_id, status, confirmation_method
    )
    values (v_transaction.id, v_partner.partner_company_id, 'pending', 'in_platform')
    returning id into v_confirmation_id;

    perform app.write_audit_log(
      'delivery.confirmation_requested',
      'delivery_confirmations',
      v_confirmation_id::text,
      v_partner.partner_company_id,
      jsonb_build_object('inventory_transaction_id', v_transaction.id),
      p_ip_address,
      p_user_agent
    );
  end if;

  perform app.write_audit_log(
    'inventory.outbound_recorded',
    'inventory_transactions',
    v_transaction.id::text,
    v_partner.partner_company_id,
    jsonb_build_object(
      'item_id', p_item_id,
      'partner_id', p_partner_id,
      'quantity', p_quantity,
      'transaction_date', p_transaction_date,
      'statement_no', p_statement_no,
      'confirmation_requested', v_confirmation_id is not null
    ),
    p_ip_address,
    p_user_agent
  );

  return v_transaction;
end;
$$;

-- 3) 납품 확인 / 이의제기 ------------------------------------------------------
create or replace function public.confirm_delivery(
  p_confirmation_id uuid,
  p_decision text,
  p_dispute_reason text default null,
  p_ip_address inet default null,
  p_user_agent text default null
)
returns public.delivery_confirmations
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_company_id uuid := app.current_company_id();
  v_confirmation public.delivery_confirmations;
  v_supplier_company_id uuid;
begin
  if v_company_id is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  if p_decision not in ('confirm', 'dispute') then
    raise exception 'invalid_decision: confirm 또는 dispute 만 허용됩니다' using errcode = '22023';
  end if;

  if p_decision = 'dispute' and coalesce(btrim(p_dispute_reason), '') = '' then
    raise exception 'dispute_reason_required: 이의제기 사유가 필요합니다' using errcode = '22023';
  end if;

  select * into v_confirmation
    from public.delivery_confirmations dc
   where dc.id = p_confirmation_id;

  if not found then
    raise exception 'confirmation_not_found' using errcode = '42501';
  end if;

  if v_confirmation.confirming_company_id <> v_company_id then
    raise exception 'tenant_mismatch: 확인 권한이 없는 요청입니다' using errcode = '42501';
  end if;

  select it.company_id into v_supplier_company_id
    from public.inventory_transactions it
   where it.id = v_confirmation.inventory_transaction_id;

  -- status = 'pending' 조건을 UPDATE 에 포함해 동시 처리 경합을 막는다
  update public.delivery_confirmations dc
     set status = case p_decision when 'confirm' then 'confirmed' else 'disputed' end::public.confirmation_status,
         dispute_reason = case p_decision when 'dispute' then btrim(p_dispute_reason) else null end
   where dc.id = p_confirmation_id
     and dc.status = 'pending'
  returning * into v_confirmation;

  if not found then
    raise exception 'confirmation_already_resolved: 이미 처리된 확인 요청입니다' using errcode = '23514';
  end if;

  perform app.write_audit_log(
    case p_decision when 'confirm' then 'delivery.confirmed' else 'delivery.disputed' end::public.audit_action,
    'delivery_confirmations',
    v_confirmation.id::text,
    v_supplier_company_id,
    jsonb_build_object(
      'inventory_transaction_id', v_confirmation.inventory_transaction_id,
      'decision', p_decision
    ),
    p_ip_address,
    p_user_agent
  );

  return v_confirmation;
end;
$$;

-- 4) 거래관계 확인 요청 (거래처 소유 테넌트 → 상대 기업) -----------------------
create or replace function public.request_partner_verification(
  p_partner_id uuid,
  p_ip_address inet default null,
  p_user_agent text default null
)
returns public.partners
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_company_id uuid := app.current_company_id();
  v_partner public.partners;
begin
  if v_company_id is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  select * into v_partner
    from public.partners p
   where p.id = p_partner_id and p.company_id = v_company_id;

  if not found then
    raise exception 'partner_not_found' using errcode = '42501';
  end if;

  if v_partner.partner_company_id is null then
    raise exception 'partner_not_on_platform: 플랫폼에 가입되지 않은 거래처입니다' using errcode = '23514';
  end if;

  if v_partner.verification_status = 'verified' then
    raise exception 'partner_already_verified' using errcode = '23514';
  end if;

  update public.partners p
     set verification_status = 'pending'
   where p.id = p_partner_id
  returning * into v_partner;

  perform app.write_audit_log(
    'partner.verification_requested',
    'partners',
    v_partner.id::text,
    v_partner.partner_company_id,
    jsonb_build_object('partner_type', v_partner.partner_type),
    p_ip_address,
    p_user_agent
  );

  return v_partner;
end;
$$;

-- 5) 거래관계 확인 응답 (상대 기업) -------------------------------------------
create or replace function public.respond_partner_verification(
  p_partner_id uuid,
  p_decision text,
  p_ip_address inet default null,
  p_user_agent text default null
)
returns public.partners
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_company_id uuid := app.current_company_id();
  v_partner public.partners;
begin
  if v_company_id is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  if p_decision not in ('confirm', 'reject') then
    raise exception 'invalid_decision: confirm 또는 reject 만 허용됩니다' using errcode = '22023';
  end if;

  select * into v_partner
    from public.partners p
   where p.id = p_partner_id and p.partner_company_id = v_company_id;

  if not found then
    raise exception 'partner_not_found' using errcode = '42501';
  end if;

  update public.partners p
     set verification_status = case p_decision when 'confirm' then 'verified' else 'unverified' end::public.verification_status
   where p.id = p_partner_id
     and p.verification_status = 'pending'
  returning * into v_partner;

  if not found then
    raise exception 'verification_not_requested: 확인 요청 상태가 아닙니다' using errcode = '23514';
  end if;

  perform app.write_audit_log(
    'partner.verification_confirmed',
    'partners',
    v_partner.id::text,
    v_partner.company_id,
    jsonb_build_object('decision', p_decision),
    p_ip_address,
    p_user_agent
  );

  return v_partner;
end;
$$;

-- 권한 ------------------------------------------------------------------------
revoke all on function public.record_inbound_transaction(uuid, uuid, numeric, numeric, date, text, text, text, text, text, inet, text) from public;
revoke all on function public.record_outbound_transaction(uuid, uuid, numeric, numeric, date, text, text, text, text, text, inet, text) from public;
revoke all on function public.confirm_delivery(uuid, text, text, inet, text) from public;
revoke all on function public.request_partner_verification(uuid, inet, text) from public;
revoke all on function public.respond_partner_verification(uuid, text, inet, text) from public;

grant execute on function public.record_inbound_transaction(uuid, uuid, numeric, numeric, date, text, text, text, text, text, inet, text) to authenticated;
grant execute on function public.record_outbound_transaction(uuid, uuid, numeric, numeric, date, text, text, text, text, text, inet, text) to authenticated;
grant execute on function public.confirm_delivery(uuid, text, text, inet, text) to authenticated;
grant execute on function public.request_partner_verification(uuid, inet, text) to authenticated;
grant execute on function public.respond_partner_verification(uuid, text, inet, text) to authenticated;
