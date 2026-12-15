import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { testDatabase } from './helpers/database.mjs';

// 0070 보안 보완 회귀 시험. 로컬 PGlite 에서만 돈다.
async function world() {
  const db = await testDatabase();
  const ids = { operator: randomUUID(), admin: randomUUID(), staff: randomUUID(), buyer: randomUUID(), unverified: randomUUID(),
    supplierCompany: randomUUID(), buyerCompany: randomUUID(), unverifiedCompany: randomUUID() };
  const sessions = {};
  async function as(user, { aal = 'aal2', fresh = false } = {}) {
    await db.exec('reset role');
    if (fresh || !sessions[user]) {
      await new Promise((resolve) => setTimeout(resolve, 3));
      sessions[user] = randomUUID();
      await db.query('insert into auth.sessions(id,user_id) values($1,$2)', [sessions[user], user]);
    }
    await db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: user, aal, session_id: sessions[user] })]);
    await db.exec('set role authenticated');
    await db.query('select public.security_session_touch()');
  }
  async function rpc(op, payload = {}) {
    await db.exec('reset role; set role napum_gateway');
    try { return (await db.query('select public.secure_workspace($1,$2) value', [op, JSON.stringify(payload)])).rows[0].value; }
    finally { await db.exec('reset role; set role authenticated'); }
  }
  const value = async (sql, params) => (await db.query(`${sql} value`, params)).rows[0].value;
  for (const [id, email] of [[ids.operator, 'operator'], [ids.admin, 'admin'], [ids.staff, 'staff'], [ids.buyer, 'buyer'], [ids.unverified, 'unverified']])
    await db.query('insert into auth.users(id,email,email_confirmed_at,is_anonymous) values($1,$2,now(),false)', [id, `${email}@test.local`]);
  await db.query(`insert into public.companies(id,name,business_registration_number,representative_name,company_type,business_verified_at) values
    ($1,'공급사','8881112222','대표','supplier',now()),($2,'구매사','9992223331','대표','buyer',now())`, [ids.supplierCompany, ids.buyerCompany]);
  await db.query("insert into public.companies(id,name,business_registration_number,representative_name,company_type) values($1,'미확인사','7774445556','대표','supplier')", [ids.unverifiedCompany]);
  await db.query(`insert into public.users(id,company_id,name,email,role) values
    ($1,$2,'관리자','admin@test.local','admin'),($3,$2,'직원','staff@test.local','staff'),
    ($4,$5,'구매','buyer@test.local','admin'),($6,$7,'미확인 관리자','unverified@test.local','admin')`,
  [ids.admin, ids.supplierCompany, ids.staff, ids.buyer, ids.buyerCompany, ids.unverified, ids.unverifiedCompany]);
  await db.query("insert into app.platform_admins(user_id,display_name) values($1,'운영자')", [ids.operator]);
  return { db, ids, as, rpc, value };
}

