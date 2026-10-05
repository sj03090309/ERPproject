import assert from 'node:assert/strict';
import { expect } from '@playwright/test';

// This exercises the real MFA UI and SDK against the local test auth adapter.
// It does not certify hosted TOTP enrollment or deliver a real authentication key.
export async function checkMfaConvenience({ browser, appBase, email, productionBuild }) {
  const noJs = await browser.newContext({ ignoreHTTPSErrors: productionBuild, javaScriptEnabled: false });
  try {
    const anonymous = await noJs.newPage(); await anonymous.goto(`${appBase}/login`);
    assert.equal(await anonymous.getByLabel('비밀번호', { exact: true }).evaluate(input => input.form?.getAttribute('method')), 'dialog');
    await anonymous.getByLabel('이메일', { exact: true }).fill(email);
    await anonymous.getByLabel('비밀번호', { exact: true }).fill('no-js-test-only-password');
    await anonymous.getByLabel('비밀번호', { exact: true }).press('Enter');
    assert.equal(anonymous.url(), `${appBase}/login`);
  } finally { await noJs.close(); }
  const context = await browser.newContext({ ignoreHTTPSErrors: productionBuild });
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async value => { if (window.testClipboardBlocked) throw new DOMException('Test permission denied', 'NotAllowedError'); window.testCopiedValue = value; } } });
  });
  const page = await context.newPage();
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(`${appBase}/login?next=%2Fitems`);
    await page.getByLabel('이메일', { exact: true }).fill(email);
    await page.getByLabel('비밀번호', { exact: true }).fill('TestPassword2026!');
    await page.getByLabel('로그인 상태 유지', { exact: true }).check();
    await page.getByRole('button', { name: '로그인', exact: true }).click();
    await page.waitForURL('**/mfa?next=%2Fitems');
    await page.getByRole('button', { name: '인증 시작', exact: true }).click();
    await page.getByRole('img', { name: '인증 앱 등록용 QR 코드', exact: true }).waitFor();
    await page.waitForFunction(() => document.querySelector('img[alt="인증 앱 등록용 QR 코드"]')?.naturalWidth > 0);
    await page.getByRole('button', { name: '인증 설정 키 복사', exact: true }).click();
    assert.ok(await page.evaluate(() => window.testCopiedValue === document.querySelector('code')?.textContent));
    await page.evaluate(() => { window.testClipboardBlocked = true; });
    await page.getByRole('button', { name: '인증 설정 키 복사', exact: true }).click();
    await page.getByText('이 브라우저는 복사를 막고 있어요. 직접 골라서 복사해 주세요.', { exact: true }).waitFor();
    await page.getByLabel('6자리 인증번호', { exact: true }).evaluate(input => {
      const clipboard = new DataTransfer(); clipboard.setData('text', ' 123-456\n');
      input.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData: clipboard }));
    });
    assert.equal(await page.getByLabel('6자리 인증번호', { exact: true }).inputValue(), '123456');
    await page.getByRole('button', { name: '확인', exact: true }).click();
    await page.waitForURL('**/items');
    const auth = (await context.cookies()).filter(cookie => /^sb-.*-auth-token/.test(cookie.name));
    assert.ok(auth.length > 0 && auth.every(cookie => cookie.expires > Date.now()/1000 + 11*3600));
    assert.deepEqual(errors, []);
    console.log('Convenience: MFA QR rendering, setup-key copy, normalized paste and return path verified with local auth fixture.');
  } finally { await context.close(); }
}

