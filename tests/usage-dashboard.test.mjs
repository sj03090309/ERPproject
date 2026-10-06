import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { testDatabase } from './helpers/database.mjs';

const fingerprint = (value) => createHash('sha256').update(value).digest('hex');

test('방문 집계는 쿠키·IP 원문 없이 하루 단위로만 중복을 거르고, 어제 지문은 지운다', async () => {
  const db = await testDatabase();
  try {
    const today = (await db.query("select (clock_timestamp() at time zone 'Asia/Seoul')::date::text as today")).rows[0].today;
    await db.query("insert into app.site_visit_salts(day,salt) values(($1::date-1),decode(repeat('ab',32),'hex'))", [today]);
    await db.query("insert into app.site_visitor_days(day,visitor_hash) values(($1::date-1),$2)", [today, fingerprint('yesterday')]);
    await db.query("insert into app.site_visit_totals(day,visitors) values(($1::date-1),7)", [today]);

    await db.exec("select set_config('request.jwt.claims','{}',false); set role anon");
    for (const [group, who] of [['home', 'a'], ['home', 'a'], ['auth', 'b'], ['workspace', 'a']]) {
      await db.query('select public.record_site_visit($1,$2)', [group, fingerprint(who)]);
    }
    await assert.rejects(() => db.query("select public.record_site_visit('platform-admin',$1)", [fingerprint('a')]), (e) => e.code === '22023');
    await assert.rejects(() => db.query("select public.record_site_visit('home','127.0.0.1')"), (e) => e.code === '22023');
    for (const table of ['app.site_traffic_days', 'app.site_visitor_days', 'app.site_visit_salts', 'app.user_activity_days']) {
      await assert.rejects(() => db.exec(`select * from ${table}`), (e) => e.code === '42501');
    }
    await db.exec('reset role');

    const views = Object.fromEntries((await db.query('select page_group,page_views from app.site_traffic_days where day=$1', [today])).rows.map((row) => [row.page_group, row.page_views]));
    assert.deepEqual(views, { home: 2, auth: 1, workspace: 1 });
    assert.equal((await db.query('select visitors from app.site_visit_totals where day=$1', [today])).rows[0].visitors, 2);
    assert.equal((await db.query("select visitors from app.site_visit_totals where day=$1::date-1", [today])).rows[0].visitors, 7, 'daily totals survive the rollover');
    assert.equal((await db.query('select count(*)::int n from app.site_visit_salts')).rows[0].n, 1, 'only today\'s salt exists');
    assert.equal((await db.query('select count(*)::int n from app.site_visitor_days where day<$1', [today])).rows[0].n, 0, 'yesterday\'s fingerprints are deleted');
    const stored = (await db.query('select visitor_hash from app.site_visitor_days')).rows.map((row) => row.visitor_hash);
    assert.equal(stored.length, 2);
    assert.ok(!stored.includes(fingerprint('a')) && !stored.includes(fingerprint('b')), 'stored hashes are salted, not the submitted fingerprint');

    for (const role of ['authenticated', 'service_role']) {
      assert.equal((await db.query(`select has_function_privilege('${role}','public.record_site_visit(text,text)','execute') ok`)).rows[0].ok, false);
    }
    for (const fn of ['public.platform_admin_dashboard()', 'public.platform_admin_publish_notice(text,text,timestamptz,boolean)', 'public.platform_admin_clear_notice(boolean)']) {
      assert.equal((await db.query(`select has_function_privilege('anon','${fn}','execute') ok`)).rows[0].ok, false, fn);
    }
  } finally { await db.close(); }
});