test('운영자 정지는 같은 회사 관리자가 member_access 로 되살릴 수 없고, 운영자 복구만 풀린다', async () => {
  const { db, ids, as, rpc, value } = await world();
  try {
    const suspend = (active, reason) => value('select public.platform_admin_set_customer_user_active($1,$2,$3,$4,true)', [ids.staff, active, reason, 'SEC-SUSP-001']);
    await as(ids.operator, { fresh: true });
    await suspend(false, 'malicious_activity');
    await db.exec('reset role');
    let row = (await db.query('select is_active, platform_suspended_at from public.users where id=$1', [ids.staff])).rows[0];
    assert.equal(row.is_active, false);
    assert.ok(row.platform_suspended_at);

    await as(ids.admin, { fresh: true });
    assert.deepEqual(await rpc('member_access', { userId: ids.staff, role: 'staff', active: true }), { error: 'FORBIDDEN' });
    // 비활성 유지·역할 변경 요청은 전과 같이 된다.
    assert.deepEqual(await rpc('member_access', { userId: ids.staff, role: 'staff', active: false }), { ok: true });
    await db.exec('reset role');
    row = (await db.query('select is_active, platform_suspended_at from public.users where id=$1', [ids.staff])).rows[0];
    assert.equal(row.is_active, false);
    assert.ok(row.platform_suspended_at);
    // 어떤 경로든 정지 표시를 둔 채 is_active 만 켤 수는 없다.
    await assert.rejects(() => db.query('update public.users set is_active=true where id=$1', [ids.staff]), (e) => e.code === '23514');
    // 표시만 있고 켜진 상태를 만들 수 없으므로, 표시가 있는 사용자는 회사가 없는 것으로 본다(심층 방어 확인용 우회).
    await db.exec('alter table public.users drop constraint users_platform_suspension_inactive');
    await db.query('update public.users set is_active=true where id=$1', [ids.staff]);
    await as(ids.staff, { fresh: true });
    assert.equal(await value('select app.current_company_id()'), null);
    await db.exec('reset role');
    await db.query('update public.users set is_active=false where id=$1', [ids.staff]);
    await db.exec('alter table public.users add constraint users_platform_suspension_inactive check (platform_suspended_at is null or not is_active)');

    await as(ids.operator);
    await suspend(true, 'identity_verified');
    await db.exec('reset role');
    row = (await db.query('select is_active, platform_suspended_at from public.users where id=$1', [ids.staff])).rows[0];
    assert.deepEqual([row.is_active, row.platform_suspended_at], [true, null]);

    // 관리자가 먼저 정지한 구성원도 운영자가 정지로 표시할 수 있고, 그 뒤에는 관리자가 켤 수 없다.
    await as(ids.admin);
    assert.deepEqual(await rpc('member_access', { userId: ids.staff, role: 'staff', active: false }), { ok: true });
    await as(ids.operator);
    await suspend(false, 'suspected_account_takeover');
    await as(ids.admin);
    assert.deepEqual(await rpc('member_access', { userId: ids.staff, role: 'staff', active: true }), { error: 'FORBIDDEN' });
    await db.exec('reset role');
    assert.ok((await db.query("select 1 from app.security_events where action='request.denied' and metadata->>'operation'='member_access'")).rowCount > 0);
  } finally { await db.close(); }
});

test('전체 중단 해제 때 중단 중 만들어진 세션은 되살아나지 않고, 해제 뒤 새 로그인은 된다', async () => {
  const { db, ids, as, value } = await world();
  try {
    const lockdown = (active, reason) => value('select public.platform_admin_set_lockdown($1,$2,$3,$4,$5,true)',
      [active, reason, 'SEC-LOCK-070', '보안 점검으로 지금은 서비스를 쓸 수 없습니다.', false]);
    await as(ids.operator, { fresh: true });
    await lockdown(true, 'malicious_activity');
    await as(ids.buyer, { fresh: true }); // 중단 중에 만든 세션
    assert.equal(await value('select app.current_company_id()'), null);
    assert.equal((await value('select public.security_session()')).sessionRevoked, false);
    await as(ids.operator, { fresh: true });
    await lockdown(false, 'threat_contained');
    await as(ids.buyer);
    assert.equal((await value('select public.security_session()')).sessionRevoked, true, '해제 때 되살아나면 안 된다');
    assert.equal(await value('select app.current_company_id()'), null);
    await as(ids.buyer, { fresh: true });
    assert.equal(await value('select app.current_company_id()'), ids.buyerCompany);
    await db.exec('reset role');
    const log = (await db.query("select metadata from app.security_events where action='platform.lockdown_released'")).rows[0].metadata;
    assert.ok(log.accountsCutOff >= 4);
  } finally { await db.close(); }
});

