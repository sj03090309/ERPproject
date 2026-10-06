import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';

const run = promisify(execFile);

test('계정 복구 명령: 기본은 확인만, 실행은 본인 확인 표시가 있어야 하고 인증 수단 삭제 → 기록 순서로 한다', async () => {
  const member = { id: randomUUID(), email: 'staff@company.test' };
  const operator = { id: randomUUID(), email: 'operator@company.test' };
  const factors = [{ id: randomUUID(), factor_type: 'totp', status: 'verified' }];
  const calls = [];
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const url = new URL(req.url, 'http://localhost');
    calls.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), body: raw ? JSON.parse(raw) : null, key: req.headers.apikey });
    res.setHeader('Content-Type', 'application/json');
    if (url.pathname === '/auth/v1/admin/users' && req.method === 'GET') { res.end(JSON.stringify({ users: [member, operator], aud: 'authenticated' })); return; }
    if (url.pathname === `/auth/v1/admin/users/${member.id}/factors` && req.method === 'GET') { res.end(JSON.stringify(factors)); return; }
    if (url.pathname.startsWith(`/auth/v1/admin/users/${member.id}/factors/`) && req.method === 'DELETE') { res.end('{}'); return; }
    if (url.pathname === '/auth/v1/recover' && req.method === 'POST') { res.end('{}'); return; }
    if (url.pathname === '/rest/v1/rpc/platform_ops_account_recovery') {
      const body = JSON.parse(raw);
      if (body.p_user_id !== member.id) { res.statusCode = 400; res.end(JSON.stringify({ code: '22023', message: 'incident_user_not_found' })); return; }
      res.end(JSON.stringify(body.p_apply ? { userId: member.id, sessionsCutAt: new Date().toISOString() } : { userId: member.id, email: 's****@c******.test', companyName: '(주)테***' }));
      return;
    }
    res.statusCode = 404; res.end('{}');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const env = { ...process.env, SUPABASE_URL: `http://127.0.0.1:${server.address().port}`, SUPABASE_SERVICE_ROLE_KEY: 'test-only-service-role' };
  const cli = (...args) => run(process.execPath, ['scripts/recover-member-account.mjs', ...args], { env });
  const changes = () => calls.filter((call) => call.method === 'DELETE' || call.path === '/auth/v1/recover' || call.body?.p_apply === true);
  try {
    const dry = await cli('--email', 'Staff@Company.test', '--reference', 'cs-1234');
    assert.match(dry.stdout, /대상: s\*\*\*\*@c\*\*\*\*\*\*\.test/);
    assert.match(dry.stdout, /등록된 인증 수단: 1개 \(totp\/verified\)/);
    assert.match(dry.stdout, /바꾼 것은 없습니다/);
    assert.equal(changes().length, 0, 'a dry run changes nothing');
    assert.ok(!dry.stdout.includes('staff@company.test'), 'the CLI prints only the masked target');

    await assert.rejects(() => cli('--email', 'staff@company.test', '--reference', 'CS-1234', '--apply'), (error) => /identity-verified/.test(error.stderr));
    await assert.rejects(() => cli('--email', 'operator@company.test', '--reference', 'CS-1234'), (error) => /고객 회원으로 확인되지 않아/.test(error.stderr));
    await assert.rejects(() => cli('--email', 'staff@company.test', '--reference', 'bad ref'), (error) => /--reference/.test(error.stderr));
    await assert.rejects(() => cli('--email', 'staff@company.test', '--reference', 'CS-1234', '--send-password-reset', 'https://evil.test/steal'), (error) => /auth\/confirm/.test(error.stderr));
    await assert.rejects(() => run(process.execPath, ['scripts/recover-member-account.mjs', '--email', 'staff@company.test', '--reference', 'CS-1234'], { env: { ...env, SUPABASE_URL: 'http://example.com' } }), (error) => /HTTPS/.test(error.stderr));
    assert.equal(changes().length, 0);

    const applied = await cli('--email', 'staff@company.test', '--reference', 'CS-1234', '--apply', '--identity-verified', '--send-password-reset', 'https://napum-erp.vercel.app/auth/confirm?next=/reset-password');
    assert.match(applied.stdout, /완료: 인증 수단 1개 삭제, 기존 로그인 끊음, 감사 기록 남김, 비밀번호 재설정 메일 보냄/);
    const ordered = changes().map((call) => call.method === 'DELETE' ? 'delete-factor' : call.path === '/auth/v1/recover' ? 'reset-mail' : 'record');
    assert.deepEqual(ordered, ['delete-factor', 'reset-mail', 'record']);
    const record = changes().at(-1).body;
    assert.deepEqual(record, { p_user_id: member.id, p_incident_reference: 'CS-1234', p_factors_removed: 1, p_password_reset_sent: true, p_apply: true });
    assert.equal(calls.find((call) => call.path === '/auth/v1/recover').query.redirect_to, 'https://napum-erp.vercel.app/auth/confirm?next=/reset-password');
    assert.ok(calls.every((call) => call.key === 'test-only-service-role'));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
