import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';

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
    // 화면이 켜지기(하이드레이션) 전에 누르면 이동하지 않고 입력값도 지워진다. 느린 기기·CI 에서는 입력부터 다시 한다.
    await expect(async () => {
      await page.getByLabel('이메일', { exact: true }).fill(email);
      await page.getByLabel('비밀번호', { exact: true }).fill('TestPassword2026!');
      await page.getByLabel('로그인 상태 유지', { exact: true }).check();
      await page.getByRole('button', { name: '로그인', exact: true }).click();
      await page.waitForURL('**/mfa?next=%2Fitems', { timeout: 8000 });
    }).toPass({ timeout: 45000 });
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
  // 지우기는 IndexedDB 에 비동기로 끝난다. 운영 빌드는 다음 화면이 빨리 와서 지우기가 끝나기 전에 문서를 내릴 수 있으니
  // 실제로 지워진 것을 본 뒤 새로 연다(사람은 이 몇 ms 사이에 다시 열지 못한다).
  await page.waitForFunction(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('moarc-device-drafts', 1);
    request.onsuccess = () => { const db = request.result; const read = db.transaction('drafts').objectStore('drafts').getAllKeys(); read.onsuccess = () => { db.close(); resolve(!read.result.some(key => String(key).endsWith(':items'))); }; read.onerror = reject; };
    request.onerror = reject;
  }), undefined, { timeout: 5000 });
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

/**
 * 구매기업 '모두 맞아요': 확인 전 받은 거래가 여러 건이면 건수·합계·기간을 다시 보여 주고, 하나씩 확인 요청을 보낸다.
 * 서버 응답은 이 시험 안에서만 흉내 낸다(실제 DB 에 가짜 확인을 남기지 않는다).
 */
export async function checkBulkConfirm({ page, appBase, buyerCompany }) {
  const supplier = randomUUID();
  const event = (amount, day) => ({ id: randomUUID(), supplier_id: supplier, buyer_id: buyerCompany, supplier_number: '8881112222', buyer_number: '9992223331',
    amount, delivered_on: day, due_on: '2099-12-31', previous_id: null, reason_code: 'initial', document_hash: 'a'.repeat(64), evidence_hashes: [],
    created_by: randomUUID(), created_at: `${day}T00:00:00Z`, event_hash: 'b'.repeat(64) });
  const events = [event('1000.0000', '2026-09-01'), event('2000.5000', '2026-09-02'), event('3000.0000', '2026-09-03')];
  const decisions = [];
  const fixture = async route => {
    const body = route.request().postDataJSON();
    if (body?.operation === 'state') return route.fulfill({ json: { events, decisions } });
    if (body?.operation === 'decide') {
      decisions.push({ event_id: body.payload.eventId, decision: body.payload.decision, reason_code: body.payload.reasonCode, decided_at: new Date().toISOString(), actor_id: randomUUID() });
      return route.fulfill({ json: { ok: true } });
    }
    return route.continue();
  };
  await page.route('**/api/workspace', fixture);
  try {
    await page.goto(`${appBase}/deliveries`);
    const bulk = page.getByRole('group', { name: '한 번에 확인' });
    await expect(bulk).toContainText('확인 전 3건');
    await expect(bulk).toContainText('6,000.5원');
    let prompt = '';
    page.once('dialog', dialog => { prompt = dialog.message(); void dialog.dismiss(); });
    await bulk.getByRole('button', { name: '3건 모두 맞아요', exact: true }).click();
    assert.match(prompt, /확인 전 거래 3건이 모두 받은 내용과 맞나요\?[\s\S]*합계 6,000\.5원 · 공급 회사 1곳[\s\S]*2026-09-01 ~ 2026-09-03[\s\S]*바꿀 수 없어요/);
    assert.equal(decisions.length, 0, 'Cancelling the bulk confirmation recorded a decision');
    page.once('dialog', dialog => void dialog.accept());
    await bulk.getByRole('button', { name: '3건 모두 맞아요', exact: true }).click();
    await page.getByText('3건을 확인했어요. 공급 회사에 알려 드렸어요.', { exact: true }).waitFor();
    assert.deepEqual(decisions.map(row => row.event_id).sort(), events.map(row => row.id).sort());
    assert.ok(decisions.every(row => row.decision === 'confirmed' && row.reason_code === 'accepted'));
    await expect(bulk).toHaveCount(0);
  } finally { await page.unroute('**/api/workspace', fixture); }
  console.log('Convenience: buyer bulk confirmation shows count/total/period, sends one decision per transaction and cancels cleanly.');
}