test('초대: user_agent 는 256자로 자르고, 회사별 24시간 50건과 같은 주소 10분 재초대를 막는다', async () => {
  const { db, ids, as, value } = await world();
  try {
    await as(ids.admin, { fresh: true });
    const id = await value("select (public.invite_user('first@test.local','staff',null,$1)).id", ['A'.repeat(1000)]);
    await db.exec('reset role');
    assert.equal((await db.query("select length(user_agent) n from public.audit_logs where action='user.invited'")).rows[0].n, 256);
    await as(ids.admin);
    await assert.rejects(() => db.query("select public.invite_user('first@test.local')"), (e) => e.code === '23505', '대기 중 초대는 전과 같이 중복 처리');
    await db.query("select public.revoke_invitation($1,null,$2)", [id, 'B'.repeat(1000)]);
    await assert.rejects(() => db.query("select public.invite_user('first@test.local')"), (e) => e.code === '53400' && /^invite_rate_limited/.test(e.message));
    await assert.rejects(() => db.query("select public.invite_user($1)", [`${'x'.repeat(250)}@test.local`]), (e) => e.code === '22023');
    await db.exec('reset role');
    assert.equal((await db.query("select max(length(user_agent)) n from public.audit_logs where action='user.invitation_revoked'")).rows[0].n, 256);
    // 10분이 지난 취소 건은 다시 초대할 수 있다.
    await db.exec("alter table public.user_invitations disable trigger user_invitations_guard_write");
    await db.query("update public.user_invitations set created_at=now()-interval '11 minutes' where id=$1", [id]);
    await db.exec("alter table public.user_invitations enable trigger user_invitations_guard_write");
    await as(ids.admin);
    await db.query("select public.invite_user('first@test.local')");
    for (let i = 0; i < 48; i++) await db.query('select public.invite_user($1)', [`bulk${i}@test.local`]);
    await assert.rejects(() => db.query("select public.invite_user('over@test.local')"), (e) => e.code === '53400');
    await as(ids.staff, { fresh: true });
    await assert.rejects(() => db.query("select public.invite_user('staff@elsewhere.test')"), (e) => e.code === '42501');
  } finally { await db.close(); }
});

test('사업자 진위확인이 끝나지 않은 공급자는 장부에 기록할 수 없다', async () => {
  const { db, ids, as, rpc } = await world();
  try {
    const record = { id: randomUUID(), buyerNumber: '9992223331', amount: '1000', deliveredOn: '2026-09-20', dueOn: '2026-10-20',
      previousId: null, reasonCode: 'initial', documentHash: 'a'.repeat(64), evidenceHashes: ['b'.repeat(64)] };
    await as(ids.unverified, { fresh: true });
    assert.deepEqual(await rpc('record', record), { error: 'FORBIDDEN' });
    await db.exec('reset role');
    assert.equal((await db.query('select count(*)::int n from app.ledger_events')).rows[0].n, 0);
    assert.ok((await db.query("select 1 from app.security_events where action='request.denied' and metadata->>'operation'='record'")).rowCount > 0);
    await as(ids.admin, { fresh: true });
    assert.equal((await rpc('record', record)).id, record.id);
  } finally { await db.close(); }
});

test('거래 목록 내려받기 기록도 분당 호출 상한을 같이 쓴다', async () => {
  const { db, ids, as, rpc } = await world();
  try {
    await as(ids.admin, { fresh: true });
    let limited = null;
    for (let i = 0; i < 125; i++) {
      const out = await rpc('client_event', { action: 'deliveries.exported' });
      if (out.error) { limited = i; assert.equal(out.error, 'RATE_LIMITED'); break; }
      assert.deepEqual(out, { ok: true });
    }
    assert.equal(limited, 120);
    assert.equal((await rpc('state')).error, 'RATE_LIMITED', 'state 와 같은 카운터');
  } finally { await db.close(); }
});

