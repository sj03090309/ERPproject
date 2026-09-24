import assert from 'node:assert/strict';
import { devices, expect } from '@playwright/test';

const navName = '운영 작업 바로가기';

export async function checkAdminNavigation(page) {
  const nav = page.getByRole('navigation', { name: navName });
  const current = nav.locator('[aria-current="location"]');
  async function selected(label) {
    await expect(current).toHaveCount(1);
    await expect(current).toHaveText(label);
  }
  await nav.getByRole('link', { name: '서비스 상태', exact: true }).click();
  await selected('서비스 상태');
  const colors = await nav.locator('a').evaluateAll(links => links.map(link => getComputedStyle(link).backgroundColor));
  assert.notEqual(colors[0], colors[1], 'The first menu item must lose its active background');
  assert.ok(await page.locator('#service-health').evaluate(section =>
    section.getBoundingClientRect().top >= document.querySelector('.admin-section-nav').getBoundingClientRect().bottom),
  'Sticky navigation must not cover the destination heading');
  await nav.getByRole('link', { name: '기록 무결성', exact: true }).click();
  await selected('기록 무결성');
  await nav.getByRole('link', { name: '운영자 권한', exact: true }).click();
  await selected('운영자 권한');
  await page.goBack();
  await selected('기록 무결성');
  await page.goForward();
  await selected('운영자 권한');
  await page.reload();
  await selected('운영자 권한');
  await page.locator('#service-health').evaluate(section => section.scrollIntoView({ behavior: 'instant' }));
  await selected('서비스 상태');
  await nav.getByRole('link', { name: '사고 대응', exact: true }).focus();
  await page.keyboard.press('Enter');
  await selected('사고 대응');
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
}

async function noOverflow(page, label) {
  const layout = await page.evaluate(() => ({
    width: innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
    visualWidth: visualViewport?.width,
    offenders: [...document.querySelectorAll('body *')]
      .filter(element => !element.closest('.ui-table') && element.getBoundingClientRect().right > innerWidth && element.getBoundingClientRect().width > 0)
      .slice(0, 20).map(element => ({ tag: element.tagName, class: element.className, width: element.getBoundingClientRect().width, right: element.getBoundingClientRect().right, text: element.textContent.slice(0, 60) })),
  }));
  if (layout.scrollWidth > layout.width) await page.screenshot({ path: '/tmp/erp-mobile-overflow.png' });
  assert.ok(layout.scrollWidth <= layout.width, `${label} overflows horizontally: ${JSON.stringify(layout)}`);
}

async function touchTarget(locator) {
  const bounds = await locator.boundingBox();
  assert.ok(bounds && bounds.width >= 44 && bounds.height >= 44, `Touch target is smaller than 44px: ${JSON.stringify(bounds)}`);
}

async function readableInput(locator) {
  assert.ok(await locator.evaluate(element => parseFloat(getComputedStyle(element).fontSize) >= 16), 'Mobile form text can cause iOS focus zoom');
}

