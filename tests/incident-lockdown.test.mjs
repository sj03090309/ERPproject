import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { testDatabase } from './helpers/database.mjs';

test('플랫폼 전체 긴급 중지: 모든 고객 업무를 막고 공지를 띄우며, 회사별 중지와 따로 유지되고 모두 감사 기록에 남는다', async () => {
  const db = await testDatabase();
  const operator = randomUUID(), supplier = randomUUID(), buyer = randomUUID(), supplierCompany = randomUUID(), buyerCompany = randomUUID();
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
  const value = async (sql, params) => (await db.query(`${sql} value`, params)).rows[0].value;
  const lockdown = (active, reason, extra = {}) => value(
    'select public.platform_admin_set_lockdown($1,$2,$3,$4,$5,$6)',
    [active, reason, extra.reference ?? 'SEC-LOCK-001', extra.notice ?? '보안 점검으로 지금은 서비스를 쓸 수 없습니다.', extra.revoke ?? false, extra.confirmed ?? true],
  );
  try {
    await db.query("insert into auth.users(id,email,email_confirmed_at,is_anonymous) values($1,'operator@test.local',now(),false),($2,'Supplier@Test.local',now(),false),($3,'buyer@test.local',now(),false)", [operator, supplier, buyer]);
    await db.query("insert into public.companies(id,name,business_registration_number,representative_name,company_type) values($1,'공급사','8881112222','대표','supplier'),($2,'구매사','9992223331','대표','buyer')", [supplierCompany, buyerCompany]);
    await db.query("insert into public.users(id,company_id,name,email,role) values($1,$2,'공급 담당','Supplier@Test.local','admin'),($3,$4,'구매 담당','buyer@test.local','admin')", [supplier, supplierCompany, buyer, buyerCompany]);
    await db.query("insert into app.platform_admins(user_id,display_name) values($1,'운영자')", [operator]);

    await as(supplier);
    assert.equal(await value('select app.current_company_id()'), supplierCompany);
    await assert.rejects(() => db.query("select public.platform_admin_set_lockdown(true,'malicious_activity','SEC-LOCK-001','고객은 전체 중지를 할 수 없다',false,true)"), (e) => e.code === '42501');
    await assert.rejects(() => db.query('select public.platform_admin_live()'), (e) => e.code === '42501');
    await assert.rejects(() => db.query("select public.platform_admin_incident_lookup('email','buyer@test.local','SEC-LOCK-001')"), (e) => e.code === '42501');
    await as(operator, { aal: 'aal1', fresh: true });
    await assert.rejects(() => db.query('select public.platform_admin_live()'), (e) => e.code === '42501');

    await as(operator, { fresh: true });
    for (const bad of [
      [true, 'threat_contained'], [false, 'malicious_activity'],
      [true, 'malicious_activity', { notice: '짧음' }], [true, 'malicious_activity', { confirmed: false }],
      [true, 'malicious_activity', { reference: 'bad ref with spaces' }],
    ]) {
      await assert.rejects(() => lockdown(...bad), (e) => e.code === '22023', JSON.stringify(bad));
    }
    await assert.rejects(() => lockdown(false, 'threat_contained'), (e) => e.code === '22023', 'cannot release what is not placed');

    const placed = await lockdown(true, 'suspected_data_exposure', { revoke: true });
    assert.deepEqual(Object.keys(placed).sort(), ['active', 'changedAt', 'incidentReference', 'reasonCode', 'sessionsRevoked']);
    assert.equal(placed.sessionsRevoked, true);
    await assert.rejects(() => lockdown(true, 'malicious_activity'), (e) => e.code === '22023', 'already placed');

    await db.exec("reset role; select set_config('request.jwt.claims','{}',false); set role anon");
    const notice = await value('select public.platform_notice()');
    assert.equal(notice.tone, 'warning');
    assert.equal(notice.message, '보안 점검으로 지금은 서비스를 쓸 수 없습니다.');

    // Sessions issued before the stop are cut; new sign-ins are suspended, not given company data.
    await db.exec('reset role');
    await db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: buyer, aal: 'aal2', session_id: sessions[buyer] })]);
    await db.exec('set role authenticated');
    assert.equal((await value('select public.security_session()')).sessionRevoked, true);
    await as(buyer, { fresh: true });
    assert.deepEqual(await value('select public.security_session()'), { provisioned: true, suspended: true, sessionRevoked: false });
    assert.equal(await value('select app.current_company_id()'), null);

    // One company can still be held during the stop and stays held after release.
    await as(operator, { fresh: true });
    const held = await value("select public.platform_admin_set_company_hold($1,true,'malicious_activity','SEC-LOCK-002',true)", [supplierCompany]);
    assert.equal(held.held, true);
    const live = await value('select public.platform_admin_live()');
    assert.equal(live.lockdown.reasonCode, 'suspected_data_exposure');
    assert.equal(live.lockdown.actorName, '운영자');
    assert.equal(live.security.activeHolds, 1);
    assert.deepEqual(Object.keys(live.security).sort(), ['activeHolds', 'denied24h', 'events24h', 'lastEventAt', 'rateLimited24h', 'recent', 'sources']);
    assert.equal(live.security.recent.length, 12);

    const released = await lockdown(false, 'threat_contained');
    assert.equal(released.active, false);
    await db.exec("reset role; select set_config('request.jwt.claims','{}',false); set role anon");
    assert.equal(await value('select public.platform_notice()'), null, 'the stop notice closes with the stop');
    await as(buyer, { fresh: true });
    assert.equal(await value('select app.current_company_id()'), buyerCompany);
    await as(supplier, { fresh: true });
    assert.equal(await value('select app.current_company_id()'), null, 'the separate company hold survives the release');

    await db.exec('reset role');
    for (const action of ['platform.lockdown_placed', 'platform.lockdown_released', 'platform.notice_published']) {
      assert.ok((await db.query('select count(*)::int n from app.security_events where action=$1', [action])).rows[0].n > 0, action);
    }
    await assert.rejects(() => db.query("update app.platform_lockdown_events set action='released'"), (e) => e.code === '42501');
  } finally { await db.close(); }
});

