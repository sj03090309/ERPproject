/**
 * 인증 앱 분실·계정 탈취 뒤 고객 계정 복구(운영자 PC 전용). 서비스 역할 키는 이 명령을 실행하는 동안만 환경변수로 쓰고
 * 웹 앱·브라우저에는 두지 않는다(bootstrap-platform-admin.mjs 와 같은 원칙).
 *
 *   SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SERVICE_ROLE_KEY=... \
 *     node scripts/recover-member-account.mjs --email user@company.co.kr --reference CS-1234
 *       → 확인만: 대상(가린 값)과 등록된 인증 수단 수를 보여 주고 아무것도 바꾸지 않는다.
 *     ... --apply --identity-verified [--send-password-reset https://<서비스>/auth/confirm?next=/reset-password]
 *       → 인증 수단을 지우고, 기존 로그인을 끊고, 감사 기록을 남긴다. 선택하면 비밀번호 재설정 메일을 보낸다.
 *
 * 신원 확인(회사 관리자 확인, 등록된 연락처로 다시 전화 등)은 실행 전에 사람이 한다. 플랫폼 운영자 계정은 복구하지 않는다.
 */
import { createClient } from '@supabase/supabase-js';

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name) => {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] && !args[index + 1].startsWith('--') ? args[index + 1] : null;
};
const fail = (message) => { process.stderr.write(`${message}\n`); process.exit(1); };

const url = process.env.SUPABASE_URL?.trim();
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
const email = option('--email')?.trim().toLowerCase();
const reference = option('--reference')?.trim().toUpperCase();
const resetRedirect = option('--send-password-reset');
const apply = flag('--apply');

if (!url || !serviceRoleKey) fail('SUPABASE_URL 과 SUPABASE_SERVICE_ROLE_KEY 환경변수가 필요합니다.');
const endpoint = new URL(url);
if (endpoint.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(endpoint.hostname)) {
  fail('SUPABASE_URL은 HTTPS 주소여야 합니다. 로컬 개발 주소만 HTTP를 허용합니다.');
}
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('--email 에 복구할 회원의 이메일을 정확히 넣어 주세요.');
if (!reference || !/^[A-Z0-9][A-Z0-9._/-]{2,63}$/.test(reference)) fail('--reference 에 상담·사고 번호(영문·숫자 3~64자)를 넣어 주세요.');
if (flag('--send-password-reset') && !resetRedirect) fail('--send-password-reset 뒤에 재설정 링크 주소를 넣어 주세요.');
if (resetRedirect) {
  const redirect = new URL(resetRedirect);
  if ((redirect.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(redirect.hostname))
      || redirect.username || redirect.password || redirect.pathname !== '/auth/confirm'
      || redirect.searchParams.get('next') !== '/reset-password') {
    fail('재설정 링크는 https://<서비스>/auth/confirm?next=/reset-password 형식이어야 합니다.');
  }
}
if (apply && !flag('--identity-verified')) {
  fail('--apply 는 --identity-verified 와 함께만 실행합니다. 회사 관리자 확인이나 등록된 연락처 재확인으로 본인임을 먼저 확인하세요.');
}

const client = createClient(url, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
});

async function findUserByEmail() {
  const perPage = 200;
  for (let page = 1; page <= 100; page += 1) {
    const { data, error } = await client.auth.admin.listUsers({ page, perPage });
    if (error) fail(`인증 계정을 확인하지 못했습니다: ${error.message}`);
    const found = data.users.find((user) => user.email?.toLowerCase() === email);
    if (found) return found;
    if (data.users.length < perPage) return null;
  }
  fail('인증 사용자 목록이 너무 커서 대상을 안전하게 확인하지 못했습니다.');
}

const user = await findUserByEmail();
if (!user) fail('그 이메일의 계정이 없습니다. 이메일을 다시 확인하세요.');

const preview = await client.rpc('platform_ops_account_recovery', {
  p_user_id: user.id, p_incident_reference: reference, p_factors_removed: 0, p_password_reset_sent: false, p_apply: false,
});
if (preview.error) fail(`고객 회원으로 확인되지 않아 멈춥니다(운영자 계정이거나 회사에 속하지 않은 계정): ${preview.error.message}`);

const factors = await client.auth.admin.mfa.listFactors({ userId: user.id });
if (factors.error) fail(`등록된 인증 수단을 읽지 못했습니다: ${factors.error.message}`);
const list = factors.data.factors ?? [];

process.stdout.write(`대상: ${preview.data.email} · ${preview.data.companyName}\n`);
process.stdout.write(`등록된 인증 수단: ${list.length}개 (${list.map((factor) => `${factor.factor_type}/${factor.status}`).join(', ') || '없음'})\n`);
process.stdout.write(`번호: ${reference}\n`);

if (!apply) {
  process.stdout.write('확인만 했습니다. 바꾼 것은 없습니다. 실행하려면 --apply --identity-verified 를 붙이세요.\n');
  process.exit(0);
}

let removed = 0;
for (const factor of list) {
  const result = await client.auth.admin.mfa.deleteFactor({ userId: user.id, id: factor.id });
  if (result.error) fail(`인증 수단 ${removed + 1}/${list.length}을(를) 지우지 못했습니다(${result.error.message}). 다시 실행하면 남은 것만 지웁니다.`);
  removed += 1;
}

let resetSent = false;
if (resetRedirect) {
  const result = await client.auth.resetPasswordForEmail(user.email, { redirectTo: resetRedirect });
  if (result.error) process.stderr.write(`주의: 비밀번호 재설정 메일을 보내지 못했습니다(${result.error.message}). 회원이 로그인 화면에서 직접 요청하게 안내하세요.\n`);
  else resetSent = true;
}

const recorded = await client.rpc('platform_ops_account_recovery', {
  p_user_id: user.id, p_incident_reference: reference, p_factors_removed: removed, p_password_reset_sent: resetSent, p_apply: true,
});
if (recorded.error) {
  fail(`인증 수단 ${removed}개는 지웠지만 로그인 끊기·감사 기록에 실패했습니다(${recorded.error.message}). 같은 명령을 다시 실행하세요.`);
}
process.stdout.write(`완료: 인증 수단 ${removed}개 삭제, 기존 로그인 끊음, 감사 기록 남김${resetSent ? ', 비밀번호 재설정 메일 보냄' : ''}.\n`);
process.stdout.write('회원은 다음 로그인 때 인증 앱을 새로 등록합니다.\n');
