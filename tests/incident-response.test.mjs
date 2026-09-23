import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { testDatabase } from './helpers/database.mjs';

test('incident response blocks stolen and refreshed sessions after restoration without exposing business data', async () => {
  const db = await testDatabase();
  const operator = randomUUID(), customer = randomUUID(), other = randomUUID();
  const company = randomUUID(), otherCompany = randomUUID();
  const oldSession = randomUUID(), otherSession = randomUUID(), operatorSession = randomUUID();
  async function login(user, session = user === operator ? operatorSession : oldSession, aal = 'aal2', role = 'authenticated') {
    await db.exec('reset role');
    await db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: user, session_id: session, aal, iat: 9999999999 })]);
    await db.exec(`set role ${role}`);
    if (session && role === 'authenticated') await db.query('select public.security_session_touch()');
  }
  const rpc = async (sql, args = []) => (await db.query(sql, args)).rows[0]?.value;
  try {
    for (const id of [operator, customer, other]) await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())", [id, `${id}@test.local`]);
    await db.query("insert into app.platform_admins(user_id,display_name) values($1,'운영자')", [operator]);
    for (const [id, user, number] of [[company, customer, '8881112222'], [otherCompany, other, '9992223331']]) {
      await db.query("insert into public.companies(id,name,business_registration_number,representative_name,company_type) values($1,'비공개 고객사',$2,'대표','supplier')", [id, number]);
      await db.query("insert into public.users(id,company_id,name,email,role) values($1,$2,'고객 담당자',$3,'admin')", [user, id, `${user}@test.local`]);
    }
    await db.query('insert into auth.sessions(id,user_id) values($1,$2),($3,$4),($5,$6)', [oldSession, customer, otherSession, other, operatorSession, operator]);
    await login(customer);
    for (const sql of [
      'select public.platform_admin_incident_history($1,\'SEC-001\')',
      "select public.platform_admin_block_user_sessions($1,'malicious_activity','SEC-001',true)",
    ]) await assert.rejects(() => db.query(sql, [company]), e => e.code === '42501');
    await login(operator, randomUUID(), 'aal1');
    await assert.rejects(() => db.query("select public.platform_admin_block_user_sessions($1,'malicious_activity','SEC-001',true)", [customer]), e => e.code === '42501');
    await login(operator);
    for (const sql of [
      "select public.platform_admin_block_user_sessions($1,null,'SEC-001',true)",
      "select public.platform_admin_set_customer_user_active($1,false,null,'SEC-001',true)",
      "select public.platform_admin_block_user_sessions($1,'malicious_activity','SEC-001',false)",
      "select public.platform_admin_block_user_sessions($1,'malicious_activity','PII note',true)",
    ]) await assert.rejects(() => db.query(sql, [customer]), e => e.code === '22023');
    await rpc("select public.platform_admin_block_user_sessions($1,'suspected_account_takeover','SEC-001',true) value", [customer]);
    await login(customer);
    assert.equal((await rpc('select public.security_session() value')).sessionRevoked, true);
    // Refresh can change iat but not session_id or original creation time.
    await db.exec('reset role; set role napum_gateway');
    await assert.rejects(() => rpc("select public.secure_workspace('state','{}') value"), e => e.code === '42501');
    await login(customer, otherSession);
    assert.equal((await rpc('select public.security_session() value')).sessionRevoked, true);
    await login(customer, null);
    assert.equal((await rpc('select public.security_session() value')).sessionRevoked, true);
    await db.exec('reset role');
    const newSession = randomUUID();
    await db.query('insert into auth.sessions(id,user_id) values($1,$2)', [newSession, customer]);
    await login(customer, newSession);
    assert.equal((await rpc('select public.security_session() value')).sessionRevoked, false);
    await login(operator);
    await rpc("select public.platform_admin_set_customer_user_active($1,false,'malicious_activity','SEC-001',true) value", [customer]);
    await rpc("select public.platform_admin_set_customer_user_active($1,true,'identity_verified','SEC-001',true) value", [customer]);
    await login(customer, newSession);
    assert.equal((await rpc('select public.security_session() value')).sessionRevoked, true);
    assert.equal(await rpc('select app.current_company_id() value'), null);
    await login(operator);
    await rpc("select public.platform_admin_set_company_hold($1,true,'malicious_activity','SEC-001',true) value", [company]);
    // A session started during a company hold must not survive its release.
    await db.exec('reset role');
    const duringHold = randomUUID();
    await db.query('insert into auth.sessions(id,user_id) values($1,$2)', [duringHold, customer]);
    await login(operator);
    await rpc("select public.platform_admin_set_company_hold($1,false,'threat_contained','SEC-001',true) value", [company]);
    await login(customer, duringHold);
    assert.equal((await rpc('select public.security_session() value')).sessionRevoked, true);
    await login(other, otherSession);
    assert.equal((await rpc('select public.security_session() value')).sessionRevoked, false);
    await login(operator);
    const history = await rpc("select public.platform_admin_incident_history($1,'SEC-001') value", [company]);
    assert.equal(history.entries.length, 5);
    assert.equal(history.truncated, false);
    assert.deepEqual(Object.keys(history.entries[0]).sort(), ['action', 'actorName', 'occurredAt', 'reasonCode', 'userId']);
    assert.deepEqual(await rpc("select public.platform_admin_incident_history($1,'SEC-002') value", [company]), { entries: [], truncated: false });
    assert.deepEqual(await rpc("select public.platform_admin_incident_history($1,'SEC-001') value", [otherCompany]), { entries: [], truncated: false });
    for (const table of ['app.session_access_cutoffs', 'auth.sessions', 'app.ledger_events']) await assert.rejects(() => db.exec(`select * from ${table}`), e => e.code === '42501');
    await db.exec('reset role');
    await assert.rejects(() => db.exec('delete from app.session_access_cutoffs'), e => e.code === '42501');
    assert.ok((await db.query("select count(*) count from app.security_events where action='platform.incident_history_read'")).rows[0].count >= 3);
  } finally { await db.close(); }
});