test('운영자 대시보드는 MFA 운영자에게 건수만 주고, 공지는 한 번에 하나만 열리며 모두 감사 기록에 남는다', async () => {
  const db = await testDatabase();
  const operator = randomUUID(), customer = randomUUID(), company = randomUUID();
  async function as(payload, role = 'authenticated') {
    await db.exec('reset role');
    if (payload.sub && !payload.session_id) {
      payload = { ...payload, session_id: randomUUID() };
      await db.query('insert into auth.sessions(id,user_id) values($1,$2)', [payload.session_id, payload.sub]);
    }
    await db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify(payload)]);
    await db.exec(`set role ${role}`);
    if (payload.sub) await db.query('select public.security_session_touch()');
    return payload.session_id;
  }
  const value = async (sql, params) => (await db.query(`${sql} value`, params)).rows[0].value;
  try {
    await db.query("insert into auth.users(id,email,email_confirmed_at,is_anonymous) values($1,'operator@test.local',now(),false),($2,'customer@test.local',now(),false)", [operator, customer]);
    await db.query("insert into public.companies(id,name,business_registration_number,representative_name,company_type) values($1,'비공개고객사','8881112222','대표','supplier')", [company]);
    await db.query("insert into public.users(id,company_id,name,email,role) values($1,$2,'고객 담당자','customer@test.local','admin')", [customer, company]);
    await db.query("insert into app.platform_admins(user_id,display_name) values($1,'운영자')", [operator]);

    const firstSession = await as({ sub: customer, aal: 'aal2' });
    await db.query('select public.security_session_touch()');
    await db.query('select public.security_session_touch()');
    await db.exec('reset role');
    assert.equal((await db.query('select sessions from app.user_activity_days where user_id=$1', [customer])).rows[0].sessions, 1, 'one visit per session per day');
    await as({ sub: customer, aal: 'aal2' });
    await db.exec('reset role');
    assert.equal((await db.query('select sessions from app.user_activity_days where user_id=$1', [customer])).rows[0].sessions, 2, 'a new sign-in is a new visit');
    assert.ok(firstSession);
    // 90일 보관: 웹 방문이 없어도(앱만 쓴 날) 로그인 기록 시점에 오래된 기록을 지운다.
    await db.query("insert into app.user_activity_days(day,user_id,sessions) values((clock_timestamp() at time zone 'Asia/Seoul')::date - 91,$1,1)", [customer]);
    await as({ sub: customer, aal: 'aal2' });
    await db.exec('reset role');
    assert.equal((await db.query("select count(*)::int n from app.user_activity_days where day < (clock_timestamp() at time zone 'Asia/Seoul')::date - 90")).rows[0].n, 0, 'activity older than 90 days is pruned on touch');

    await as({ sub: customer, aal: 'aal2' });
    await assert.rejects(() => db.query('select public.platform_admin_dashboard()'), (e) => e.code === '42501');
    await assert.rejects(() => db.query("select public.platform_admin_publish_notice('고객이 공지를 바꿀 수 없다','info',null,true)"), (e) => e.code === '42501');
    await assert.rejects(() => db.query('select public.platform_admin_clear_notice(true)'), (e) => e.code === '42501');

    await as({ sub: operator, aal: 'aal1' });
    await assert.rejects(() => db.query('select public.platform_admin_dashboard()'), (e) => e.code === '42501');

    await as({ sub: operator, aal: 'aal2' });
    await db.exec('reset role');
    assert.equal((await db.query('select count(*)::int n from app.user_activity_days where user_id=$1', [operator])).rows[0].n, 0, 'operators are not counted as customers');
    await db.exec("select set_config('request.jwt.claims','{}',false); set role anon");
    await db.query('select public.record_site_visit($1,$2)', ['home', fingerprint('visitor')]);
    assert.equal(await value('select public.platform_notice()'), null);
    await as({ sub: operator, aal: 'aal2' });

    const dashboard = await value('select public.platform_admin_dashboard()');
    assert.deepEqual(Object.keys(dashboard).sort(), ['activity', 'businessVerification7d', 'daily', 'generatedAt', 'notice', 'pageViews7d', 'recentAdminActions', 'today', 'totals']);
    assert.deepEqual(Object.keys(dashboard.totals).sort(), ['activeAccounts', 'buyerCompanies', 'companies', 'pendingInvitations', 'supplierCompanies', 'transactions', 'users', 'verifiedCompanies']);
    assert.deepEqual(dashboard.totals, { companies: 1, supplierCompanies: 1, buyerCompanies: 0, verifiedCompanies: 0, users: 1, activeAccounts: 1, pendingInvitations: 0, transactions: 0 });
    assert.deepEqual(dashboard.activity, { today: 1, last7Days: 1, last30Days: 1, supplierLast7Days: 1, buyerLast7Days: 0 });
    assert.equal(dashboard.daily.length, 30);
    const day = dashboard.daily.at(-1);
    assert.equal(day.day, dashboard.today);
    assert.deepEqual({ ...day, day: undefined }, { day: undefined, pageViews: 1, visitors: 1, activeUsers: 1, signedInVisits: 4, newUsers: 1, newCompanies: 1, transactions: 0 });
    assert.deepEqual(dashboard.pageViews7d, { home: 1, auth: 0, legal: 0, workspace: 0 });
    assert.deepEqual(dashboard.businessVerification7d, { matched: 0, mismatched: 0, apiError: 0 });
    assert.equal(dashboard.notice, null);
    const serialized = JSON.stringify(dashboard);
    for (const secret of ['비공개고객사', '8881112222', 'customer@test.local', '고객 담당자', company, customer]) {
      assert.equal(serialized.includes(secret), false, `dashboard leaked ${secret}`);
    }

    for (const bad of [
      ["'짧음'", "'info'", 'null', 'true'],
      ["'점검 공지를 확인 없이 올림'", "'info'", 'null', 'false'],
      ["'알 수 없는 종류의 공지입니다'", "'danger'", 'null', 'true'],
      ["'이미 지난 종료 시각 공지입니다'", "'info'", "now()-interval '1 hour'", 'true'],
      ["'너무 먼 종료 시각 공지입니다'", "'info'", "now()+interval '31 days'", 'true'],
      [`'제어 문자' || chr(7) || '가 들어간 공지'`, "'info'", 'null', 'true'],
    ]) {
      await assert.rejects(() => db.query(`select public.platform_admin_publish_notice(${bad.join(',')})`), (e) => e.code === '22023', bad.join(','));
    }
    const first = await value("select public.platform_admin_publish_notice($1,'warning',now()+interval '2 hours',true)", ['오늘 23시부터   30분간\n점검합니다.']);
    assert.equal(first.message, '오늘 23시부터 30분간 점검합니다.', 'whitespace and line breaks collapse to one line');
    const second = await value("select public.platform_admin_publish_notice('새 기능이 추가되었습니다.','info',null,true)");
    await db.exec("reset role; select set_config('request.jwt.claims','{}',false); set role anon");
    assert.deepEqual(await value('select public.platform_notice()'), { id: second.id, message: '새 기능이 추가되었습니다.', tone: 'info', startsAt: second.startsAt, endsAt: null });
    await db.exec('reset role');
    assert.equal((await db.query('select count(*)::int n from app.platform_notices where cleared_at is null')).rows[0].n, 1, 'publishing closes the previous notice');
    await as({ sub: operator, aal: 'aal2' });
    assert.deepEqual(await value('select public.platform_admin_clear_notice(true)'), { cleared: true });
    assert.deepEqual(await value('select public.platform_admin_clear_notice(true)'), { cleared: false });
    await db.exec("reset role; select set_config('request.jwt.claims','{}',false); set role anon");
    assert.equal(await value('select public.platform_notice()'), null);

    await as({ sub: operator, aal: 'aal2' });
    const after = await value('select public.platform_admin_dashboard()');
    assert.deepEqual(after.recentAdminActions.map((entry) => entry.action), ['platform.notice_cleared', 'platform.notice_published', 'platform.notice_published']);
    assert.deepEqual(Object.keys(after.recentAdminActions[0]).sort(), ['action', 'active', 'actorName', 'incidentReference', 'occurredAt', 'reasonCode']);
    assert.equal(after.recentAdminActions[0].actorName, '운영자');
    await db.exec('reset role');
    for (const action of ['platform.usage_dashboard_read', 'platform.notice_published', 'platform.notice_cleared']) {
      assert.ok((await db.query('select count(*)::int n from app.security_events where action=$1', [action])).rows[0].n > 0, action);
    }
    const chain = (await db.query('select previous_hash,canonical_body,event_hash from app.security_events order by id')).rows;
    let previous = '0'.repeat(64);
    for (const row of chain) {
      assert.equal(row.previous_hash, previous);
      assert.equal(row.event_hash, createHash('sha256').update(previous + row.canonical_body).digest('hex'));
      previous = row.event_hash;
    }
  } finally { await db.close(); }
});