test('권한 정리: 뷰·시퀀스·TRIGGER/REFERENCES 회수, 새 함수 기본 닫힘, 알림 설정은 회사 있는 사용자만', async () => {
  const { db, ids, as, value } = await world();
  try {
    await db.exec('reset role');
    const has = async (sql) => (await db.query(`select (${sql}) ok`)).rows[0].ok;
    for (const role of ['anon', 'authenticated', 'service_role']) {
      assert.equal(await has(`has_table_privilege('${role}','public.unconfirmed_deliveries','SELECT')`), false, role);
      for (const seq of ['audit_logs_id_seq', 'business_verification_attempts_id_seq', 'notification_outbox_id_seq'])
        assert.equal(await has(`has_sequence_privilege('${role}','public.${seq}','USAGE')`), false, `${role} ${seq}`);
      assert.equal(await has(`has_table_privilege('${role}','public.companies','TRIGGER')`), false);
      assert.equal(await has(`has_table_privilege('${role}','public.companies','REFERENCES')`), false);
    }
    assert.equal((await db.query(`select count(*)::int n from information_schema.table_privileges
      where table_schema='public' and grantee in ('anon','authenticated','service_role') and privilege_type in ('TRIGGER','REFERENCES')`)).rows[0].n, 0);

    // 이미 열려 있어야 하는 호출은 그대로다.
    for (const [role, fn] of [['anon', 'public.platform_heartbeat()'], ['anon', 'public.record_site_visit(text,text)'], ['anon', 'public.platform_notice()'],
      ['service_role', 'public.bootstrap_platform_admin(uuid,text)'], ['service_role', 'public.platform_ops_account_recovery(uuid,text,integer,boolean,boolean)'],
      ['napum_gateway', 'public.secure_workspace(text,jsonb)'], ['authenticated', 'public.invite_user(text,public.user_role,inet,text)'],
      ['authenticated', 'public.notification_delivery_enabled()']])
      assert.equal(await has(`has_function_privilege('${role}','${fn}','EXECUTE')`), true, `${role} ${fn}`);
    assert.equal(await has("has_function_privilege('authenticated','public.platform_ops_account_recovery(uuid,text,integer,boolean,boolean)','EXECUTE')"), false);

    // 앞으로 만드는 함수는 아무 롤에도 기본 권한이 없다(PUBLIC 포함).
    await db.exec('create function public.zz_probe() returns int language sql as $$ select 1 $$; create function app.zz_probe() returns int language sql as $$ select 1 $$');
    for (const fn of ['public.zz_probe()', 'app.zz_probe()']) {
      for (const role of ['anon', 'authenticated', 'service_role']) assert.equal(await has(`has_function_privilege('${role}','${fn}','EXECUTE')`), false, `${role} ${fn}`);
      assert.equal((await db.query('select count(*)::int n from pg_proc p, aclexplode(coalesce(p.proacl,acldefault(\'f\',p.proowner))) a where p.oid=$1::regprocedure and a.grantee=0', [fn])).rows[0].n, 0, `PUBLIC ${fn}`);
    }

    // 알림 설정 여부: 로그인했지만 회사가 없는 사용자에게는 false.
    const config = { api_key: 'test-key-not-real', from: 'Test <noreply@example.test>', base_url: 'https://example.test', enabled: true };
    await db.query("insert into vault.decrypted_secrets(name,decrypted_secret) values('notification_config',$1)", [JSON.stringify(config)]);
    await as(ids.admin, { fresh: true });
    assert.equal(await value('select public.notification_delivery_enabled()'), true);
    await as(ids.operator, { fresh: true }); // 로그인했지만 소속 회사가 없다
    assert.equal(await value('select public.notification_delivery_enabled()'), false);
    await db.exec("reset role; select set_config('request.jwt.claims','',false)");
    assert.equal(await value('select public.notification_delivery_enabled()'), true, 'auth.uid() 없는 DB 직접 점검은 전과 같다');
  } finally { await db.close(); }
});

test('회사 이름은 200자까지', async () => {
  const { db } = await world();
  try {
    await db.query("insert into public.companies(id,name,business_registration_number,representative_name,company_type) values($1,$2,'1112223334','대표','supplier')", [randomUUID(), '가'.repeat(200)]);
    await assert.rejects(() => db.query("insert into public.companies(id,name,business_registration_number,representative_name,company_type) values($1,$2,'1112223335','대표','supplier')", [randomUUID(), '가'.repeat(201)]), (e) => e.code === '23514');
    await assert.rejects(() => db.query("update public.companies set name=$1 where business_registration_number='8881112222'", ['가'.repeat(201)]), (e) => e.code === '23514');
  } finally { await db.close(); }
});