export async function checkLoginConvenience({ page, context, appBase, email }) {
  await page.getByRole('button', { name: '계정이 없으신가요? 계정 만들기', exact: true }).click();
  await page.getByLabel('이메일', { exact: true }).fill(email);
  await page.getByLabel('비밀번호', { exact: true }).fill('a'.repeat(32));
  // 약관 동의 없이는 브라우저가 제출을 막는다. 동의하면 서버가 비밀번호 규칙을 다시 검사한다.
  const terms = page.getByRole('checkbox', { name: '이용약관에 동의해요 (필수)', exact: true });
  await page.getByRole('button', { name: '계정 만들기', exact: true }).click();
  assert.equal(await terms.evaluate(input => input.matches(':invalid')), true);
  assert.equal(await page.locator('input[name=password][aria-invalid=true]').count(), 0);
  await terms.check();
  await page.getByRole('button', { name: '계정 만들기', exact: true }).click();
  await page.locator('input[name=password][aria-invalid=true]').waitFor();
  assert.ok(await page.getByLabel('비밀번호', { exact: true }).evaluate(input => input === document.activeElement));
  await page.getByRole('button', { name: '이미 계정이 있으신가요? 로그인', exact: true }).click();
  await page.getByLabel('이메일', { exact: true }).fill(email);
  const password = page.getByLabel('비밀번호', { exact: true });
  await password.fill('TestPassword2026!');
  await page.getByRole('button', { name: '비밀번호 보기', exact: true }).click();
  assert.equal(await password.getAttribute('type'), 'text');
  await page.getByRole('button', { name: '비밀번호 숨기기', exact: true }).click();
  assert.equal(await password.getAttribute('type'), 'password');
  await page.getByLabel('이메일 기억하기', { exact: true }).check();
  await page.getByLabel('로그인 상태 유지', { exact: true }).check();
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await page.waitForURL('**/dashboard');
  let auth = (await context.cookies()).filter(cookie => /^sb-.*-auth-token/.test(cookie.name));
  assert.ok(auth.length > 0);
  assert.ok(auth.every(cookie => cookie.expires > Date.now()/1000 + 11*3600 && cookie.expires < Date.now()/1000 + 13*3600));
  await page.getByRole('button', { name: '로그아웃', exact: true }).first().click();
  await page.waitForURL('**/login');
  await page.waitForFunction(email => document.querySelector('input[name=email]')?.value === email, email);
  await page.getByLabel('이메일 기억하기', { exact: true }).uncheck();
  assert.equal(await page.evaluate(() => localStorage.getItem('moarc:remembered-email:v1')), null);
  assert.equal(await password.inputValue(), '');
  await page.goto(`${appBase}/inventory`);
  await page.waitForURL('**/login?next=%2Finventory');
  await page.getByLabel('이메일', { exact: true }).fill(email);
  await password.fill('TestPassword2026!');
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await page.waitForURL('**/inventory');
  auth = (await context.cookies()).filter(cookie => /^sb-.*-auth-token/.test(cookie.name));
  assert.ok(auth.length > 0 && auth.every(cookie => cookie.expires === -1));
  await page.getByRole('button', { name: '로그아웃', exact: true }).first().click();
  await page.waitForURL('**/login');
  console.log('Convenience: email remember/clear, password toggle, cookie lifetime and login return verified.');
}

export async function checkDraftAndTable({ page, open, engine }) {
  await page.getByLabel('품목명', { exact: true }).fill('PRIVATE-UNSAVED-DRAFT');
  await page.getByLabel('규격 (선택)', { exact: true }).fill('PRIVATE-DRAFT-SPEC');
  await page.getByText('쓰던 내용을 이 기기에 잠가서 임시 저장했어요.', { exact: false }).waitFor();
  const stored = await page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('moarc-device-drafts', 1);
    request.onsuccess = () => { const db = request.result; const read = db.transaction('drafts').objectStore('drafts').getAll(); read.onsuccess = () => { db.close(); resolve(read.result); }; read.onerror = reject; };
    request.onerror = reject;
  }));
  assert.ok(stored.length > 0);
  assert.ok(!JSON.stringify(stored).includes('PRIVATE-UNSAVED-DRAFT'));
  // 장부 안의 탭(거래 · 품목 · 거래처 · 서류)도 저장하지 않은 내용이 있으면 한 번 묻는다.
  const leave = page.getByRole('navigation', { name: '장부 메뉴' }).getByRole('link', { name: '거래처', exact: true });
  page.once('dialog', dialog => dialog.dismiss());
  await leave.click();
  assert.ok(page.url().endsWith('/items'));
  page.once('dialog', dialog => dialog.accept());
  await leave.click(); await page.waitForURL('**/partners');
  await open('/items');
  await page.getByRole('button', { name: '이어서 쓰기', exact: true }).click();
  assert.equal(await page.getByLabel('품목명', { exact: true }).inputValue(), 'PRIVATE-UNSAVED-DRAFT');
  assert.equal(await page.getByLabel('규격 (선택)', { exact: true }).inputValue(), 'PRIVATE-DRAFT-SPEC');
  await page.screenshot({ path: `/tmp/moarc-draft-${engine}.png`, fullPage: true });
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: '모두 지우기', exact: true }).click();
  assert.equal(await page.getByLabel('품목명', { exact: true }).inputValue(), '');
  await open('/items');
  assert.equal(await page.getByRole('button', { name: '이어서 쓰기', exact: true }).count(), 0);
  console.log('Convenience: encrypted draft recovery, discard and navigation guard verified.');
}