test('workspace response bounds decisions to visible records and explicitly reports truncation', async () => {
  const db = await testDatabase();
  const supplier = randomUUID(), buyer = randomUUID(), cs = randomUUID(), cb = randomUUID();
  try {
    for (const [user, company, number, type] of [[supplier, cs, '8881112222', 'supplier'], [buyer, cb, '9992223331', 'buyer']]) {
      await db.query('insert into auth.users(id,email) values($1,$2)', [user, `${user}@test.local`]);
      await db.query("insert into public.companies(id,name,business_registration_number,representative_name,company_type) values($1,'테스트',$2,'대표',$3)", [company, number, type]);
      await db.query("insert into public.users(id,company_id,name,email,role) values($1,$2,'담당자',$3,'admin')", [user, company, `${user}@test.local`]);
    }
    await db.query(`insert into app.ledger_events(id,supplier_id,buyer_id,supplier_number,buyer_number,amount,delivered_on,due_on,reason_code,document_hash,created_by,event_hash)
      select gen_random_uuid(),$1,$2,'8881112222','9992223331',1,'2026-09-01','2026-12-01','initial',repeat('a',64),$3,repeat('b',64) from generate_series(1,1002)`, [cs, cb, supplier]);
    await db.query("insert into app.ledger_decisions(event_id,company_id,actor_id,decision,reason_code,event_hash) select id,$1,$2,'confirmed','accepted',repeat('c',64) from app.ledger_events", [cb, buyer]);
    const session = randomUUID();
    await db.query('insert into auth.sessions(id,user_id) values($1,$2)', [session, supplier]);
    await db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: supplier, aal: 'aal2', session_id: session })]);
    await db.exec('set role authenticated');
    await db.query('select public.security_session_touch()');
    await db.exec('reset role');
    await db.exec('set role napum_gateway');
    const state = (await db.query("select public.secure_workspace('state','{}') value")).rows[0].value;
    assert.equal(state.truncated, true);
    assert.equal(state.events.length, 1000);
    assert.equal(state.decisions.length, 1000);
    const ids = new Set(state.events.map(event => event.id));
    assert.ok(state.decisions.every(decision => ids.has(decision.event_id)));
    assert.deepEqual(Object.keys(state).sort(), ['decisions', 'events', 'truncated']);
  } finally { await db.close(); }
});
