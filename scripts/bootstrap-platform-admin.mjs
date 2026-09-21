import { createClient } from '@supabase/supabase-js';

const required = (name) => {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} 환경변수가 필요합니다.`);
  return value;
};

const url = required('SUPABASE_URL');
const serviceRoleKey = required('SUPABASE_SERVICE_ROLE_KEY');
const email = required('PLATFORM_ADMIN_EMAIL').toLowerCase();
const displayName = required('PLATFORM_ADMIN_NAME');
const inviteRedirectUrl = required('PLATFORM_ADMIN_INVITE_REDIRECT_URL');

const endpoint = new URL(url);
if (endpoint.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(endpoint.hostname)) {
  throw new Error('SUPABASE_URL은 HTTPS 주소여야 합니다. 로컬 개발 주소만 HTTP를 허용합니다.');
}
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('PLATFORM_ADMIN_EMAIL 형식이 올바르지 않습니다.');
if (displayName.length < 1 || displayName.length > 80) throw new Error('PLATFORM_ADMIN_NAME은 1~80자여야 합니다.');
const redirect = new URL(inviteRedirectUrl);
if (redirect.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(redirect.hostname)) {
  throw new Error('PLATFORM_ADMIN_INVITE_REDIRECT_URL은 HTTPS 주소여야 합니다. 로컬 개발 주소만 HTTP를 허용합니다.');
}
if (redirect.username || redirect.password || redirect.pathname !== '/auth/confirm' || redirect.searchParams.get('next') !== '/reset-password') {
  throw new Error('PLATFORM_ADMIN_INVITE_REDIRECT_URL은 /auth/confirm?next=/reset-password 주소여야 합니다.');
}

const client = createClient(url, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
});

async function findUserByEmail() {
  const perPage = 200;
  for (let page = 1; page <= 100; page += 1) {
    const { data, error } = await client.auth.admin.listUsers({ page, perPage });
    if (error) throw new Error(`기존 인증 계정을 확인하지 못했습니다: ${error.message}`);
    const found = data.users.find((user) => user.email?.toLowerCase() === email);
    if (found) return found;
    if (data.users.length < perPage) return null;
  }
  throw new Error('인증 사용자 목록이 너무 커서 관리자 이메일을 안전하게 확인하지 못했습니다.');
}

let user = await findUserByEmail();
let created = false;

if (user) {
  if (!user.email_confirmed_at) {
    throw new Error('확인 대기 중인 기존 초대 계정이 있습니다. 새 초대를 중복 발송하지 않았습니다. Supabase Auth에서 초대를 재발송하거나 해당 계정을 정리한 뒤 다시 실행하세요.');
  }
  process.stdout.write('기존 인증 계정을 사용합니다. 초대를 새로 발송하지 않습니다.\n');
} else {
  const result = await client.auth.admin.inviteUserByEmail(email, {
    data: { name: displayName },
    redirectTo: redirect.toString(),
  });
  if (result.error || !result.data.user) {
    throw new Error(`관리자 초대 메일을 발송하지 못했습니다: ${result.error?.message ?? 'unknown error'}`);
  }
  user = result.data.user;
  created = true;
}

const { data, error } = await client.rpc('bootstrap_platform_admin', {
  p_user_id: user.id,
  p_display_name: displayName,
});

if (error) {
  if (created) {
    const cleanup = await client.auth.admin.deleteUser(user.id);
    if (cleanup.error) {
      process.stderr.write('주의: 이번 실행에서 만든 인증 계정을 자동 정리하지 못했습니다. Supabase Auth에서 확인하세요.\n');
    }
  }
  throw new Error(`플랫폼 관리자 권한을 등록하지 못했습니다: ${error.message}`);
}

process.stdout.write(`플랫폼 관리자 준비 완료: ${data.email}\n`);
process.stdout.write('초대 메일에서 비밀번호를 설정한 뒤 첫 로그인에서 인증 앱(TOTP)을 등록해야 합니다. service_role 키는 앱 환경에 남기지 마세요.\n');
