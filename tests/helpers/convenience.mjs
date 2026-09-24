import assert from 'node:assert/strict';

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
    await page.getByLabel('개인 기기에서 로그인 유지', { exact: true }).check();
    await page.getByRole('button', { name: '로그인', exact: true }).click();
    await page.waitForURL('**/mfa?next=%2Fitems');
    await page.getByRole('button', { name: '인증 시작', exact: true }).click();
    await page.getByRole('img', { name: '인증 앱 등록용 QR 코드', exact: true }).waitFor();
    await page.waitForFunction(() => document.querySelector('img[alt="인증 앱 등록용 QR 코드"]')?.naturalWidth > 0);
    await page.getByRole('button', { name: '인증 설정 키 복사', exact: true }).click();
    assert.ok(await page.evaluate(() => window.testCopiedValue === document.querySelector('code')?.textContent));
    await page.evaluate(() => { window.testClipboardBlocked = true; });
    await page.getByRole('button', { name: '인증 설정 키 복사', exact: true }).click();
    await page.getByText('복사를 허용하지 않은 브라우저입니다. 값을 직접 선택해 복사해 주세요.', { exact: true }).waitFor();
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
  await page.getByLabel('이 기기에 이메일 기억하기', { exact: true }).check();
  await page.getByLabel('개인 기기에서 로그인 유지', { exact: true }).check();
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await page.waitForURL('**/dashboard');
  let auth = (await context.cookies()).filter(cookie => /^sb-.*-auth-token/.test(cookie.name));
  assert.ok(auth.length > 0);
  assert.ok(auth.every(cookie => cookie.expires > Date.now()/1000 + 11*3600 && cookie.expires < Date.now()/1000 + 13*3600));
  await page.getByRole('button', { name: '로그아웃', exact: true }).click();
  await page.waitForURL('**/login');
  await page.waitForFunction(email => document.querySelector('input[name=email]')?.value === email, email);
  await page.getByLabel('이 기기에 이메일 기억하기', { exact: true }).uncheck();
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
  await page.getByRole('button', { name: '로그아웃', exact: true }).click();
  await page.waitForURL('**/login');
  console.log('Convenience: email remember/clear, password toggle, cookie lifetime and login return verified.');
}

export async function checkDraftAndTable({ page, open, engine }) {
  await page.getByLabel('품목명', { exact: true }).fill('PRIVATE-UNSAVED-DRAFT');
  await page.getByLabel('규격', { exact: true }).fill('PRIVATE-DRAFT-SPEC');
  await page.getByText('작성 중인 내용을 이 기기에 암호화해 임시 저장했습니다.', { exact: false }).waitFor();
  const stored = await page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('moarc-device-drafts', 1);
    request.onsuccess = () => { const db = request.result; const read = db.transaction('drafts').objectStore('drafts').getAll(); read.onsuccess = () => { db.close(); resolve(read.result); }; read.onerror = reject; };
    request.onerror = reject;
  }));
  assert.ok(stored.length > 0);
  assert.ok(!JSON.stringify(stored).includes('PRIVATE-UNSAVED-DRAFT'));
  const leave = page.getByRole('navigation', { name: '주요 메뉴' }).filter({ visible: true }).getByRole('link', { name: '거래처', exact: true });
  page.once('dialog', dialog => dialog.dismiss());
  await leave.click();
  assert.ok(page.url().endsWith('/items'));
  page.once('dialog', dialog => dialog.accept());
  await leave.click(); await page.waitForURL('**/partners');
  await open('/items');
  await page.getByRole('button', { name: '이어서 작성', exact: true }).click();
  assert.equal(await page.getByLabel('품목명', { exact: true }).inputValue(), 'PRIVATE-UNSAVED-DRAFT');
  assert.equal(await page.getByLabel('규격', { exact: true }).inputValue(), 'PRIVATE-DRAFT-SPEC');
  await page.screenshot({ path: `/tmp/moarc-draft-${engine}.png`, fullPage: true });
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: '입력 초기화', exact: true }).click();
  assert.equal(await page.getByLabel('품목명', { exact: true }).inputValue(), '');
  await page.getByText('표 표시 설정', { exact: true }).click();
  await page.getByLabel('코드 열 표시', { exact: true }).uncheck();
  await page.getByRole('button', { name: '규격 열 앞으로', exact: true }).click();
  await page.getByLabel('표시 행 수', { exact: true }).selectOption('10');
  await open('/items');
  assert.equal(await page.getByRole('columnheader', { name: '코드', exact: true }).count(), 0);
  assert.deepEqual(await page.getByRole('columnheader').allTextContents(), ['품목', '규격', '단위']);
  assert.equal(await page.getByLabel('표시 행 수', { exact: true }).inputValue(), '10');
  assert.equal(await page.getByRole('button', { name: '이어서 작성', exact: true }).count(), 0);
  await page.getByText('표 표시 설정', { exact: true }).click();
  await page.getByRole('button', { name: '기본 표시로 되돌리기', exact: true }).click();
  await page.getByText('표 표시 설정', { exact: true }).click();
  console.log('Convenience: encrypted draft recovery, discard, navigation guard and scoped table preferences verified.');
}