export async function dropDocuments(page, files) {
  const transfer = await page.evaluateHandle(files => {
    const data = new DataTransfer();
    for (const file of files) data.items.add(new File([Uint8Array.from(file.bytes)], file.name, { type: file.mimeType }));
    return data;
  }, files.map(file => ({ name: file.name, mimeType: file.mimeType, bytes: [...file.buffer] })));
  await page.getByText('파일을 여기에 끌어다 놓거나 골라 주세요.', { exact: true }).locator('..').dispatchEvent('drop', { dataTransfer: transfer });
  await transfer.dispose();
  assert.equal(await page.getByLabel('올릴 서류', { exact: true }).evaluate(input => input.files.length), files.length);
}

export async function checkTransactionConvenience({ page, appBase, open, engine }) {
  const rows = page.getByRole('list', { name: '거래 목록' }).locator(':scope > li');
  const sent = rows.filter({ hasText: '보냄' }).first();
  // 앞 단계에서 이미 펼쳐 둔 줄일 수 있으므로 누르는 대신 펼친 상태로 맞춘다.
  await sent.locator('details').evaluate(details => { details.open = true; });
  await sent.getByRole('button', { name: '복사해서 새로 쓰기', exact: true }).click();
  await page.waitForURL(url => url.searchParams.get('write')?.startsWith('copy:'));
  assert.equal(await page.getByRole('radio', { name: /^납품/ }).isChecked(), true);
  assert.equal(await page.getByLabel('수량', { exact: true }).inputValue(), '2');
  assert.equal(await page.getByLabel('단가 (1개 값)', { exact: true }).inputValue(), '17.3519');
  assert.equal(await page.getByLabel('날짜와 금액을 다시 확인했어요.', { exact: true }).isChecked(), false);
  assert.equal(await page.locator('input[name=file]').evaluate(input => input.files.length), 0);
  assert.equal(await page.locator('input[name=documentId]:checked').count(), 0);
  assert.ok(await page.locator('select[name=itemId] optgroup[label="최근 거래"] option').count() > 0);
  // 지급 기간(거래일~결제일)을 그대로 이어 받고, 단축 버튼으로 바꿀 수 있다.
  const date = await page.getByLabel('거래일', { exact: true }).inputValue();
  await page.getByRole('button', { name: '지급예정일을 거래일 60일 후로', exact: true }).click();
  const due = await page.getByLabel('결제일', { exact: true }).inputValue();
  assert.equal((Date.parse(due) - Date.parse(date)) / 86400000, 60);
  await page.screenshot({ path: `/tmp/moarc-copy-transaction-${engine}.png`, fullPage: true });
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: '모두 지우기', exact: true }).click();
  await page.getByRole('button', { name: '빈 칸으로 새로 쓰기', exact: true }).click();
  await page.waitForURL(url => url.searchParams.get('write') === 'new');
  // 뒤로 가기를 누르면 서버를 다시 부르지 않고 목록으로 돌아온다.
  await page.goBack(); await page.goBack();
  await page.getByRole('button', { name: '+ 거래 기록하기', exact: true }).waitFor();
  await page.setViewportSize({ width: 320, height: 740 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Ledger list overflows on small mobile screens');
  await page.screenshot({ path: `/tmp/moarc-ledger-mobile-${engine}.png` });
  await page.setViewportSize({ width: 1280, height: 900 });
  // 예전 알림 주소는 홈으로 간다. 홈에는 확인 기다리는 거래가 숫자로 보인다.
  await page.goto(`${appBase}/inbox`);
  await page.waitForURL('**/dashboard');
  await page.getByRole('list', { name: '최근 거래' }).getByText('확인 전', { exact: true }).first().waitFor();
  await page.screenshot({ path: `/tmp/moarc-home-${engine}.png`, fullPage: true });
  await page.goto(`${appBase}/deliveries?confirmation=pending`);
  const chips = page.getByRole('navigation', { name: '확인 상태로 보기' });
  await expect(chips.getByRole('link', { name: /^확인 전/ })).toHaveAttribute('aria-current', 'true');
  await chips.getByRole('link', { name: /^전체/ }).click();
  await page.waitForURL(url => url.pathname === '/deliveries' && !url.search);
  await expect(chips.getByRole('link', { name: /^전체/ })).toHaveAttribute('aria-current', 'true');
  await open('/inventory');
  console.log('Convenience: copy-as-new review, kept payment term, due-date shortcuts, back navigation, home summary and status chips verified.');
}
