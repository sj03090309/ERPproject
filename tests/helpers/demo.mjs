// 체험 모드(/demo): 로그인 없이 세 가지 ERP 기능과 두 회사의 확인 흐름이 끝까지 되는지, 서버를 부르지 않는지 본다.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { isNavigationAbort } from './webkit.mjs';

export async function checkDemo({ browser, engine, appBase, authBase, ignoreHTTPSErrors }) {
  const shots = process.env.NAPUM_SCREENSHOT_DIR;
  const context = await browser.newContext({ ignoreHTTPSErrors, acceptDownloads: true, viewport: { width: 1280, height: 900 }, colorScheme: 'light', locale: 'ko-KR' });
  const page = await context.newPage();
  const errors = [], server = [];
  page.on('pageerror', error => { if (!(engine === 'webkit' && isNavigationAbort(error.message))) errors.push(error.message); });
  // 리눅스 WebKit 은 모르는 viewport 속성(interactive-widget)을 콘솔 오류로 남긴다. 화면 오류가 아니다.
  page.on('console', message => { if (message.type() === 'error' && page.url().includes('/demo') && !message.text().startsWith('Viewport argument key')) errors.push(message.text()); });
  context.on('request', request => { if (request.url().includes('/api/workspace') || request.url().startsWith(authBase)) server.push(request.url()); });
  page.on('dialog', dialog => { void dialog.accept(); });
  const shot = async name => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }); };
  const nav = name => page.getByRole('navigation', { name: '주요 메뉴' }).getByRole('link', { name, exact: true }).click();
  const tab = async name => { await page.getByRole('navigation', { name: '장부 메뉴' }).getByRole('link', { name, exact: true }).click(); };

  await page.goto(`${appBase}/login`);
  await page.getByRole('link', { name: '로그인 없이 체험하기' }).click();
  await expect(page).toHaveURL(`${appBase}/demo`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('할 일이');
  // 로그인 화면은 서비스 공지를 읽는다. 체험 화면에 들어온 뒤의 호출만 센다.
  server.length = 0;
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('할 일이');
  await shot('home');

  await nav('장부');
  await tab('수금');
  await expect(page.getByRole('heading', { name: '받을 돈', exact: true })).toBeVisible();
  await shot('collections');
  const open = page.getByRole('list', { name: '못 받은 거래' }).getByRole('listitem').first();
  await open.locator('summary').click();
  await open.getByLabel('받은 금액').fill('100000');
  await open.getByRole('button', { name: '받았다고 적기' }).click();
  await expect(page.getByText('받은 돈을 적었어요.')).toBeVisible();

  await tab('거래');
  await page.getByRole('link', { name: '파일로 한 번에 등록' }).click();
  await expect(page).toHaveURL(`${appBase}/demo/imports`);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '예시 세금계산서 받기' }).click()]);
  const xml = await readFile(await download.path());
  const invoiceBox = page.getByRole('region', { name: '세금계산서로 등록' });
  await invoiceBox.locator('input[type=file]').setInputFiles({ name: '예시-전자세금계산서.xml', mimeType: 'application/xml', buffer: xml });
  await invoiceBox.getByRole('button', { name: '읽어 보기' }).click();
  await expect(invoiceBox.getByText('이미 적은 납품과 겹쳐 대조용으로만 저장')).toBeVisible();
  await shot('tax-invoice');
  await invoiceBox.getByRole('button', { name: '1건 저장하기' }).click();
  await expect(invoiceBox.getByText('1건을 이 기기에 저장했어요.')).toBeVisible();

  await tab('발주');
  const order = page.getByRole('list', { name: '발주 목록' }).getByRole('listitem').first();
  await expect(order.locator('summary')).toContainText('세금계산서 없음');
  await order.locator('summary').click();
  await order.locator('input[name=invoice]').check();
  await order.getByRole('button', { name: '연결 저장' }).click();
  await expect(order.locator('summary')).toContainText('일치');
  await order.scrollIntoViewIfNeeded();
  await shot('orders');

  // 겹친 계산서는 새 줄이 되지 않고, 짝지은 납품의 받을 돈에 세액이 더해진다.
  await tab('수금');
  const receivable = page.getByRole('list', { name: '못 받은 거래' }).getByRole('listitem');
  await expect(receivable.filter({ hasText: '3,960,000원' })).toHaveCount(1);
  await expect(receivable.filter({ hasText: '3,600,000원' })).toHaveCount(0);

  await nav('홈');
  await page.getByRole('region', { name: '월별 납품' }).locator('a.chart-column').last().click();
  await expect(page).toHaveURL(new RegExp(`^${appBase}/demo/deliveries\\?from=`));
  await nav('장부');

  await tab('거래');
  await page.getByRole('button', { name: '+ 거래 기록하기' }).click();
  await expect(page).toHaveURL(`${appBase}/demo/inventory?write=new`);
  await page.getByLabel('거래처').selectOption({ label: '대성모빌리티(주)' });
  await page.getByLabel('품목').selectOption({ label: '브레이크 패드' });
  await page.getByLabel('수량').fill('7');
  await page.getByLabel('단가 (1개 값)').fill('12000');
  await page.getByRole('button', { name: '저장하기' }).click();
  await expect(page.getByText('저장하고 상대 회사에 보냈어요.', { exact: false })).toBeVisible();

  await page.getByRole('button', { name: '납품받는 회사' }).click();
  await expect(page).toHaveURL(`${appBase}/demo/deliveries`);
  const waiting = page.getByRole('list', { name: '거래 목록' }).getByRole('listitem').filter({ hasText: '84,000원' });
  await waiting.locator('summary').click();
  await waiting.getByRole('button', { name: '맞아요', exact: true }).click();
  await expect(page.getByText('확인했어요. 공급 회사에 알려 드렸어요.')).toBeVisible();
  await shot('buyer-confirm');

  await page.getByRole('button', { name: '납품하는 회사' }).click();
  await nav('제출 서류');
  await page.getByRole('button', { name: '모두 고르기' }).click();
  await shot('submission');
  const [archive] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '제출 서류 만들기' }).click()]);
  assert.match(archive.suggestedFilename(), /\.zip$/);

  // 휴대폰 폭: 장부 탭이 여섯 개여도 가로로 넘치지 않아야 한다.
  await nav('장부');
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 800 });
    for (const name of ['수금', '발주', '거래']) {
      await tab(name);
      await expect(page.getByRole('navigation', { name: '장부 메뉴' }).getByRole('link', { name, exact: true })).toHaveAttribute('aria-current', 'page');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(overflow <= 0, `Demo ${name} overflows by ${overflow}px at ${width}px`);
    }
  }
  await tab('수금');
  await shot('mobile-collections');

  assert.deepEqual(server, [], 'Demo mode must not call the gateway or the auth server');
  assert.deepEqual(errors, []);
  await context.close();
  console.log(`Demo mode passed (${engine}): collections, tax invoice XML, three-way match, two-sided confirmation, submission ZIP, 320px, no server calls.`);
}