test('이메일·이상 징후 키로 사고 대상을 찾고, 실시간 조회는 건수만 주며 읽기 기록은 10분에 한 번만 남긴다', async () => {
  const db = await testDatabase();
  const operator = randomUUID(), member = randomUUID(), company = randomUUID();
  async function as(user, payload = {}) {
    await db.exec('reset role');
    const session = randomUUID();
    await db.query('insert into auth.sessions(id,user_id) values($1,$2)', [session, user]);
    await db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: user, aal: 'aal2', session_id: session, ...payload })]);
    await db.exec('set role authenticated');
    await db.query('select public.security_session_touch()');
  }
  const value = async (sql, params) => (await db.query(`${sql} value`, params)).rows[0].value;
  try {
    await db.query("insert into auth.users(id,email,email_confirmed_at,is_anonymous) values($1,'operator@test.local',now(),false),($2,'Member@Corp.test',now(),false)", [operator, member]);
    await db.query("insert into public.companies(id,name,business_registration_number,representative_name,company_type) values($1,'비공개고객사','8881112222','대표','supplier')", [company]);
    await db.query("insert into public.users(id,company_id,name,email,role) values($1,$2,'직원','Member@Corp.test','staff')", [member, company]);
    await db.query("insert into app.platform_admins(user_id,display_name) values($1,'운영자')", [operator]);
    // Simulate denied business requests from this member (as secure_workspace logs them).
    await db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: member })]);
    for (let i = 0; i < 4; i++) await db.query("select app.security_log('request.denied',null,$1,'{\"operation\":\"record\"}')", [company]);
    await db.query("select app.security_log('request.rate_limited',null,$1)", [company]);

    await as(operator);
    const live = await value('select public.platform_admin_live()');
    assert.equal(live.security.denied24h, 4);
    assert.equal(live.security.rateLimited24h, 1);
    assert.equal(live.security.recent.reduce((sum, bucket) => sum + bucket.denied + bucket.rateLimited, 0), 5);
    assert.deepEqual(live.security.sources.map(({ companyKey, denied, rateLimited }) => ({ companyKey, denied, rateLimited })), [{ companyKey: company, denied: 4, rateLimited: 1 }]);
    assert.equal(live.lockdown, null);
    for (const hidden of ['비공개고객사', '8881112222', 'member@corp.test', 'Member@Corp.test', '직원']) {
      assert.equal(JSON.stringify(live).includes(hidden), false, `live payload leaked ${hidden}`);
    }
    await value('select public.platform_admin_live()');
    await db.exec('reset role');
    assert.equal((await db.query("select count(*)::int n from app.security_events where action='platform.live_read'")).rows[0].n, 1, 'polling is logged once per 10 minutes');
    await as(operator);

    await assert.rejects(() => db.query("select public.platform_admin_incident_lookup('email','not-an-email','SEC-MAIL-001')"), (e) => e.code === '22023');
    await assert.rejects(() => db.query("select public.platform_admin_incident_lookup('company','8881112222','SEC-MAIL-001')"), (e) => e.code === '22023');
    await assert.rejects(() => db.query("select public.platform_admin_incident_lookup('phone','01012345678','SEC-MAIL-001')"), (e) => e.code === '22023');
    assert.equal(await value("select public.platform_admin_incident_lookup('email','nobody@corp.test','SEC-MAIL-001')"), null);
    const byEmail = await value("select public.platform_admin_incident_lookup('email','  MEMBER@corp.TEST ','sec-mail-001')");
    assert.equal(byEmail.company.businessRegistrationNumber, '8881112222');
    assert.ok(byEmail.members.some((row) => row.userId === member));
    const byKey = await value("select public.platform_admin_incident_lookup('company',$1,'SEC-MAIL-002')", [company]);
    assert.equal(byKey.company.id, company);
    await db.exec('reset role');
    const logged = (await db.query("select action, metadata from app.security_events where action in ('platform.incident_target_missed','platform.incident_target_resolved','platform.incident_target_read') order by id")).rows;
    assert.deepEqual(logged.map((row) => row.action), ['platform.incident_target_missed', 'platform.incident_target_resolved', 'platform.incident_target_read', 'platform.incident_target_resolved', 'platform.incident_target_read']);
    assert.equal(logged[1].metadata.incidentReference, 'SEC-MAIL-001');
    assert.equal(JSON.stringify(logged).toLowerCase().includes('member@corp.test'), false, 'the searched e-mail is not copied into the audit chain');
  } finally { await db.close(); }
});