export async function dropDocuments(page, files) {
  const transfer = await page.evaluateHandle(files => {
    const data = new DataTransfer();
    for (const file of files) data.items.add(new File([Uint8Array.from(file.bytes)], file.name, { type: file.mimeType }));
    return data;
  }, files.map(file => ({ name: file.name, mimeType: file.mimeType, bytes: [...file.buffer] })));
  await page.getByText('파일을 여기에 끌어놓거나 선택하세요.', { exact: true }).locator('..').dispatchEvent('drop', { dataTransfer: transfer });
  await transfer.dispose();
  assert.equal(await page.getByLabel('기기에 보관할 원본', { exact: true }).evaluate(input => input.files.length), files.length);
}

export async function checkTransactionConvenience({ page, appBase, open, engine }) {
  await page.getByRole('button', { name: '이 거래로 새로 작성', exact: true }).first().click();
  assert.equal(await page.getByLabel('구분', { exact: true }).inputValue(), 'outbound');
  assert.equal(await page.getByLabel('수량', { exact: true }).inputValue(), '2');
  assert.equal(await page.getByLabel('단가', { exact: true }).inputValue(), '17.3519');
  assert.equal(await page.getByLabel('새 거래의 날짜와 금액을 확인했습니다.', { exact: true }).isChecked(), false);
  assert.equal(await page.locator('input[name=file]').evaluate(input => input.files.length), 0);
  assert.equal(await page.locator('input[name=documentId]:checked').count(), 0);
  assert.ok(await page.locator('select[name=itemId] optgroup[label="최근 사용"] option').count() > 0);
  await page.screenshot({ path: `/tmp/moarc-copy-transaction-${engine}.png`, fullPage: true });
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: '입력 초기화', exact: true }).click();
  await page.getByRole('button', { name: '빈 양식으로 전환', exact: true }).click();
  const shortcuts = page.getByText('빠른 이동').filter({ visible: true });
  await shortcuts.click();
  await page.getByRole('button', { name: '☆ 이 화면 즐겨찾기', exact: true }).filter({ visible: true }).click();
  await page.getByRole('button', { name: '★ 즐겨찾기에서 빼기', exact: true }).filter({ visible: true }).waitFor();
  await shortcuts.click();
  await page.setViewportSize({ width: 320, height: 740 });
  await shortcuts.click();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Quick navigation overflows on small mobile screens');
  await page.screenshot({ path: `/tmp/moarc-shortcuts-mobile-${engine}.png` });
  await shortcuts.click();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${appBase}/inbox`);
  await page.getByText('상대방 확인을 기다리고 있어요', { exact: true }).waitFor();
  await page.screenshot({ path: `/tmp/moarc-inbox-${engine}.png`, fullPage: true });
  await page.getByRole('link', { name: '거래 보기', exact: true }).click();
  await page.waitForURL('**/deliveries?confirmation=pending');
  await page.getByRole('link', { name: '필터 해제', exact: true }).waitFor();
  await page.goto(`${appBase}/dashboard`);
  await page.goto(`${appBase}/deliveries`);
  await page.waitForURL('**/deliveries?confirmation=pending');
  await page.getByRole('link', { name: '필터 해제', exact: true }).click();
  await page.waitForURL('**/deliveries');
  await open('/inventory');
  console.log('Convenience: duplicate-as-new review, recent choices, favorites, live inbox and saved filters verified.');
}