// Browser-engine/device emulation only; this cannot emulate a physical OS keyboard.
export async function checkMobileUI({ browser, engine, appBase, ignoreHTTPSErrors, customerState, adminState }) {
  const descriptor = devices[engine === 'webkit' ? 'iPhone 13' : 'Pixel 7'];
  const errors = [];
  const customer = await browser.newContext({ ...descriptor, ignoreHTTPSErrors, storageState: customerState });
  const admin = await browser.newContext({ ...descriptor, ignoreHTTPSErrors, storageState: adminState });
  try {
    const page = await customer.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${appBase}/dashboard`);
    await page.getByRole('heading', { name: '업무 현황', exact: true }).waitFor();
    // macOS WebKit emulates touch/pointer media and tap events while reporting
    // maxTouchPoints=0, so verify the actual input mode and event instead.
    assert.ok(await page.evaluate(() => matchMedia('(pointer: coarse)').matches && matchMedia('(hover: none)').matches));
    const viewport = await page.locator('meta[name="viewport"]').getAttribute('content');
    assert.match(viewport, /width=device-width/);
    assert.doesNotMatch(viewport, /user-scalable=no|maximum-scale=1(?:,|$)/);
    const menu = page.locator('.mobile-navigation');
    await touchTarget(menu.locator('summary'));
    await page.goto(`${appBase}/settings`);
    await page.getByRole('button', { name: '다크 모드', exact: true }).filter({ visible: true }).evaluate(element => element.scrollIntoView());
    await touchTarget(page.getByRole('button', { name: '다크 모드', exact: true }).filter({ visible: true }));
    await page.goto(`${appBase}/dashboard`);
    await page.evaluate(() => document.addEventListener('touchstart', () => {
      document.documentElement.dataset.testTouchReceived = 'true';
    }, { once: true, passive: true }));
    await menu.locator('summary').tap();
    await expect(page.locator('html')).toHaveAttribute('data-test-touch-received', 'true');
    await menu.getByRole('link', { name: '품목', exact: true }).tap();
    await page.waitForURL('**/items');
    await expect(menu).not.toHaveAttribute('open');
    const passphrase = page.getByLabel('보관함 암구문');
    await readableInput(passphrase);
    await passphrase.fill('mobile-fixture-private-passphrase-2026!');
    await page.getByRole('button', { name: /^(보관함 열기|새 빈 보관함 만들기)$/ }).tap();
    await page.getByLabel('품목명').waitFor();
    await readableInput(page.getByLabel('품목명'));
    await page.getByLabel('품목명').tap();
    await expect(page.getByLabel('품목명')).toBeFocused();
    await noOverflow(page, `${engine} item form`);
    const table = page.locator('.ui-table').first();
    assert.ok(await table.evaluate(element => { element.scrollLeft = 120; return element.scrollLeft > 0; }), 'Wide tables must scroll inside their container');
    await page.setViewportSize({ width: 320, height: 568 });
    for (const path of ['/items', '/partners', '/inventory', '/evidence']) {
      await page.goto(appBase + path);
      await page.getByLabel('보관함 암구문').fill('mobile-fixture-private-passphrase-2026!');
      await page.getByRole('button', { name: /^(보관함 열기|새 빈 보관함 만들기)$/ }).tap();
      await page.getByRole('button', { name: '암호화해 저장', exact: true }).waitFor();
      await noOverflow(page, `${engine} ${path} 320px`);
      if (path === '/inventory') await readableInput(page.getByLabel('거래일', { exact: true }));
      if (path === '/evidence') await readableInput(page.getByLabel('기기에 보관할 원본'));
    }
    // Rotation, smaller phones, and tablet widths, without launching more browsers.
    await page.goto(`${appBase}/dashboard`);
    for (const viewport of [{ width: 320, height: 568 }, { width: 375, height: 667 }, { width: 844, height: 390 }, { width: 768, height: 1024 }]) {
      await page.setViewportSize(viewport);
      await noOverflow(page, `${engine} customer ${viewport.width}`);
      await menu.locator('summary').tap();
      await touchTarget(menu.getByRole('link', { name: '홈', exact: true }));
      await menu.getByRole('link', { name: '홈', exact: true }).tap();
      await expect(menu).not.toHaveAttribute('open');
      await page.waitForLoadState('networkidle');
    }
    await page.setViewportSize({ width: 390, height: 844 });
    const trend = page.getByRole('region', { name: '납품 추이', exact: true });
    await trend.getByRole('button', { name: '월별', exact: true }).waitFor();
    await touchTarget(trend.getByRole('button', { name: '월별', exact: true }));
    await trend.getByRole('button', { name: '월별', exact: true }).tap();
    await expect(trend.getByRole('button', { name: '월별', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await trend.getByRole('link').last().tap();
    await page.waitForURL(url => url.pathname === '/deliveries' && url.searchParams.has('from') && url.searchParams.has('to'));
    await expect(page.getByRole('status').filter({ hasText: '납품일' })).toBeVisible();
    await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(2);
    await page.waitForLoadState('networkidle');
    await noOverflow(page, `${engine} chart-filtered deliveries`);
    await page.goto(`${appBase}/financing`);
    const due = page.getByRole('region', { name: '지급예정일별 등록 금액', exact: true });
    await due.getByRole('button', { name: /기준일 이전/ }).tap();
    await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(0);
    await page.setViewportSize({ width: 320, height: 568 });
    await noOverflow(page, `${engine} due chart at 320px`);
    await page.goto(`${appBase}/dashboard`);
    await trend.getByRole('button', { name: '월별', exact: true }).waitFor();
    await noOverflow(page, `${engine} loaded charts at 320px`);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: `/tmp/erp-charts-${engine}-mobile.png`, fullPage: true });
    await page.screenshot({ path: `/tmp/erp-mobile-${engine}-customer.png` });

    const operator = await admin.newPage();
    operator.on('pageerror', error => errors.push(error.message));
    await operator.goto(`${appBase}/platform-admin`);
    await checkAdminNavigation(operator);
    const nav = operator.getByRole('navigation', { name: navName });
    for (const viewport of [{ width: 320, height: 568 }, { width: 375, height: 667 }, { width: 844, height: 390 }, { width: 768, height: 1024 }]) {
      await operator.setViewportSize(viewport);
      await noOverflow(operator, `${engine} administrator ${viewport.width}`);
      const actionBounds = await operator.locator('.admin-header-actions > a, .admin-header-actions > form > button').evaluateAll(elements => elements.map(element => {
        const style = getComputedStyle(element);
        return { width: element.clientWidth, contentWidth: element.scrollWidth, whiteSpace: style.whiteSpace };
      }));
      assert.ok(actionBounds.every(bounds => bounds.contentWidth <= bounds.width && bounds.whiteSpace === 'nowrap'), `Header actions must fit at ${viewport.width}px: ${JSON.stringify(actionBounds)}`);
      for (const label of ['서비스 상태', '기록 무결성', '운영자 권한', '사고 대응']) {
        const link = nav.getByRole('link', { name: label, exact: true });
        await touchTarget(link);
        await link.tap();
        await expect(nav.locator('[aria-current="location"]')).toHaveText(label);
      }
    }
    await operator.setViewportSize({ width: 390, height: 844 });
    const businessNumber = operator.getByLabel('사업자등록번호');
    await readableInput(businessNumber);
    await expect(businessNumber).toHaveAttribute('inputmode', 'numeric');
    await businessNumber.fill('8881112222');
    await operator.getByLabel('사건번호').fill('SEC-MOBILE-001');
    await operator.getByRole('button', { name: '대상 확인', exact: true }).tap();
    await operator.getByRole('heading', { name: 'supplier', exact: true }).waitFor();
    await noOverflow(operator, `${engine} incident controls`);
    await nav.getByRole('link', { name: '서비스 상태', exact: true }).tap();
    await expect(nav.locator('[aria-current="location"]')).toHaveText('서비스 상태');
    // Also cover keyboard disclosure. In development the Next.js indicator
    // occupies the same bottom-left corner as this footer's closed summary.
    await operator.getByText('화면 표시', { exact: true }).press('Enter');
    await operator.getByRole('button', { name: '다크 모드', exact: true }).tap();
    await expect(operator.locator('html')).toHaveAttribute('data-theme', 'dark');
    await operator.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await expect(operator.locator('html')).not.toHaveAttribute('data-theme-transition');
    await expect(operator.locator('body')).toHaveCSS('background-color', 'rgb(17, 25, 35)');
    await operator.screenshot({ path: `/tmp/erp-mobile-${engine}-admin-dark.png` });
    await operator.getByRole('button', { name: '라이트 모드', exact: true }).tap();
    await expect(operator.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(operator.locator('html')).not.toHaveAttribute('data-theme-transition');
    await expect(operator.locator('body')).toHaveCSS('background-color', 'rgb(243, 245, 248)');
    await operator.screenshot({ path: `/tmp/erp-mobile-${engine}-admin-light.png` });
    await operator.emulateMedia({ reducedMotion: 'reduce' });
    await nav.getByRole('link', { name: '서비스 상태', exact: true }).tap();
    await expect(nav.locator('[aria-current="location"]')).toHaveText('서비스 상태');
    await operator.screenshot({ path: `/tmp/erp-mobile-${engine}-service-selected.png` });
    assert.deepEqual(errors, []);
    console.log(`Mobile UI passed (${engine}): touch, 320/375/390/768px, landscape, input focus, menu closure, section selection/history/scroll, light/dark, reduced motion.`);
  } finally {
    await customer.close();
    await admin.close();
  }
}
